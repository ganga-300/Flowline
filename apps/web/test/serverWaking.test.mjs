// The "waking up the server" banner: a request counts as slow only after SLOW_AFTER_MS.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { isWaking, trackRequest } from "../src/lib/serverWaking.js";

test("a request pending past the threshold counts as slow until it settles", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let finish;
    const pending = trackRequest(new Promise((resolve) => (finish = resolve)), { slowAfterMs: 4000 });
    mock.timers.tick(3999);
    assert.equal(isWaking(), false, "not slow yet");
    mock.timers.tick(1);
    assert.equal(isWaking(), true, "slow after 4 s");
    finish("ok");
    assert.equal(await pending, "ok", "the result passes through unchanged");
    await Promise.resolve();
    assert.equal(isWaking(), false, "no longer slow once it settled");
  } finally {
    mock.timers.reset();
  }
});

test("a fast or failed request never counts as slow", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await trackRequest(Promise.resolve(1), { slowAfterMs: 4000 });
    await assert.rejects(trackRequest(Promise.reject(new Error("down")), { slowAfterMs: 4000 }));
    mock.timers.tick(10000);
    assert.equal(isWaking(), false);
  } finally {
    mock.timers.reset();
  }
});
