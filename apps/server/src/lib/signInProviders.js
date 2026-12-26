/**
 * "Continue with Google / GitHub / Slack".
 *
 * Uses the same OAuth apps, and the same redirect addresses, as connecting an account
 * (routes/connections), so nothing new has to be registered with the providers: those
 * callbacks hand over here when the state says it's a sign-in. Only the person's id and
 * email are asked for; the provider's token is dropped right after reading them.
 *
 * The browser proves it's the one that started: it keeps a random verifier, and only its
 * hash (the challenge) travels through the state and the one-time code. A link made with
 * someone else's sign-in therefore can't log a visitor into that account.
 */
const crypto = require("crypto");
const prisma = require("../prismaClient");
const { fetchWithTimeout } = require("../../../worker/src/fetchWithTimeout");
const { allowedOrigins } = require("../config");
const { signSignInState, verifySignInState, signSignInCode, verifySignInCode, signSessionToken } = require("./authTokens");
const { createOneTimeStore } = require("./oneTime");
const { normalizeEmail } = require("./emailAddress");

const callback = (envName, app) => process.env[envName] || `http://localhost:${process.env.PORT || 4000}/connections/${app}/callback`;

async function json(url, options) {
  const res = await fetchWithTimeout(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return data;
}
const form = (fields) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
  body: new URLSearchParams(fields),
});

