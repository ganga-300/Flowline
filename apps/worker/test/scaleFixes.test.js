// The three capacity fixes (docs/29-scaling-fixes.md): concurrent, paged, shared polling;
// per-key rate limits with Retry-After; and run history retention.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

process.env.REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const workerSrc = path.join(__dirname, "../src");
function stubModule(request, exports) {
  const resolved = require.resolve(request, { paths: [workerSrc] });
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
// No real Redis/BullMQ connection (it would keep the test process alive).
stubModule("bullmq", { Queue: class { async add() {} } });
stubModule("ioredis", class {});

// Polling triggers served in pages, the way Prisma's cursor pagination works.
let allTriggers = [];
let findManyCalls = 0;
stubModule(path.join(workerSrc, "prismaClient"), {
  trigger: {
    findMany: async ({ take, cursor }) => {
      findManyCalls += 1;
      const start = cursor ? allTriggers.findIndex((t) => t.id === cursor.id) + 1 : 0;
      return allTriggers.slice(start, start + take);
    },
    update: async () => {},
  },
  zapRun: { create: async () => { throw new Error("no runs expected"); } },
});

const { runPollingCycle, createPollClaim, forEachConcurrently } = require("../src/pollingCron");
const { KeyedRateLimiter, hostKey } = require("../src/keyedRateLimiter");
const { runWithRetry, retryDelayMs } = require("../src/recovery");
const { pruneOldRuns } = require("../src/runRetention");

// GitHub triggers whose checkpoint matches the fake repo, so each check is quick and quiet.
const githubTrigger = (i) => ({
  id: `t${String(i).padStart(3, "0")}`, zapId: `z${i}`, type: "POLLING", lastPollHash: "n:1",
  config: { provider: "github", event: "new_issue", repo: `octo/r${i}` }, connection: { id: `c${i}`, accessToken: "tok", status: "OK" },
});

let inFlight = 0;
let maxInFlight = 0;
let checkedRepos = [];
beforeEach(() => {
  inFlight = 0;
  maxInFlight = 0;
  checkedRepos = [];
  findManyCalls = 0;
  global.fetch = async (url) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 20));
    inFlight -= 1;
    const u = String(url);
    if (u.includes("/issues?")) {
      checkedRepos.push(u.match(/repos\/octo\/(r\d+)/)[1]);
      return { ok: true, status: 200, headers: new Map(), json: async () => [{ number: 1, id: 1, title: "x", user: { login: "a" }, created_at: "2026-01-01T00:00:00Z" }] };
    }
    return { ok: false, status: 404, headers: new Map(), json: async () => ({ message: "Not Found" }) }; // no newer issue
  };
});

test("polling checks triggers concurrently, never more than `concurrency` at once", async () => {
  allTriggers = Array.from({ length: 12 }, (_, i) => githubTrigger(i));
  const stats = await runPollingCycle({ concurrency: 4, pageSize: 500 });
  assert.equal(stats.checked, 12);
  assert.equal(new Set(checkedRepos).size, 12, "every trigger checked once");
  assert.equal(maxInFlight, 4, "four requests in flight at once (one per lane)");
});

test("polling loads triggers in pages and still checks each one exactly once", async () => {
  allTriggers = Array.from({ length: 7 }, (_, i) => githubTrigger(i));
  const stats = await runPollingCycle({ concurrency: 2, pageSize: 3 });
  assert.equal(stats.checked, 7);
  assert.deepEqual(checkedRepos.sort(), allTriggers.map((t) => t.config.repo.split("/")[1]).sort());
  assert.equal(findManyCalls, 3, "pages of 3, 3 and 1");
});

test("a trigger another process claimed this cycle is skipped", async () => {
  allTriggers = Array.from({ length: 4 }, (_, i) => githubTrigger(i));
  const stats = await runPollingCycle({ concurrency: 4, claim: async (id) => id !== "t001" && id !== "t003" });
  assert.deepEqual(stats, { checked: 2, skipped: 2, failed: 0 });
  assert.deepEqual(checkedRepos.sort(), ["r0", "r2"]);
});

