// "Continue with Google / GitHub / Slack", from the start URL to the login token.
// MOCKED: Prisma (in-memory) and the providers' APIs (global.fetch).
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.JWT_SECRET = "test-secret";
process.env.FRONTEND_URL = "http://app.test";
for (const app of ["GITHUB", "GOOGLE", "SLACK"]) {
  process.env[`${app}_CLIENT_ID`] = `${app}-id`;
  process.env[`${app}_CLIENT_SECRET`] = `${app}-secret`;
}
process.env.GOOGLE_REDIRECT_URI = "http://api.test/connections/gmail/callback";

let users, identities, deletedPending;
const prisma = {
  authIdentity: {
    findUnique: async ({ where: { provider_providerUserId: k } }) => {
      const found = identities.find((i) => i.provider === k.provider && i.providerUserId === k.providerUserId);
      return found ? { ...found, user: users.find((u) => u.id === found.userId) } : null;
    },
  },
  user: {
    findUnique: async ({ where }) => users.find((u) => u.id === where.id) || null,
    findFirst: async ({ where }) => users.find((u) => u.email.toLowerCase() === where.email.equals) || null,
    create: async ({ data: { identities: link, ...data } }) => { const u = { id: `u${users.length + 1}`, tokenVersion: 0, password: null, ...data }; users.push(u); identities.push({ ...link.create, userId: u.id }); return u; },
    update: async ({ where, data: { identities: link, tokenVersion, ...data } }) => {
      const u = users.find((x) => x.id === where.id);
      Object.assign(u, data);
      if (tokenVersion) u.tokenVersion += tokenVersion.increment;
      identities.push({ ...link.create, userId: u.id });
      return u;
    },
  },
  pendingSignup: { deleteMany: async ({ where }) => { deletedPending.push(where.email); } },
  $transaction: async (ops) => Promise.all(ops),
};
const file = require.resolve(path.join(__dirname, "../src/prismaClient.js"));
require.cache[file] = { id: file, filename: file, loaded: true, exports: prisma };

let me;
global.fetch = async (url) => {
  const u = String(url);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (/oauth2\.googleapis\.com\/token|login\/oauth\/access_token/.test(u)) return json({ access_token: "t" });
  if (u.includes("openid.connect.token")) return json({ ok: true, access_token: "t" });
  if (u.includes("openidconnect.googleapis.com")) return json({ sub: "g1", email: me.email, email_verified: me.verified });
  if (u.endsWith("api.github.com/user")) return json({ id: 42 });
  if (u.endsWith("/user/emails")) return json([{ email: "other@x.test", primary: false, verified: true }, { email: me.email, primary: true, verified: me.verified }]);
  if (u.includes("openid.connect.userInfo")) return json({ ok: true, sub: "U1", "https://slack.com/team_id": "T1", "https://slack.com/user_id": "U1", email: me.email, email_verified: me.verified });
  throw new Error(`Unexpected fetch: ${u}`);
};

const { startUrl, handleSignInCallback, exchangeCode } = require("../src/lib/signInProviders");
const { signOAuthState } = require("../src/lib/authTokens");
const verifier = "v".repeat(43);
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

/** Start, then the provider's redirect back. -> where the browser ends up. */
async function signIn(provider, query = { code: "c" }) {
  const state = new URL(startUrl(provider, challenge)).searchParams.get("state");
  let url;
  const handled = await handleSignInCallback({ query: { ...query, state } }, { redirect: (to) => { url = new URL(to); } }, provider);
  assert.equal(handled, true);
  return { url, code: url.hash.replace("#code=", "") };
}

beforeEach(() => { users = []; identities = []; deletedPending = []; me = { email: "Ana@X.test", verified: true }; });

for (const provider of ["google", "github", "slack"]) {
  test(`${provider}: the first sign-in creates a confirmed account, the next one opens it`, async () => {
    const first = await signIn(provider);
    assert.equal(first.url.pathname, "/signed-in");
    assert.equal(first.url.search, "", "nothing secret in the query string");
    const session = await exchangeCode(first.code, verifier);
    assert.ok(session.token);
    assert.equal(users[0].email, "ana@x.test");
    assert.ok(users[0].emailVerifiedAt);
    assert.deepEqual(deletedPending, ["ana@x.test"]);

    me.email = "changed@x.test"; // the provider's id decides, not the email
    await signIn(provider);
    assert.equal(users.length, 1);
  });
}

test("uses the redirect address already registered for connecting the app", () => {
  assert.equal(new URL(startUrl("google", challenge)).searchParams.get("redirect_uri"), "http://api.test/connections/gmail/callback");
});

test("an existing confirmed account is linked and keeps its password", async () => {
  users.push({ id: "u1", email: "ana@x.test", password: "hash", emailVerifiedAt: new Date(), tokenVersion: 3 });
  await signIn("google");
  assert.equal(users.length, 1);
  assert.equal(users[0].password, "hash");
  assert.equal(users[0].tokenVersion, 3);
});

test("an account whose email was never confirmed goes to the owner: the old password and sessions end", async () => {
  users.push({ id: "u1", email: "ana@x.test", password: "set-by-someone", emailVerifiedAt: null, tokenVersion: 0 });
  await signIn("google");
  assert.equal(users[0].password, null);
  assert.equal(users[0].tokenVersion, 1);
});

test("an email the provider hasn't verified is refused", async () => {
  me.verified = false;
  const { url } = await signIn("github");
  assert.equal(url.pathname + url.search, "/login?signin_error=no_verified_email&provider=github");
  assert.equal(users.length, 0);
});

test("cancelling at the provider returns to the login page", async () => {
  const { url } = await signIn("google", { error: "access_denied" });
  assert.equal(url.searchParams.get("signin_error"), "denied");
});

test("the code works once, and only in the browser that started", async () => {
  const { code } = await signIn("google");
  assert.equal(await exchangeCode(code, "someone-elses-verifier"), null);
  assert.ok(await exchangeCode(code, verifier));
  assert.equal(await exchangeCode(code, verifier), null);
  assert.equal(await exchangeCode("junk", verifier), null);
});

test("a state for connecting an app, or another provider's, isn't a sign-in", async () => {
  const connect = signOAuthState({ userId: "u1", provider: "google", returnUrl: "/x" });
  assert.equal(await handleSignInCallback({ query: { code: "c", state: connect } }, {}, "google"), false);
  const slack = new URL(startUrl("slack", challenge)).searchParams.get("state");
  assert.equal(await handleSignInCallback({ query: { code: "c", state: slack } }, {}, "google"), false);
  assert.equal(await handleSignInCallback({ query: {} }, {}, "google"), false);
});

test("a provider this server isn't set up for goes back to the login page", () => {
  assert.match(startUrl("nope", challenge), /\/login\?signin_error=not_configured$/);
  assert.match(startUrl("google", "short"), /signin_error=failed/);
});
