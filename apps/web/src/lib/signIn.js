// "Continue with Google / GitHub / Slack": the browser goes to the provider through the API
// and comes back to /signed-in with a one-minute code, exchanged here for the login token.
import { API_BASE_URL } from "./api.js";
import { trackedFetch } from "./serverWaking.js";

const VERIFIER_KEY = "flowline_signin_verifier";
const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * Leaves for the provider's page. The random verifier stays in this tab and only its hash
 * goes along, so the code that comes back is useless in any other browser.
 */
export async function startSignIn(provider) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  window.location.assign(`${API_BASE_URL}/auth/sign-in/${encodeURIComponent(provider)}?challenge=${challenge}`);
}

/** Finishes it. Resolves once the login token is stored; throws with a message for the user. */
export async function finishSignIn(code) {
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  const res = await trackedFetch(`${API_BASE_URL}/auth/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(data.error || "This sign-in didn't finish. Please try again.");
  localStorage.setItem("flowline_token", data.token);
}

const NAMES = { google: "Google", github: "GitHub", slack: "Slack" };

/** Words for /login?signin_error=<code>&provider=<app>, or null. */
export function signInErrorMessage(search) {
  const params = new URLSearchParams(search);
  const code = params.get("signin_error");
  if (!code) return null;
  const name = NAMES[params.get("provider")] || "That app";
  switch (code) {
    case "denied": return `You cancelled signing in with ${name}.`;
    case "no_verified_email": return `${name} didn't give us a verified email address. Verify your email there first, or sign up with your email instead.`;
    case "not_configured": return `Signing in with ${name} isn't set up on this server yet.`;
    default: return `Signing in with ${name} didn't work. Please try again.`;
  }
}
