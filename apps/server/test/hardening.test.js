// Security hardening: per-IP limits on public routes, the proxy setting they rely on,
// API security headers, and the AI step's model allowlist and size caps.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createIpLimiter, trustProxySetting } = require("../src/lib/ipLimiter");
const securityHeaders = require("../src/middleware/securityHeaders");
const { aiRequestBody, allowedAiModels, DEFAULT_AI_MODEL, MAX_PROMPT_CHARS, MAX_OUTPUT_TOKENS } = require("../../worker/src/aiModels");

function call(mw, ip) {
  const out = { status: 200, headers: {}, nextCalled: false };
  mw({ ip }, { set(k, v) { out.headers[k] = v; return this; }, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }, () => { out.nextCalled = true; });
  return out;
}

test("a public route allows `max` requests per IP per window, then 429 with Retry-After", () => {
  let t = 0;
  const limit = createIpLimiter({ name: "signup", max: 2, windowMs: 60_000, message: (m) => `wait ${m} min`, now: () => t });
  assert.equal(call(limit, "1.1.1.1").nextCalled, true);
  assert.equal(call(limit, "1.1.1.1").nextCalled, true);
  const third = call(limit, "1.1.1.1");
  assert.equal(third.status, 429);
  assert.equal(third.headers["Retry-After"], "60");
  assert.equal(third.body.error, "wait 1 min");
  assert.equal(call(limit, "2.2.2.2").nextCalled, true, "another address isn't affected");
  t = 60_000;
  assert.equal(call(limit, "1.1.1.1").nextCalled, true, "a new window starts");
});

test("trust proxy: 1 hop in production unless TRUST_PROXY says otherwise; off in development", () => {
  assert.equal(trustProxySetting({ NODE_ENV: "production" }), 1);
  assert.equal(trustProxySetting({}), false);
  assert.equal(trustProxySetting({ TRUST_PROXY: "2" }), 2);
  assert.equal(trustProxySetting({ TRUST_PROXY: "true" }), true);
  assert.equal(trustProxySetting({ NODE_ENV: "production", TRUST_PROXY: "false" }), false);
});

test("every API response carries the security headers; HSTS only in production", () => {
  const headers = (production) => {
    const set = {};
    securityHeaders({ production })({}, { setHeader: (k, v) => { set[k] = v; } }, () => {});
    return set;
  };
  const dev = headers(false);
  assert.equal(dev["X-Content-Type-Options"], "nosniff");
  assert.equal(dev["X-Frame-Options"], "DENY");
  assert.equal(dev["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'");
  assert.equal(dev["Strict-Transport-Security"], undefined);
  assert.match(headers(true)["Strict-Transport-Security"], /max-age=31536000/);
});

test("AI steps can only use allowed models, with bounded prompts and answers", () => {
  const body = aiRequestBody({}, "Summarize this", {});
  assert.deepEqual(body, { model: DEFAULT_AI_MODEL, messages: [{ role: "user", content: "Summarize this" }], max_tokens: MAX_OUTPUT_TOKENS });
  assert.throws(() => aiRequestBody({ model: "openai/gpt-4o" }, "hi", {}), /isn't available/);
  assert.equal(aiRequestBody({ model: "openai/gpt-4o-mini" }, "hi", { AI_ALLOWED_MODELS: "openai/gpt-4o-mini" }).model, "openai/gpt-4o-mini");
  assert.deepEqual(allowedAiModels({ AI_ALLOWED_MODELS: " a , ,b" }), [DEFAULT_AI_MODEL, "a", "b"]);
  assert.throws(() => aiRequestBody({}, "x".repeat(MAX_PROMPT_CHARS + 1), {}), /too long/);
});
