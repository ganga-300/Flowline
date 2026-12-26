/**
 * Remembers ids that may be used once (one-minute tickets and sign-in codes) until they
 * expire. In memory: there is one API process, and a restart outlives none of them.
 */
function createOneTimeStore() {
  const used = new Map(); // id -> expiry (ms)
  return function useOnce(id, expSeconds, now = Date.now()) {
    for (const [key, exp] of used) if (exp < now) used.delete(key);
    if (!id || used.has(id)) return false;
    used.set(id, expSeconds * 1000);
    return true;
  };
}

module.exports = { createOneTimeStore };
