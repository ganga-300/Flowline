// "Try the live demo": a ready-made demo account with working Flows and queued sample runs.
// MOCKED: Prisma (in-memory) and the run queue.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDemoAccount, cleanupExpiredDemos, demoLimitReached, isDemoEmail, DEMO_FLOWS, DEMO_TTL_MS, DEMO_DAILY_LIMIT } = require("../src/lib/demoAccount");
const { missingStepConfig } = require("../../worker/src/integrations/requiredConfig");

function fakeDb(users = []) {
  const zaps = [];
  const matches = (u, where) =>
    u.email.endsWith(where.email.endsWith) &&
    (!where.createdAt?.lt || u.createdAt < where.createdAt.lt) &&
    (!where.createdAt?.gte || u.createdAt >= where.createdAt.gte);
  return {
    users, zaps,
    user: {
      create: async ({ data }) => { const u = { id: `u${users.length}`, createdAt: new Date(), tokenVersion: 0, ...data }; users.push(u); return u; },
      count: async ({ where }) => users.filter((u) => matches(u, where)).length,
      deleteMany: async ({ where }) => {
        const gone = users.filter((u) => matches(u, where));
        gone.forEach((u) => users.splice(users.indexOf(u), 1));
        return { count: gone.length };
      },
    },
    zap: { create: async ({ data }) => { const z = { id: `z${zaps.length}`, ...data }; zaps.push(z); return z; } },
  };
}

test("a demo account gets the demo Flows, fully set up, and their sample events are queued", async () => {
  const db = fakeDb();
  const queued = [];
  const user = await createDemoAccount(db, "queue", async (_db, queue, run) => queued.push({ queue, ...run }));

  assert.ok(isDemoEmail(user.email));
  assert.equal(user.emailAlerts, false, "demo accounts never get emails");
  assert.equal(db.zaps.length, DEMO_FLOWS.length);
  for (const zap of db.zaps) {
    assert.equal(zap.status, "ENABLED");
    assert.equal(zap.trigger.create.type, "WEBHOOK");
    assert.match(zap.trigger.create.webhookToken, /^[0-9a-f]{32}$/);
    for (const step of zap.steps.create) assert.equal(missingStepConfig(step), null, `${zap.zapName}: ${step.name} is set up`);
  }
  const events = DEMO_FLOWS.reduce((n, f) => n + f.events.length, 0);
  assert.equal(queued.length, events);
  assert.equal(new Set(queued.map((q) => q.idempotencyKey)).size, events, "each sample event is its own run");
  assert.ok(queued.some((q) => q.triggerPayload.amount < 100), "one order is small enough for the Filter to stop it");
});

test("demo accounts expire after 24 hours, and only demo accounts are removed", async () => {
  const now = Date.now();
  const db = fakeDb([
    { id: "old", email: "demo-a@demo.flowline.app", createdAt: new Date(now - DEMO_TTL_MS - 1000) },
    { id: "new", email: "demo-b@demo.flowline.app", createdAt: new Date(now - 1000) },
    { id: "real", email: "ana@example.com", createdAt: new Date(now - DEMO_TTL_MS * 10) },
  ]);
  assert.equal(await cleanupExpiredDemos(db, now), 1);
  assert.deepEqual(db.users.map((u) => u.id), ["new", "real"]);
});

test("at most DEMO_DAILY_LIMIT demo accounts a day", async () => {
  const now = Date.now();
  const many = Array.from({ length: DEMO_DAILY_LIMIT }, (_, i) => ({ id: `d${i}`, email: `demo-${i}@demo.flowline.app`, createdAt: new Date(now - 1000) }));
  assert.equal(await demoLimitReached(fakeDb(many.slice(1)), now), false);
  assert.equal(await demoLimitReached(fakeDb(many), now), true);
});
