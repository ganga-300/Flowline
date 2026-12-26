// /drafts - the builder's autosave - and publishing a draft with POST /zaps.
// MOCKED: Prisma is an in-memory fake.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

process.env.JWT_SECRET = "test-secret";
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
let drafts, zaps, seq;
const matches = (row, where) => Object.entries(where).every(([k, v]) => (row[k] ?? null) === v);
const prisma = {
  flowDraft: {
    findMany: async ({ where }) => drafts.filter((d) => matches(d, where)),
    findFirst: async ({ where }) => drafts.find((d) => matches(d, where)) || null,
    count: async ({ where }) => drafts.filter((d) => matches(d, where)).length,
    create: async ({ data }) => { const d = { id: `d${++seq}`, zapId: null, ...data }; drafts.push(d); return d; },
    upsert: async ({ where, create, update }) => {
      const found = drafts.find((d) => matches(d, where.userId_zapId));
      return found ? Object.assign(found, update) : prisma.flowDraft.create({ data: create });
    },
    updateMany: async ({ where, data }) => { const rows = drafts.filter((d) => matches(d, where)); rows.forEach((d) => Object.assign(d, data)); return { count: rows.length }; },
    deleteMany: async ({ where }) => { const before = drafts.length; drafts = drafts.filter((d) => !matches(d, where)); return { count: before - drafts.length }; },
  },
  zap: {
    findFirst: async ({ where }) => zaps.find((z) => matches(z, where)) || null,
    create: async ({ data }) => { const z = { id: `z${++seq}`, ...data, trigger: data.trigger.create }; zaps.push(z); return z; },
  },
  connection: { count: async () => 0 },
  step: { create: async ({ data }) => ({ id: `s${++seq}`, ...data }) },
};
prisma.$transaction = async (fn) => fn(prisma);
stub(path.join(__dirname, "../src/prismaClient.js"), prisma);
stub(path.join(__dirname, "../src/Queue.js"), { zapExecutionQueue: { add: async () => {} } });

const handlerOf = (router, method, p) => router.stack.find((l) => l.route?.path === p && l.route.methods[method]).route.stack.at(-1).handle;
const draftsRouter = require("../src/routes/drafts");
const zapsRouter = require("../src/routes/zaps");
async function call(router, method, p, { userId = "alice", params = {}, body } = {}) {
  const out = { status: 200 };
  await handlerOf(router, method, p)({ userId, params, body, query: {} }, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  return out;
}
const data = { trigger: { type: "WEBHOOK", config: { provider: "webhook", event: "catch_hook" } }, steps: [{ id: "step-1", type: "ACTION", config: {} }] };

beforeEach(() => { drafts = []; zaps = [{ id: "z_alice", userId: "alice" }, { id: "z_bob", userId: "bob" }]; seq = 0; });

test("a half-finished Flow can be saved as a draft, updated, listed and deleted", async () => {
  const created = await call(draftsRouter, "post", "/", { body: { name: "", data } });
  assert.equal(created.status, 201);
  const { draft } = created.body;
  assert.equal(draft.name, "Untitled Flow");
  assert.match(draft.webhookToken, /^[0-9a-f]{32}$/, "its webhook URL exists before publishing");

  assert.equal((await call(draftsRouter, "put", "/:id", { params: { id: draft.id }, body: { name: "Orders", data } })).status, 200);
  const list = (await call(draftsRouter, "get", "/")).body.drafts;
  assert.deepEqual(list.map((d) => [d.name, d.apps, d.stepCount]), [["Orders", ["webhook"], 2]]);
  assert.equal("data" in list[0], false);

  await call(draftsRouter, "delete", "/:id", { params: { id: draft.id } });
  assert.equal(drafts.length, 0);
});

test("drafts are private: other accounts can't read, change or delete them", async () => {
  const { draft } = (await call(draftsRouter, "post", "/", { body: { name: "Mine", data } })).body;
  const asBob = { userId: "bob", params: { id: draft.id } };
  assert.equal((await call(draftsRouter, "get", "/:id", asBob)).status, 404);
  assert.equal((await call(draftsRouter, "get", "/:id/sample", asBob)).status, 404);
  assert.equal((await call(draftsRouter, "put", "/:id", { ...asBob, body: { name: "x", data } })).status, 404);
  await call(draftsRouter, "delete", "/:id", asBob);
  assert.equal(drafts[0].name, "Mine");
  assert.equal((await call(draftsRouter, "post", "/", { body: { name: "x", data, zapId: "z_bob" } })).status, 404);
});

test("edits to a published Flow share one draft, however often they are saved", async () => {
  await call(draftsRouter, "post", "/", { body: { name: "a", data, zapId: "z_alice" } });
  await call(draftsRouter, "post", "/", { body: { name: "b", data, zapId: "z_alice" } });
  assert.deepEqual(drafts.map((d) => d.name), ["b"]);
});

test("nonsense isn't stored", async () => {
  for (const body of [undefined, {}, { data: [] }, { data: { trigger: {}, steps: "x" } }]) {
    assert.equal((await call(draftsRouter, "post", "/", { body })).status, 400);
  }
});

test("publishing a draft keeps its webhook URL and removes the draft; someone else's draft is ignored", async () => {
  const { draft } = (await call(draftsRouter, "post", "/", { body: { name: "Hook", data } })).body;
  const flow = { name: "Hook", trigger: data.trigger, steps: [] };

  const bobs = await call(zapsRouter, "post", "/", { userId: "bob", body: { ...flow, draftId: draft.id } });
  assert.notEqual(bobs.body.zap.trigger.webhookToken, draft.webhookToken);
  assert.equal(drafts.length, 1);

  const out = await call(zapsRouter, "post", "/", { body: { ...flow, draftId: draft.id } });
  assert.equal(out.status, 201);
  assert.equal(out.body.zap.trigger.webhookToken, draft.webhookToken);
  assert.equal(drafts.length, 0);
});