test("the Redis claim gives each trigger to one process per cycle, and fails open if Redis is down", async () => {
  const store = new Map();
  const redis = { set: async (key, value, px, ttl, nx) => (nx === "NX" && store.has(key) ? null : (store.set(key, value), "OK")) };
  const processA = createPollClaim(redis, 60_000);
  const processB = createPollClaim(redis, 60_000);
  assert.equal(await processA("t1"), true);
  assert.equal(await processB("t1"), false, "already claimed by the other process");
  assert.equal(await processB("t2"), true);

  const down = createPollClaim({ set: async () => { throw new Error("ECONNREFUSED"); } }, 60_000);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await down("t1"), true, "checked anyway: a duplicate check is harmless, a skipped one delays events");
  } finally {
    console.warn = warn;
  }
  assert.equal(await createPollClaim(null, 1000)("t1"), true, "no Redis: every trigger is this process's");
});

test("forEachConcurrently runs every item with at most `limit` at once", async () => {
  let running = 0;
  let peak = 0;
  const seen = [];
  await forEachConcurrently([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(n);
    running -= 1;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
});

test("rate limits are per key: one busy Slack channel doesn't hold up another", async () => {
  const limiter = new KeyedRateLimiter({ capacity: 1, refillPerSecond: 20 }); // 1 token, refill every 50 ms
  const start = Date.now();
  await limiter.take("slack:c1:C1");
  await limiter.take("slack:c2:C9"); // a different workspace/channel: no wait
  assert.ok(Date.now() - start < 30, "different keys don't wait for each other");
  await limiter.take("slack:c1:C1"); // the same channel again: waits for a token
  assert.ok(Date.now() - start >= 40, "the same key waits");
  assert.equal(limiter.size, 2);
  assert.equal(hostKey("https://api.example.com/hook?x=1"), "http:api.example.com");
  assert.equal(hostKey("{{trigger.url}}"), "http:other");
});

test("a retry waits as long as the app's Retry-After asks (capped at a minute), otherwise backs off", async () => {
  assert.equal(retryDelayMs({ retryAfterMs: 30_000 }, 1, 500), 30_000);
  assert.equal(retryDelayMs({ retryAfterMs: 600_000 }, 1, 500), 60_000);
  assert.equal(retryDelayMs({}, 1, 500), 500);
  assert.equal(retryDelayMs({}, 2, 500), 1000);

  const waits = [];
  let calls = 0;
  const result = await runWithRetry(async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error("ratelimited"), { retryable: true, retryAfterMs: 7000 });
    return "sent";
  }, { attempts: 3, baseDelayMs: 500, sleep: async (ms) => waits.push(ms) });
  assert.equal(result, "sent");
  assert.deepEqual(waits, [7000]);
});

test("retention deletes old finished runs in batches, never queued/running ones, and old alerts", async () => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  let runs = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `old${i}`, status: "SUCCESS", createdAt: new Date(now - 40 * day) })),
    { id: "oldQueued", status: "QUEUED", createdAt: new Date(now - 40 * day) },
    { id: "oldRunning", status: "RUNNING", createdAt: new Date(now - 40 * day) },
    { id: "recent", status: "FAILED", createdAt: new Date(now - 2 * day) },
  ];
  let alerts = [{ createdAt: new Date(now - 40 * day) }, { createdAt: new Date(now - day) }];
  const prisma = {
    zapRun: {
      findMany: async ({ where, take }) =>
        runs.filter((r) => r.createdAt < where.createdAt.lt && where.status.in.includes(r.status)).slice(0, take).map(({ id }) => ({ id })),
      deleteMany: async ({ where }) => {
        const before = runs.length;
        runs = runs.filter((r) => !where.id.in.includes(r.id));
        return { count: before - runs.length };
      },
    },
    alert: {
      deleteMany: async ({ where }) => {
        const before = alerts.length;
        alerts = alerts.filter((a) => a.createdAt >= where.createdAt.lt);
        return { count: before - alerts.length };
      },
    },
  };
  assert.deepEqual(await pruneOldRuns(prisma, { days: 30, now, batchSize: 2 }), { runs: 5, alerts: 1 });
  assert.deepEqual(runs.map((r) => r.id).sort(), ["oldQueued", "oldRunning", "recent"]);
  assert.deepEqual(await pruneOldRuns(prisma, { days: 0, now }), { skipped: "retention disabled" });
});
