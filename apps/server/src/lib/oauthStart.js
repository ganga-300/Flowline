/**
 * Shared by the OAuth /start routes (GitHub, Gmail, Slack). The browser opens these as a
 * full-page navigation, so a JSON error would strand the user on a raw API page: every
 * problem redirects back to the page they came from with ?error=, which the Apps page and
 * the builder show.
 */
const { allowedOrigins } = require("../config");
const { safeReturnUrl, verifyOAuthTicket } = require("./authTokens");
const { sessionUserId } = require("./session");

/** The frontend URL for `returnUrl` (any unsafe value becomes /connections) with query params added. */
function frontendUrl(returnUrl, params) {
  const path = safeReturnUrl(returnUrl);
  const query = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return `${allowedOrigins()[0]}${path}${path.includes("?") ? "&" : "?"}${query}`;
}

function redirectWithError(res, returnUrl, message) {
  return res.redirect(frontendUrl(returnUrl, { error: message }));
}

// Tickets already used, until they expire (one-minute tickets, one API process). A ticket
// works once: a copy from browser history or a log is useless.
const usedTickets = new Map(); // jti -> expiry (ms)

function useTicketOnce(jti, expSeconds, now = Date.now()) {
  for (const [id, exp] of usedTickets) if (exp < now) usedTickets.delete(id);
  if (usedTickets.has(jti)) return false;
  usedTickets.set(jti, expSeconds * 1000);
  return true;
}

/**
 * Like requireAuth, for the start routes: the browser arrives with ?ticket= (a one-minute,
 * single-use ticket from POST /connections/oauth-ticket; never the login token), or an
 * Authorization header. Failures redirect back to the page with an error.
 */
async function oauthStartAuth(req, res, next) {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      req.userId = await sessionUserId(header.slice(7));
      return next();
    } catch (err) {
      if (!err.sessionEnded) return next(err);
      return redirectWithError(res, req.query.returnUrl, "Your Flowline session has expired. Sign in again, then connect the app.");
    }
  }
  const ticket = req.query.ticket;
  if (!ticket) return redirectWithError(res, req.query.returnUrl, "Sign in to Flowline first, then connect the app.");
  let decoded;
  try {
    decoded = verifyOAuthTicket(ticket);
  } catch {
    return redirectWithError(res, req.query.returnUrl, "That connect link expired. Click Connect again.");
  }
  if (!useTicketOnce(decoded.jti, decoded.exp)) {
    return redirectWithError(res, req.query.returnUrl, "That connect link was already used. Click Connect again.");
  }
  req.userId = decoded.userId;
  next();
}

/** The message when the server has no OAuth app configured for a provider. */
function notConfiguredMessage(appName, missing) {
  return `Connecting ${appName} isn't set up on this Flowline server yet (${missing.join(" and ")} missing). Ask the admin to add it.`;
}

module.exports = { frontendUrl, redirectWithError, oauthStartAuth, notConfiguredMessage };
