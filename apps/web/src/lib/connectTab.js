// Connecting an app from the builder happens in a new tab, so the Flow being built stays as
// it is. The new tab ends on /connected, which tells the builder's tab what happened.
import { requestOAuthStartUrl, startOAuth } from "./oauth.js";

const CHANNEL = "flowline-connections";
const startedHere = new Set(); // ids of connect tabs this page opened

/**
 * Opens the app's sign-in in a new tab. Call it directly from a click, or the browser blocks
 * the tab; if it does anyway, the sign-in opens in this tab instead (the draft is kept).
 * Resolves false if the user isn't signed in or the server can't be reached.
 */
export async function connectInNewTab(provider) {
  const tab = window.open("about:blank", "_blank"); // before any await: popup blockers
  if (!tab) return startOAuth(provider);
  const id = Math.random().toString(36).slice(2);
  const url = await requestOAuthStartUrl(provider, `/connected?for=${id}`);
  if (!url) {
    tab.close();
    return false;
  }
  startedHere.add(id);
  tab.opener = null; // the app's sign-in page gets no handle on this one
  tab.location.href = url;
  return true;
}

/** Called by the /connected page. result: { provider, connectionId } or { error }. */
export function announceConnection(result) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(result);
  channel.close();
}

/** handler({ provider, connectionId, error, startedHere }) whenever a connect tab finishes. -> unsubscribe */
export function onConnection(handler) {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }) => data && handler({ ...data, startedHere: startedHere.has(data.for) });
  return () => channel.close();
}
