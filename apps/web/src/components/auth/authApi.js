import { API_BASE_URL } from "@/lib/api";
import { trackedFetch } from "@/lib/serverWaking";

const UNREACHABLE = "Can't reach the Flowline server right now. Please try again in a moment.";

/** POST to a public /auth route. Throws an Error whose message is for the user; .code when the API gives one. */
export async function post(path, body) {
  let res;
  try {
    res = await trackedFetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(UNREACHABLE);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Something went wrong (${res.status}). Please try again.`), { code: data.code });
  return data;
}
