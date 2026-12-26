// GET /zaps (dashboard list: broken accounts and latest run) and PATCH /zaps/:id turning a
// polling Flow back on. MOCKED: Prisma (records the queries' effects); no database.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

process.env.JWT_SECRET = "test-secret";
function stub(file, exports) {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

let db, triggerResets, connectionSelect;
const prisma = {
  zap: {
    findMany: async () => db.list.zaps,
    findUnique: async ({ where }) => db.zaps.find((z) => z.id === where.id) || null,
    update: async ({ where, data }) => Object.assign(db.zaps.find((z) => z.id === where.id), data),
  },
  step: { findMany: async () => db.list.steps },
  connection: { findMany: async ({ select }) => { connectionSelect = select; return db.list.connections; } },
  $queryRaw: async () => db.list.lastRuns,
  trigger: {
    findMany: async () => db.list.triggers,
    updateMany: async ({ where, data }) => { triggerResets.push({ where, data }); return { count: 1 }; },
  },
  $transaction: async (fn) => fn(prisma),
};
stub(path.join(__dirname, "../src/prismaClient.js"), prisma);
stub(path.join(__dirname, "../src/Queue.js"), { zapExecutionQueue: { add: async () => {} } });

const router = require("../src/routes/zaps");
const route = (p, method) => router.stack.find((l) => l.route?.path === p && l.route.methods[method]).route.stack.at(-1).handle;
async function call(handler, req) {
  const out = { status: 200 };
  await handler({ userId: "alice", params: {}, query: {}, body: {}, ...req }, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  return out;
}

const { brokenConnections, describeConnection } = require("../src/lib/zapHealth");

beforeEach(() => {
  triggerResets = [];
  db = { zaps: [{ id: "z1", userId: "alice", status: "DISABLED" }, { id: "z2", userId: "alice", status: "ENABLED" }], list: { zaps: [], triggers: [], steps: [], connections: [], lastRuns: [] } };
});

test("brokenConnections: distinct accounts needing a reconnect, trigger first", () => {
  const slack = { id: "c1", provider: "slack:Acme", status: "NEEDS_RECONNECT", lastError: "token_revoked" };
  const gh = { id: "c2", provider: "github:octo", status: "OK", lastError: null };
  const gmail = { id: "c3", provider: "gmail:me@example.com", status: "NEEDS_RECONNECT", lastError: null };
  const zap = { trigger: { connection: gmail }, steps: [{ connection: slack }, { connection: gh }, { connection: slack }, { connection: null }] };
  assert.deepEqual(brokenConnections(zap), [
    { connectionId: "c3", app: "gmail", account: "me@example.com", lastError: null },
    { connectionId: "c1", app: "slack", account: "Acme", lastError: "token_revoked" },
  ]);
  assert.deepEqual(brokenConnections({ trigger: null, steps: [] }), []);
  assert.deepEqual(describeConnection("github"), { app: "github", account: "" });
});

test("GET /zaps: each Flow has its latest run and broken accounts, never tokens or step rows", async () => {
  db.list = {
    zaps: [{ id: "z1", zapName: "Digest", status: "ENABLED" }, { id: "z2", zapName: "New", status: "ENABLED" }],
    triggers: [{ id: "t1", zapId: "z1", type: "POLLING", config: {}, connectionId: "c1" }, { id: "t2", zapId: "z2", type: "WEBHOOK", config: {}, connectionId: null }],
    steps: [{ zapId: "z1", connectionId: "c2" }],
    connections: [
      { id: "c1", provider: "slack:Acme", status: "NEEDS_RECONNECT", lastError: "token_revoked" },
      { id: "c2", provider: "github:octo", status: "OK", lastError: null },
    ],
    lastRuns: [{ id: "r9", zapId: "z1", status: "FAILED", createdAt: "2026-11-18T10:00:00Z", completedAt: "2026-11-18T10:00:01Z" }],
  };
  const out = await call(route("/", "get"), {});
  const [zap, unused] = out.body.zaps;
  assert.equal(zap.lastRun.status, "FAILED");
  assert.deepEqual(zap.brokenConnections.map((c) => c.connectionId), ["c1"]);
  assert.equal("steps" in zap, false);
  assert.equal(zap.trigger.connection.id, "c1");
  // The other Flow has never run and uses no account: nothing leaks over from z1.
  assert.equal(unused.lastRun, null);
  assert.deepEqual(unused.brokenConnections, []);
  assert.equal(unused.trigger.connection, null);
  // The query selects connection fields explicitly, so tokens are never loaded.
  assert.equal(connectionSelect.id, true);
  assert.equal(connectionSelect.accessToken, undefined);
});

test("GET /zaps: says how often app triggers are checked (POLL_CYCLE_MS, else 5 minutes)", async () => {
  const saved = { cycle: process.env.POLL_CYCLE_MS, interval: process.env.POLL_INTERVAL_MS };
  const every = async () => (await call(route("/", "get"), {})).body.pollEverySeconds;
  try {
    delete process.env.POLL_CYCLE_MS;
    delete process.env.POLL_INTERVAL_MS;
    assert.equal(await every(), 300);
    process.env.POLL_INTERVAL_MS = "120000";
    assert.equal(await every(), 120, "the worker's second setting");
    process.env.POLL_CYCLE_MS = "60000";
    assert.equal(await every(), 60, "POLL_CYCLE_MS wins");
    process.env.POLL_CYCLE_MS = "nonsense";
    assert.equal(await every(), 300, "an invalid value means the default, as in the worker");
  } finally {
    for (const [name, value] of [["POLL_CYCLE_MS", saved.cycle], ["POLL_INTERVAL_MS", saved.interval]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("PATCH: turning a Flow back on resets its polling checkpoint (starts fresh, no replay)", async () => {
  const out = await call(route("/:id", "patch"), { params: { id: "z1" }, body: { status: "ENABLED" } });
  assert.equal(out.status, 200);
  assert.equal(triggerResets.length, 1);
  assert.deepEqual(triggerResets[0].where, { zapId: "z1", type: "POLLING" });
  assert.equal(triggerResets[0].data.lastPollHash, null);
  assert.ok(triggerResets[0].data.pollingSince instanceof Date, "its first check counts everything from now on");
});

test("PATCH: renaming, pausing, or 'enabling' a Flow that's already on keeps the checkpoint", async () => {
  await call(route("/:id", "patch"), { params: { id: "z2" }, body: { status: "ENABLED" } });
  await call(route("/:id", "patch"), { params: { id: "z2" }, body: { status: "DISABLED" } });
  await call(route("/:id", "patch"), { params: { id: "z1" }, body: { name: "New name" } });
  assert.deepEqual(triggerResets, []);
});
