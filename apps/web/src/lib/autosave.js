/**
 * Saves the latest value a moment after the last change (debounce), and at least every
 * `maxWait` ms while changes keep coming (throttle), so typing never sends a request per key.
 * One save runs at a time; changes made meanwhile are saved right after it. A failed save
 * keeps its value and tries again. Pure except for timers, which tests replace.
 *
 * save(value, { closing }) -> Promise. onState("pending" | "saving" | "saved" | "error").
 */
export function createAutosaver({ save, onState = () => {}, wait = 800, maxWait = 5000, retryAfter = 5000, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let waiting = null; // { value } not sent yet
  let firstChangeAt = 0;
  let timer = null;
  let running = null; // the save in progress
  let stopped = false;

  const schedule = (ms) => {
    clearTimer(timer);
    timer = setTimer(() => run(), ms);
  };

  function run(options = {}) {
    clearTimer(timer);
    timer = null;
    if (running) return running; // its end sends whatever is waiting
    if (!waiting) return Promise.resolve();
    const { value } = waiting;
    waiting = null;
    onState("saving");
    running = Promise.resolve()
      .then(() => save(value, options))
      .then(
        () => {
          running = null;
          if (!waiting) return onState("saved");
          if (!stopped) schedule(Math.max(0, Math.min(wait, firstChangeAt + maxWait - now())));
        },
        () => {
          running = null;
          waiting = waiting || { value }; // a newer change wins over the one that failed
          onState("error");
          if (!stopped) schedule(retryAfter);
        }
      );
    return running;
  }

  return {
    /** A change to save soon. */
    push(value) {
      if (stopped) return;
      if (!waiting) {
        firstChangeAt = now();
        onState("pending");
      }
      waiting = { value };
      if (!running) schedule(Math.max(0, Math.min(wait, firstChangeAt + maxWait - now())));
    },
    /** Save now (leaving the page, or something needs the draft to exist). */
    async flush(options) {
      // A save already on its way has the older value: let it finish, then send the newest.
      if (running) await running;
      await run(options);
    },
    /** Drop what's waiting; the save in progress finishes first (publishing, discarding). */
    async stop() {
      stopped = true;
      waiting = null;
      clearTimer(timer);
      timer = null;
      await running;
      waiting = null;
    },
    resume() {
      stopped = false;
    },
    hasUnsaved: () => Boolean(waiting || running),
  };
}
