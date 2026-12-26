// POST /auth/signup and /auth/login: input checks, email normalization, failed-login limit.
// Also POST /auth/verify-email and /auth/resend-verification.
// MOCKED: Prisma (in-memory), DNS and the email sender; bcrypt is real.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const bcrypt = require("bcrypt");

process.env.JWT_SECRET = "test-secret";
let users, pending, sent, mailWorks;
const prisma = {
  user: {
    findUnique: async ({ where }) => users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) || null,
    findFirst: async ({ where }) => users.find((u) => u.email.toLowerCase() === where.email.equals.toLowerCase()) || null,
    create: async ({ data }) => { const u = { id: `u${users.length + 1}`, tokenVersion: 0, ...data }; users.push(u); return u; },
  },
  pendingSignup: {
    findUnique: async ({ where }) => pending.find((p) => Object.entries(where).every(([k, v]) => p[k] === v)) || null,
    upsert: async ({ where, create, update }) => {
      const found = pending.find((p) => p.email === where.email);
      if (found) return Object.assign(found, update);
      pending.push({ id: `p${pending.length + 1}`, ...create });
    },
    update: async ({ where, data }) => Object.assign(pending.find((p) => p.email === where.email), data),
    delete: async ({ where }) => { pending = pending.filter((p) => p.id !== where.id); },
    deleteMany: async ({ where }) => { if (where.expiresAt) pending = pending.filter((p) => p.expiresAt >= where.expiresAt.lt); },
  },
  $transaction: async (ops) => Promise.all(ops),
};
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
stub(path.join(__dirname, "../src/prismaClient.js"), prisma);
const realEmail = require("../../worker/src/email");
stub(path.join(__dirname, "../../worker/src/email.js"), { ...realEmail, sendEmail: async (email) => { if (!mailWorks) return { sent: false, error: "refused" }; sent.push(email); return { sent: true }; } });
// DNS: everything takes mail except what doesn't exist.
require("../src/lib/emailAddress").mailResolver.resolveMx = async (domain) => {
  if (/nowhere/.test(domain)) throw Object.assign(new Error("x"), { code: "ENOTFOUND" });
  return [{ exchange: `mx.${domain}`, priority: 1 }];
};

const router = require("../src/routes/auth");
const { MAX_FAILURES, clearFailures } = require("../src/lib/loginThrottle");
const handler = (p) => router.stack.find((l) => l.route?.path === p).route.stack.at(-1).handle;
async function call(p, body) {
  const out = { status: 200, headers: {} };
  await handler(p)({ body: body && { ...body } }, {
    status(c) { out.status = c; return this; },
    set(k, v) { out.headers[k] = v; return this; },
    json(b) { out.body = b; return this; },
  });
  return out;
}

let hash;
beforeEach(async () => {
  hash = hash || (await bcrypt.hash("correct-horse", 4));
  users = [{ id: "u_old", email: "Legacy@Example.com", password: hash }];
  clearFailures("ana@example.com");
  clearFailures("legacy@example.com");
  pending = [];
  sent = [];
  mailWorks = true;
});
const linkToken = (email) => new URL(email.text.match(/http\S+/)[0]).searchParams.get("token");

test("signup: missing, non-text or too-short credentials are a 400 (not a 500)", async () => {
  for (const body of [{}, { email: "a@b.co" }, { email: { $ne: 1 }, password: "x".repeat(8) }, { email: "a@b.co", password: 12345678 }, undefined]) {
    assert.equal((await call("/signup", body)).status, 400, JSON.stringify(body));
  }
  assert.match((await call("/signup", { email: "not-an-email", password: "longenough" })).body.error, /valid email/);
  assert.match((await call("/signup", { email: "a@b.co", password: "short" })).body.error, /at least 8/);
  assert.equal(users.length, 1);
});

test("signup creates no account until the emailed link is opened", async () => {
  const out = await call("/signup", { email: "  Ana@Example.COM ", password: "longenough" });
  assert.equal(out.status, 202);
  assert.equal(out.body.token, undefined, "not signed in yet");
  assert.equal(users.length, 1);
  assert.equal(sent[0].to, "ana@example.com");
  const token = linkToken(sent[0]);
  assert.notEqual(pending[0].tokenHash, token, "only a hash is stored");

  const early = await call("/login", { email: "ana@example.com", password: "longenough" });
  assert.equal(early.status, 403);
  assert.equal(early.body.code, "email_unconfirmed");

  const ok = await call("/verify-email", { token, password: "longenough" });
  assert.equal(ok.status, 201);
  assert.ok(ok.body.token);
  assert.equal(users[1].email, "ana@example.com");
  assert.ok(users[1].emailVerifiedAt instanceof Date);
  assert.equal((await call("/login", { email: "ANA@example.com", password: "longenough" })).status, 200);
  assert.equal((await call("/verify-email", { token, password: "longenough" })).status, 400, "the link works once");
});

