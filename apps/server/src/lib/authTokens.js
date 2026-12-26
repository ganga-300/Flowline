const crypto = require("crypto");
const jwt = require("jsonwebtoken");

// Login tokens and OAuth `state` values are both JWTs signed with JWT_SECRET, so each carries
// a `typ` and is accepted only where that type is expected. A state value passes through the
// provider's authorize URL and must never work as a login token (or a login token as state).
const SESSION = "session";
const OAUTH_STATE = "oauth_state";
const OAUTH_TICKET = "oauth_ticket";
const OAUTH_TICKET_TTL_SECONDS = 60;
const SIGN_IN_STATE = "sign_in_state";
const SIGN_IN_CODE = "sign_in_code";

/**
 * tokenVersion: the user's current version (User.tokenVersion). Changing the password,
 * resetting it or "log out everywhere" bumps it, which ends every token signed before.
 */
function signSessionToken(userId, tokenVersion = 0) {
  return jwt.sign({ userId, tv: tokenVersion, typ: SESSION }, process.env.JWT_SECRET, { expiresIn: "7d" });
}

/** Returns the decoded login token; throws if it is invalid, expired or not a login token. */
function verifySessionToken(token) {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  // Login tokens issued before `typ` existed have neither `typ` nor `provider` (old state
  // values had `provider`); they expire on their own within 7 days.
  const legacySession = decoded.typ === undefined && decoded.provider === undefined;
  if (decoded.typ !== SESSION && !legacySession) throw new Error("Not a login token");
  return decoded;
}

/**
 * A one-minute ticket for starting an OAuth connection. The browser opens the start URL as a
 * full-page navigation, so whatever it carries lands in browser history and server logs; a
 * ticket that only works there, once, for a minute, keeps the 7-day login token out of them.
 */
function signOAuthTicket(userId) {
  return jwt.sign({ userId, typ: OAUTH_TICKET, jti: crypto.randomBytes(12).toString("hex") }, process.env.JWT_SECRET, {
    expiresIn: OAUTH_TICKET_TTL_SECONDS,
  });
}

/** Returns the decoded ticket; throws if it is invalid, expired or not an OAuth ticket. */
function verifyOAuthTicket(ticket) {
  const decoded = jwt.verify(ticket, process.env.JWT_SECRET);
  if (decoded.typ !== OAUTH_TICKET) throw new Error("Not an OAuth ticket");
  return decoded;
}

function signOAuthState({ userId, provider, returnUrl }) {
  return jwt.sign(
    { userId, provider, returnUrl: safeReturnUrl(returnUrl), nonce: crypto.randomBytes(16).toString("hex"), typ: OAUTH_STATE },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
}

/** Returns the decoded state; throws unless it is a valid state issued for this provider. */
function verifyOAuthState(state, provider) {
  const decoded = jwt.verify(state, process.env.JWT_SECRET);
  if (decoded.typ !== OAUTH_STATE || decoded.provider !== provider) throw new Error("Not an OAuth state for this app");
  return decoded;
}

// "Continue with Google / GitHub / Slack" (lib/signInProviders.js): the state that goes through
// the provider, and the one-minute code the browser exchanges for a login token.
function signSignInState({ provider, challenge }) {
  return jwt.sign({ provider, challenge, nonce: crypto.randomBytes(16).toString("hex"), typ: SIGN_IN_STATE }, process.env.JWT_SECRET, { expiresIn: "15m" });
}

function verifySignInState(state, provider) {
  const decoded = jwt.verify(state, process.env.JWT_SECRET);
  if (decoded.typ !== SIGN_IN_STATE || decoded.provider !== provider) throw new Error("Not a sign-in state for this app");
  return decoded;
}

function signSignInCode({ userId, challenge }) {
  return jwt.sign({ userId, challenge, typ: SIGN_IN_CODE, jti: crypto.randomBytes(12).toString("hex") }, process.env.JWT_SECRET, { expiresIn: 60 });
}

function verifySignInCode(code) {
  const decoded = jwt.verify(code, process.env.JWT_SECRET);
  if (decoded.typ !== SIGN_IN_CODE) throw new Error("Not a sign-in code");
  return decoded;
}

/**
 * Where to send the user after connecting an app: a path on the frontend, which callbacks
 * append to the frontend origin. Anything else (`//host`, `/\host`, `@host`, control
 * characters, which browsers strip) could point at another site, so it becomes "/connections".
 */
function safeReturnUrl(value) {
  const ok = typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\x00-\x1f\x7f]/.test(value);
  return ok ? value : "/connections";
}

module.exports = { signSignInState, verifySignInState, signSignInCode, verifySignInCode, signSessionToken, verifySessionToken, signOAuthTicket, verifyOAuthTicket, signOAuthState, verifyOAuthState, safeReturnUrl, OAUTH_TICKET_TTL_SECONDS };
