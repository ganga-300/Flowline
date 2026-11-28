// Free hosting puts the API to sleep when nobody uses it, and the first request then takes
// up to a minute while it starts. Every API request goes through trackRequest(); when one has
// been pending for SLOW_AFTER_MS, a banner (WakingBanner) explains the wait instead of the app
// looking frozen.

export const SLOW_AFTER_MS = 4000;
export const WAKING_EVENT = "flowline:server-waking";

let slowPending = 0; // requests pending for longer than SLOW_AFTER_MS

function announce() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(WAKING_EVENT, { detail: slowPending > 0 }));
}

/** Returns the promise unchanged; counts it as "slow" while it's pending past SLOW_AFTER_MS. */
export function trackRequest(promise, { slowAfterMs = SLOW_AFTER_MS } = {}) {
  let slow = false;
  const timer = setTimeout(() => {
    slow = true;
    slowPending += 1;
    announce();
  }, slowAfterMs);
  const done = () => {
    clearTimeout(timer);
    if (slow) {
      slowPending -= 1;
      announce();
    }
  };
  promise.then(done, done);
  return promise;
}

/** fetch() that counts towards the waking banner (for requests made without authFetch). */
export function trackedFetch(...args) {
  return trackRequest(fetch(...args));
}

export function isWaking() {
  return slowPending > 0;
}