test("signup: an existing account, a domain that takes no mail, and an email that can't be sent are all refused", async () => {
  assert.equal((await call("/signup", { email: "legacy@example.com", password: "longenough" })).status, 400);
  assert.match((await call("/signup", { email: "ana@nowhere-at-all.com", password: "longenough" })).body.error, /can't receive email/);
  mailWorks = false;
  const out = await call("/signup", { email: "bo@example.com", password: "longenough" });
  assert.equal(out.status, 502);
  assert.match(out.body.error, /couldn't send/);
  assert.equal(users.length, 1);
});

test("the link alone doesn't activate a signup: it takes the password it was made with", async () => {
  // Someone else signs up with Eve's address after she did; she opens the newest link.
  await call("/signup", { email: "eve@example.com", password: "eves-password" });
  await call("/signup", { email: "eve@example.com", password: "strangers-one" });
  const token = linkToken(sent[1]);
  for (const password of [undefined, "", 12345678, "eves-password"]) {
    const out = await call("/verify-email", { token, password });
    assert.equal(out.status, 400);
    assert.equal(out.body.code, "wrong_password");
    assert.equal(out.body.token, undefined);
  }
  assert.equal(users.length, 1);

  // Signing up again puts her own password back, and a wrong try didn't use up the link.
  await call("/signup", { email: "eve@example.com", password: "eves-password" });
  assert.equal((await call("/verify-email", { token: linkToken(sent[2]), password: "typo-password" })).status, 400);
  assert.equal((await call("/verify-email", { token: linkToken(sent[2]), password: "eves-password" })).status, 201);
});

test("an expired link, or one replaced by a newer one, creates nothing", async () => {
  await call("/signup", { email: "cy@example.com", password: "longenough" });
  await call("/resend-verification", { email: "cy@example.com" });
  assert.equal((await call("/verify-email", { token: linkToken(sent[0]), password: "longenough" })).status, 400, "the first link was replaced");
  pending[0].expiresAt = new Date(Date.now() - 1);
  assert.equal((await call("/verify-email", { token: linkToken(sent[1]), password: "longenough" })).status, 400);
  assert.equal(users.length, 1);
  assert.equal((await call("/resend-verification", { email: "nobody@example.com" })).status, 404);
});

test("one address gets only a few emails per hour", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call("/signup", { email: "di@example.com", password: "longenough" })).status, 202);
  assert.equal((await call("/signup", { email: "di@example.com", password: "longenough" })).status, 429);
  assert.equal(sent.length, 5);
});

test("login: missing password is a 400; email case doesn't matter, including older accounts", async () => {
  assert.equal((await call("/login", { email: "legacy@example.com" })).status, 400);
  assert.equal((await call("/login", { email: "Legacy@Example.com", password: "correct-horse" })).status, 200);
});

test("login: an account without a password (Google, GitHub, Slack) says how to get in", async () => {
  users.push({ id: "u_g", email: "gina@example.com", password: null, tokenVersion: 0 });
  const out = await call("/login", { email: "gina@example.com", password: "whatever-1" });
  assert.equal(out.status, 401);
  assert.match(out.body.error, /Continue with Google/);
});

test(`login: after ${MAX_FAILURES} wrong passwords the email is locked (429), even with the right one`, async () => {
  for (let i = 0; i < MAX_FAILURES; i++) {
    assert.equal((await call("/login", { email: "legacy@example.com", password: "wrong" })).status, 401);
  }
  const locked = await call("/login", { email: "LEGACY@example.com", password: "correct-horse" });
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers["Retry-After"]) > 0);
});

test("login: a success clears earlier failures", async () => {
  for (let i = 0; i < MAX_FAILURES - 1; i++) await call("/login", { email: "legacy@example.com", password: "wrong" });
  assert.equal((await call("/login", { email: "legacy@example.com", password: "correct-horse" })).status, 200);
  assert.equal((await call("/login", { email: "legacy@example.com", password: "wrong" })).status, 401, "counting starts over");
});
