// The webhook URL over real HTTP: methods, content types and the URL of an unpublished draft.
// MOCKED: Prisma and the queue; Express and its body parsers are real.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");

const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
let runs, drafts;
stub(path.join(__dirname, "../src/prismaClient.js"), {
  trigger: { findUnique: async ({ where }) => (where.webhookToken === "live" ? { id: "t1", zapId: "z1", zap: { status: "ENABLED" } } : null) },
  flowDraft: {
    findUnique: async ({ where }) => drafts.find((d) => d.webhookToken === where.webhookToken) || null,
    updateMany: async ({ where, data }) => { const d = drafts.find((x) => x.id === where.id); if (d) Object.assign(d, data); return { count: d ? 1 : 0 }; },
  },
  zapRun: {
    create: async ({ data }) => { const r = { id: `r${runs.length + 1}`, ...data }; runs.push(r); return r; },
    findUnique: async () => null,
  },
});
stub(path.join(__dirname, "../src/Queue.js"), { zapExecutionQueue: { add: async () => {} } });

let server, base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/webhooks", require("../src/routes/webhooks"));
  await new Promise((done) => { server = app.listen(0, "127.0.0.1", done); });
  base = `http://127.0.0.1:${server.address().port}/webhooks`;
});
after(() => server.close());
beforeEach(() => { runs = []; drafts = [{ id: "d1", webhookToken: "drafty" }]; });

const send = (url, options) => fetch(`${base}/${url}`, options);
const data = () => runs.map((r) => r.triggerPayload);

test("POST, PUT and PATCH all start a run with the JSON body", async () => {
  for (const method of ["POST", "PUT", "PATCH"]) {
    const res = await send("live", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ via: method }) });
    assert.equal(res.status, 202, method);
  }
  assert.deepEqual(data(), [{ via: "POST" }, { via: "PUT" }, { via: "PATCH" }]);
});

test("GET with query parameters starts a run; opening the plain URL (or a link preview) doesn't", async () => {
  const opened = await send("live");
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).ready, true);
  assert.equal((await send("live?name=Ada", { method: "HEAD" })).status, 200);
  assert.equal(runs.length, 0);

  assert.equal((await send("live?name=Ada&plan=pro")).status, 202);
  assert.deepEqual(data(), [{ name: "Ada", plan: "pro" }]);
});

test("DELETE is refused with a clear message", async () => {
  const res = await send("live", { method: "DELETE" });
  assert.equal(res.status, 405);
  assert.match(res.headers.get("allow"), /POST/);
});

test("JSON is understood however it is labelled (curl -d, no content type, vendor types)", async () => {
  const body = JSON.stringify({ url: "https://x.test/?a=1&b=2", n: 1 });
  for (const type of ["application/x-www-form-urlencoded", "text/plain", "application/vnd.api+json"]) {
    await send("live", { method: "POST", headers: { "Content-Type": type }, body });
  }
  await send("live", { method: "POST", body: new Blob([body]) }); // no content type
  assert.deepEqual(data(), Array(4).fill(JSON.parse(body)));
});

test("a real form and plain text still arrive as before", async () => {
  await send("live", { method: "POST", body: new URLSearchParams({ name: "Ana" }) });
  await send("live", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "hello" });
  assert.deepEqual(data(), [{ name: "Ana" }, { text: "hello" }]);
});

test("an unpublished draft's URL keeps the request as test data and runs nothing", async () => {
  const res = await send("drafty", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"order":7}' });
  assert.equal(res.status, 202);
  assert.equal((await res.json()).test, true);
  assert.deepEqual(drafts[0].webhookSample, { order: 7 });
  assert.equal(runs.length, 0);
});

test("an unknown URL is a 404", async () => {
  assert.equal((await send("nope", { method: "POST" })).status, 404);
});
