// Account routes: forgot/reset password, change password, log out everywhere, delete account,
// email-alert preference. MOCKED: Prisma (in-memory) and the email sender; bcrypt is real.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const bcrypt = require("bcrypt");

process.env.JWT_SECRET = "test-secret";
process.env.FRONTEND_URL = "http://app.test";

let users, resets, sent, mailWorks, pendingEmails;
const byId = (id) => users.find((u) => u.id === id) || null;
const applyData = (row, data) => {
  for (const [k, v] of Object.entries(data)) row[k] = v && typeof v === "object" && "increment" in v ? row[k] + v.increment : v;
  return row;
};
const prisma = {
  user: {
    findUnique: async ({ where }) => (where.id ? byId(where.id) : users.find((u) => u.email === where.email) || null),
    findFirst: async ({ where }) => users.find((u) => u.email.toLowerCase() === where.email.equals.toLowerCase()) || null,
    update: async ({ where, data }) => applyData(byId(where.id), data),
    delete: async ({ where }) => { users = users.filter((u) => u.id !== where.id); },
  },
  pendingSignup: { findUnique: async ({ where }) => (pendingEmails.includes(where.email) ? { email: where.email } : null) },
  passwordResetToken: {
    create: async ({ data }) => { resets.push({ id: `r${resets.length}`, usedAt: null, ...data }); },
    findUnique: async ({ where }) => resets.find((r) => r.tokenHash === where.tokenHash) || null,
    updateMany: async ({ where, data }) => { for (const r of resets) if (r.userId === where.userId && r.usedAt === null) Object.assign(r, data); },
  },
  $transaction: async (ops) => Promise.all(ops),
};
const stub = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
stub(path.join(__dirname, "../src/prismaClient.js"), prisma);
const realEmail = require("../../worker/src/email");
stub(path.join(__dirname, "../../worker/src/email.js"), { ...realEmail, sendEmail: async (email) => { if (!mailWorks) return { sent: false }; sent.push(email); return { sent: true }; } });
require("../src/lib/emailAddress").mailResolver.resolveMx = async (domain) => {
  if (domain === "typo.test") throw Object.assign(new Error("x"), { code: "ENOTFOUND" });
  return [{ exchange: "mx.test", priority: 1 }];
};

const router = require("../src/routes/auth");
const { signSessionToken } = require("../src/lib/authTokens");
const requireAuth = require("../src/middleware/auth");

const route = (method, p) => router.stack.find((l) => l.route?.path === p && l.route.methods[method]).route.stack.at(-1).handle;
async function call(method, p, { body, userId } = {}) {
  const out = { status: 200 };
  await route(method, p)({ body, userId }, { status(c) { out.status = c; return this; }, set() { return this; }, json(b) { out.body = b; return this; } });
  return out;
}
async function authStatus(token) {
  let status = 200;
  await requireAuth({ headers: { authorization: `Bearer ${token}` } }, { status(c) { status = c; return this; }, json() { return this; } }, () => {});
  return status;
}

let hash;
beforeEach(async () => {
  hash = hash || (await bcrypt.hash("old-password", 4));
  users = [{ id: "u1", email: "ana@example.test", password: hash, tokenVersion: 0, emailAlerts: true, createdAt: new Date(0) }];
  resets = [];
  sent = [];
  mailWorks = true;
  pendingEmails = [];
});

test("forgot password: a real account gets a link, by any spelling of its email", async () => {
  const known = await call("post", "/forgot-password", { body: { email: "ANA@example.test" } });
  assert.equal(known.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "ana@example.test");
  assert.match(sent[0].text, /http:\/\/app\.test\/reset-password\?token=/);
  assert.notEqual(resets[0].tokenHash, new URL(sent[0].text.match(/http\S+/)[0]).searchParams.get("token"), "only a hash is stored");
});

