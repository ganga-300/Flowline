import { test } from "node:test";
import assert from "node:assert/strict";
import { createAutosaver } from "../src/lib/autosave.js";

// A hand-driven clock, so the timing is exact.
function setup(save) {
  let time = 0, seq = 0;
  const timers = new Map();
  const states = [];
  const saver = createAutosaver({
    save, onState: (s) => states.push(s), wait: 800, maxWait: 5000, retryAfter: 5000, now: () => time,
    setTimer: (fn, ms) => { timers.set(++seq, { fn, at: time + ms }); return seq; },
    clearTimer: (id) => timers.delete(id),
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await null; };
  const advance = async (ms) => {
    for (let t = 0; t < ms; t += 100) {
      time += 100;
      for (const [id, x] of [...timers]) if (x.at <= time) { timers.delete(id); x.fn(); }
      await settle();
    }
  };
  return { saver, states, advance, settle };
}

test("a burst of changes is one save, of the latest value, after typing stops", async () => {
  const saved = [];
  const { saver, advance, states } = setup(async (v) => { saved.push(v); });
  for (const v of ["a", "ab", "abc"]) { saver.push(v); await advance(300); }
  assert.deepEqual(saved, []);
  await advance(800);
  assert.deepEqual(saved, ["abc"]);
  assert.deepEqual(states, ["pending", "saving", "saved"]);
});

test("typing without a pause still saves about every 5 seconds", async () => {
  const saved = [];
  const { saver, advance } = setup(async (v) => { saved.push(v); });
  for (let i = 0; i < 60; i++) { saver.push(i); await advance(200); } // 12 s of typing
  assert.equal(saved.length, 2);
});

test("saves never overlap; a change during a save is saved after it", async () => {
  const saved = [];
  let finish, active = 0, most = 0;
  const { saver, advance, settle } = setup((v) => { active++; most = Math.max(most, active); saved.push(v); return new Promise((r) => { finish = () => { active--; r(); }; }); });
  saver.push(1); await advance(800);
  saver.push(2); await advance(3000);
  assert.deepEqual(saved, [1]);
  finish(); await settle(); await advance(900);
  assert.deepEqual(saved, [1, 2]);
  assert.equal(most, 1);
});

test("a failed save is kept and retried", async () => {
  let fail = true; const saved = [];
  const { saver, advance, states } = setup(async (v) => { if (fail) throw new Error("offline"); saved.push(v); });
  saver.push("x"); await advance(900);
  assert.equal(states.at(-1), "error");
  assert.equal(saver.hasUnsaved(), true);
  fail = false; await advance(5000);
  assert.deepEqual(saved, ["x"]);
  assert.equal(states.at(-1), "saved");
});

test("flush saves now; stop drops what's waiting and sends nothing more", async () => {
  const saved = [];
  const { saver, advance } = setup(async (v) => { saved.push(v); });
  saver.push(1); await saver.flush();
  assert.deepEqual(saved, [1]);
  saver.push(2); await saver.stop(); await advance(6000);
  saver.push(3); await advance(6000);
  assert.deepEqual(saved, [1]);
  saver.resume(); saver.push(4); await advance(900);
  assert.deepEqual(saved, [1, 4]);
});

test("flush during a save also saves the change made meanwhile, without waiting for a timer", async () => {
  const saved = [];
  let finish;
  const { saver, settle } = setup((v) => { saved.push(v); return saved.length === 1 ? new Promise((r) => { finish = r; }) : Promise.resolve(); });
  saver.push(1);
  const first = saver.flush();
  await settle();
  saver.push(2);
  const second = saver.flush(), third = saver.flush(); // e.g. the tab is hidden while leaving
  finish();
  await Promise.all([first, second, third]);
  assert.deepEqual(saved, [1, 2]);
  assert.equal(saver.hasUnsaved(), false);
});

const { createDraftStore } = await import("../src/lib/draftStore.js");
const reply = (status, body = {}) => ({ ok: status < 400, status, json: async () => body });

test("the first save creates the draft, later ones update it", async () => {
  const calls = [];
  const store = createDraftStore({ fetchApi: async (path, o) => { calls.push(`${o.method} ${path}`); return reply(200, { draft: { id: "d1", webhookToken: "t" } }); } });
  await store.save({ zapName: "a", trigger: {}, steps: [] });
  await store.save({ zapName: "b", trigger: {}, steps: [] });
  assert.deepEqual(calls, ["POST /drafts", "PUT /drafts/d1"]);
  assert.equal(store.get().webhookToken, "t");
});

test("a draft deleted elsewhere is saved again as a new one; other failures are errors", async () => {
  let status = 404;
  const store = createDraftStore({ fetchApi: async (path, o) => (o.method === "PUT" ? reply(status) : reply(201, { draft: { id: "d2" } })) });
  store.set({ id: "gone" });
  await store.save({ zapName: "a", trigger: {}, steps: [] });
  assert.equal(store.get().id, "d2");
  status = 500;
  await assert.rejects(store.save({ zapName: "a", trigger: {}, steps: [] }));
  assert.equal(store.get().id, "d2");
});
