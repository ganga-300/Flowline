// Starting an OAuth connection: the browser goes to the Flowline server, which redirects
// to GitHub/Slack/Google and, afterwards, back to `returnPath` with ?connected= or ?error=.
import { API_BASE_URL, authFetch } from "./api.js";

/**
 * The start URL. It carries a one-minute, single-use ticket, never the login token: the
 * browser opens it as a page, so it ends up in history and server logs.
 */
export function buildOAuthStartUrl({ apiBase = API_BASE_URL, provider, ticket, returnPath = "/connections" }) {
  const params = new URLSearchParams({ ticket, returnUrl: returnPath });
  return `${apiBase}/connections/${encodeURIComponent(provider)}/start?${params.toString()}`;
}

/**
 * Gets a ticket (POST /connections/oauth-ticket) and sends the browser to the start URL.
 * Resolves false if the user isn't signed in or the ticket couldn't be had.
 */
export async function startOAuth(provider, returnPath) {
  if (typeof window === "undefined" || !localStorage.getItem("flowline_token")) return false;
  try {
    const res = await authFetch("/connections/oauth-ticket", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ticket) return false;
    window.location.href = buildOAuthStartUrl({
      provider,
      ticket: data.ticket,
      returnPath: returnPath ?? window.location.pathname + window.location.search,
    });
    return true;
  } catch {
    return false;
  }
}

/** Reads ?connected= / ?error= after an OAuth round trip. */
export function readOAuthResult(search) {
  const params = new URLSearchParams(search);
  const connected = params.get("connected");
  const error = params.get("error");
  if (error) return { tone: "danger", message: error };
  if (connected) return { tone: "success", provider: connected };
  return null;
}