test("forgot password: says so when nothing was sent, and why", async () => {
  const ask = (email) => call("post", "/forgot-password", { body: { email } });
  assert.equal((await ask("nobody@example.test")).body.code, "no_account");
  assert.match((await ask("ana@typo.test")).body.error, /can't receive email/);
  assert.equal((await ask("not an email")).status, 400);
  pendingEmails = ["new@example.test"];
  assert.equal((await ask("new@example.test")).body.code, "email_unconfirmed");
  assert.equal(sent.length, 0);
  mailWorks = false;
  assert.equal((await ask("ana@example.test")).status, 502);
});

test("reset link: sets the new password, signs in, ends old sessions, and works only once", async () => {
  const oldToken = signSessionToken("u1", 0);
  await call("post", "/forgot-password", { body: { email: "ana@example.test" } });
  const token = new URL(sent[0].text.match(/http\S+/)[0]).searchParams.get("token");

  assert.equal((await call("post", "/reset-password", { body: { token, password: "short" } })).status, 400);
  const ok = await call("post", "/reset-password", { body: { token, password: "brand-new-password" } });
  assert.equal(ok.status, 200);
  assert.ok(await bcrypt.compare("brand-new-password", users[0].password));
  assert.equal(await authStatus(ok.body.token), 200, "the new token works");
  assert.equal(await authStatus(oldToken), 401, "sessions from before the reset are ended");

  const again = await call("post", "/reset-password", { body: { token, password: "another-password" } });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /expired or was already used/);
});

test("an expired reset link is refused", async () => {
  await call("post", "/forgot-password", { body: { email: "ana@example.test" } });
  resets[0].expiresAt = new Date(Date.now() - 1000);
  const token = new URL(sent[0].text.match(/http\S+/)[0]).searchParams.get("token");
  assert.equal((await call("post", "/reset-password", { body: { token, password: "brand-new-password" } })).status, 400);
});

test("change password needs the current one, and ends other sessions", async () => {
  const before = signSessionToken("u1", 0);
  assert.equal((await call("post", "/change-password", { userId: "u1", body: { currentPassword: "wrong", newPassword: "new-password-1" } })).status, 400);
  const ok = await call("post", "/change-password", { userId: "u1", body: { currentPassword: "old-password", newPassword: "new-password-1" } });
  assert.equal(ok.status, 200);
  assert.equal(await authStatus(before), 401);
  assert.equal(await authStatus(ok.body.token), 200);
});

test("change password: the new one must differ from the current one", async () => {
  const out = await call("post", "/change-password", { userId: "u1", body: { currentPassword: "old-password", newPassword: "old-password" } });
  assert.equal(out.status, 400);
  assert.match(out.body.error, /must be different/);
  assert.equal(users[0].tokenVersion, 0);
});

test("an account without a password is deleted by typing its email", async () => {
  users[0].password = null;
  assert.equal((await call("delete", "/account", { userId: "u1", body: { password: "x" } })).status, 400);
  assert.equal((await call("delete", "/account", { userId: "u1", body: { email: "Ana@example.test " } })).status, 200);
  assert.equal(users.length, 0);
});

test("log out everywhere ends every session", async () => {
  const token = signSessionToken("u1", 0);
  await call("post", "/logout-all", { userId: "u1" });
  assert.equal(await authStatus(token), 401);
});

test("email alerts can be turned off and on; the account endpoint shows the setting", async () => {
  assert.equal((await call("patch", "/me", { userId: "u1", body: { emailAlerts: "no" } })).status, 400);
  assert.equal((await call("patch", "/me", { userId: "u1", body: { emailAlerts: false } })).body.user.emailAlerts, false);
  const me = await call("get", "/me", { userId: "u1" });
  assert.deepEqual(me.body.user, { id: "u1", email: "ana@example.test", createdAt: new Date(0), emailAlerts: false, isDemo: false, hasPassword: true });
});

test("deleting the account needs the password", async () => {
  assert.equal((await call("delete", "/account", { userId: "u1", body: { password: "nope" } })).status, 400);
  assert.equal(users.length, 1);
  assert.equal((await call("delete", "/account", { userId: "u1", body: { password: "old-password" } })).status, 200);
  assert.equal(users.length, 0);
  assert.equal(await authStatus(signSessionToken("u1", 0)), 401, "a deleted account's token stops working");
});
