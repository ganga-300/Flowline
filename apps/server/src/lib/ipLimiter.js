/**
 * Per-IP limits for routes anyone can call without an account: signup, the live demo and
 * "forgot password". Login is already limited per email (loginThrottle.js); these stop one
 * address from creating accounts or demo accounts, or sending reset emails, in bulk.
 *
 * Fixed windows kept in memory (one API process). The client's IP comes from req.ip, so behind
 * a proxy (Render) `trust proxy` must be set (TRUST_PROXY, see index.js), or every visitor
 * would share the proxy's address. Limits are generous for that reason: a whole office or
 * university network may share one address.
 */
const MAX_TRACKED = 50_000;

function createIpLimiter({ name, max, windowMs, message, now = Date.now }) {
  const hits = new Map(); // ip -> { count, resetAt }

  function check(ip) {
    const t = now();
    let entry = hits.get(ip);
    if (!entry || entry.resetAt <= t) {
      if (hits.size >= MAX_TRACKED) for (const [key, e] of hits) if (e.resetAt <= t) hits.delete(key);
      entry = { count: 0, resetAt: t + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;
    return entry.count <= max ? 0 : Math.ceil((entry.resetAt - t) / 1000);
  }

  function middleware(req, res, next) {
    const waitSeconds = check(req.ip || req.socket?.remoteAddress || "unknown");
    if (!waitSeconds) return next();
    res.set("Retry-After", String(waitSeconds));
    return res.status(429).json({ error: message(Math.ceil(waitSeconds / 60)) });
  }
  middleware.check = check; // for tests
  middleware.limiterName = name;
  return middleware;
}

const HOUR = 60 * 60 * 1000;
const signupLimit = createIpLimiter({
  name: "signup",
  max: Number(process.env.SIGNUP_PER_IP_PER_HOUR || 10),
  windowMs: HOUR,
  message: (m) => `Too many accounts created from this network. Try again in ${m} minutes.`,
});
const demoLimit = createIpLimiter({
  name: "demo",
  max: Number(process.env.DEMO_PER_IP_PER_HOUR || 20),
  windowMs: HOUR,
  message: (m) => `Too many demo accounts from this network. Try again in ${m} minutes, or create a free account.`,
});
const resetLimit = createIpLimiter({
  name: "forgot-password",
  max: Number(process.env.RESET_PER_IP_PER_HOUR || 10),
  windowMs: HOUR,
  message: (m) => `Too many reset requests from this network. Try again in ${m} minutes.`,
});

/** `trust proxy` for Express: TRUST_PROXY (a hop count or true/false); production: 1 hop. */
function trustProxySetting(env = process.env) {
  const raw = env.TRUST_PROXY;
  if (raw === undefined || raw === "") return env.NODE_ENV === "production" ? 1 : false;
  if (raw === "true") return true;
  if (raw === "false") return false;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : false;
}

module.exports = { createIpLimiter, signupLimit, demoLimit, resetLimit, trustProxySetting };