const PROVIDERS = {
  google: {
    env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    redirectUri: () => callback("GOOGLE_REDIRECT_URI", "gmail"),
    authorizeUrl: ({ redirectUri, state }) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile", state, prompt: "select_account",
      })}`,
    async identity({ code, redirectUri }) {
      const token = await json("https://oauth2.googleapis.com/token", form({
        code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code",
      }));
      const me = await json("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } });
      return { providerUserId: me.sub, email: me.email, emailVerified: me.email_verified === true || me.email_verified === "true" };
    },
  },
  github: {
    env: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
    redirectUri: () => callback("GITHUB_REDIRECT_URI", "github"),
    authorizeUrl: ({ redirectUri, state }) =>
      `https://github.com/login/oauth/authorize?${new URLSearchParams({
        client_id: process.env.GITHUB_CLIENT_ID, redirect_uri: redirectUri, scope: "read:user user:email", state, prompt: "select_account",
      })}`,
    async identity({ code, redirectUri }) {
      const token = await json("https://github.com/login/oauth/access_token", form({
        code, client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, redirect_uri: redirectUri,
      }));
      if (!token.access_token) throw new Error(token.error || "no access token");
      const headers = { Authorization: `Bearer ${token.access_token}`, "User-Agent": "Flowline-App", Accept: "application/vnd.github+json" };
      const [me, emails] = await Promise.all([json("https://api.github.com/user", { headers }), json("https://api.github.com/user/emails", { headers })]);
      const primary = (Array.isArray(emails) ? emails : []).find((e) => e.primary);
      return { providerUserId: me.id && String(me.id), email: primary?.email, emailVerified: primary?.verified === true };
    },
  },
  slack: {
    env: ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET"],
    redirectUri: () => callback("SLACK_REDIRECT_URI", "slack"),
    authorizeUrl: ({ redirectUri, state }) =>
      `https://slack.com/openid/connect/authorize?${new URLSearchParams({
        client_id: process.env.SLACK_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile", state,
        nonce: crypto.randomBytes(16).toString("hex"),
      })}`,
    async identity({ code, redirectUri }) {
      const token = await json("https://slack.com/api/openid.connect.token", form({
        code, client_id: process.env.SLACK_CLIENT_ID, client_secret: process.env.SLACK_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code",
      }));
      if (!token.ok) throw new Error(token.error || "no access token");
      const me = await json("https://slack.com/api/openid.connect.userInfo", { headers: { Authorization: `Bearer ${token.access_token}` } });
      if (!me.ok) throw new Error(me.error || "no user info");
      const team = me["https://slack.com/team_id"];
      const user = me["https://slack.com/user_id"] || me.sub;
      // User ids are only unique inside a workspace.
      return { providerUserId: team && user && `${team}:${user}`, email: me.email, emailVerified: me.email_verified === true };
    },
  },
};

const isConfigured = (provider) => Boolean(PROVIDERS[provider]) && PROVIDERS[provider].env.every((key) => process.env[key]);
const configuredProviders = () => Object.keys(PROVIDERS).filter(isConfigured);

/** Back to the login page, which has the words for each code. */
const failureUrl = (code, provider) => `${allowedOrigins()[0]}/login?${new URLSearchParams({ signin_error: code, ...(provider && { provider }) })}`;

/** The provider page to send the browser to. challenge: SHA-256 (base64url) of the browser's verifier. */
function startUrl(provider, challenge) {
  if (!isConfigured(provider)) return failureUrl("not_configured", PROVIDERS[provider] && provider);
  if (typeof challenge !== "string" || !/^[\w-]{43}$/.test(challenge)) return failureUrl("failed", provider);
  const p = PROVIDERS[provider];
  return p.authorizeUrl({ redirectUri: p.redirectUri(), state: signSignInState({ provider, challenge }) });
}

/** The user this identity belongs to; creates the account the first time. Throws with .code. */
async function userForIdentity({ provider, providerUserId, email: rawEmail, emailVerified }) {
  if (!providerUserId) throw Object.assign(new Error("no user id"), { code: "failed" });
  const key = { provider_providerUserId: { provider, providerUserId } };
  const known = await prisma.authIdentity.findUnique({ where: key, include: { user: true } });
  if (known) return known.user;

  // Matching an account by email is only safe when the provider has checked the address.
  const email = normalizeEmail(rawEmail);
  if (!email || !emailVerified) throw Object.assign(new Error("no verified email"), { code: "no_verified_email" });

  const identity = { provider, providerUserId };
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (existing) {
    return prisma.user.update({
      where: { id: existing.id },
      data: {
        identities: { create: identity },
        // Nobody ever proved they own this address, so whoever set the password may not be
        // its owner, who is here now: that password and its sessions stop working.
        ...(!existing.emailVerifiedAt && { emailVerifiedAt: new Date(), password: null, tokenVersion: { increment: 1 } }),
      },
    });
  }
  const [user] = await prisma.$transaction([
    prisma.user.create({ data: { email, emailVerifiedAt: new Date(), identities: { create: identity } } }),
    prisma.pendingSignup.deleteMany({ where: { email } }),
  ]);
  return user;
}

/**
 * For the connection callbacks: handles the request if its state is a sign-in's. -> whether
 * it did. The browser ends up on /signed-in with a one-minute code in the URL's fragment
 * (never sent to a server or logged), which it exchanges for the login token.
 */
async function handleSignInCallback(req, res, provider) {
  let state;
  try {
    state = verifySignInState(req.query.state, provider);
  } catch {
    return false;
  }
  const { code, error } = req.query;
  if (error || typeof code !== "string" || !code) {
    res.redirect(failureUrl(error === "access_denied" ? "denied" : "failed", provider));
    return true;
  }
  try {
    const p = PROVIDERS[provider];
    const identity = { provider, ...(await p.identity({ code, redirectUri: p.redirectUri() })) };
    const user = await userForIdentity(identity).catch((err) => {
      if (err.code !== "P2002") throw err;
      return userForIdentity(identity); // two tabs at once: the other one created it
    });
    res.redirect(`${allowedOrigins()[0]}/signed-in#code=${signSignInCode({ userId: user.id, challenge: state.challenge })}`);
  } catch (err) {
    console.error(`[sign-in] ${provider} failed:`, err.message);
    res.redirect(failureUrl(err.code === "no_verified_email" ? err.code : "failed", provider));
  }
  return true;
}

const useCodeOnce = createOneTimeStore();

/** Exchanges the one-time code, plus the verifier only the starting browser has, for a session. -> { token, user } or null. */
async function exchangeCode(code, verifier) {
  let decoded;
  try {
    decoded = verifySignInCode(code);
  } catch {
    return null;
  }
  const challenge = crypto.createHash("sha256").update(String(verifier ?? "")).digest("base64url");
  if (challenge !== decoded.challenge || !useCodeOnce(decoded.jti, decoded.exp)) return null;
  const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
  return user && { token: signSessionToken(user.id, user.tokenVersion), user: { id: user.id, email: user.email } };
}

module.exports = { startUrl, configuredProviders, handleSignInCallback, exchangeCode, userForIdentity };
