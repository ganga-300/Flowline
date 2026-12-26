/**
 * The builder's draft on the server: created with the first save, updated by later ones.
 * onChange({ id, webhookToken } | null) whenever which draft it is changes.
 */
export function createDraftStore({ fetchApi, zapId = null, onChange = () => {}, onCreated = () => {} }) {
  let current = null;
  const set = (draft) => {
    current = draft;
    onChange(draft);
  };

  async function save({ zapName, trigger, steps }, { closing = false } = {}) {
    const body = { name: zapName, data: { trigger, steps } };
    // keepalive lets the last save finish while the tab closes.
    const send = (path, method, payload) => fetchApi(path, { method, body: JSON.stringify(payload), keepalive: closing });
    if (current) {
      const res = await send(`/drafts/${current.id}`, "PUT", body);
      if (res.ok) return;
      if (res.status !== 404) throw new Error(`Draft not saved (${res.status})`);
      set(null); // deleted elsewhere: keep what's on screen as a new one
    }
    const res = await send("/drafts", "POST", { ...body, zapId });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.draft) throw new Error(data.error || `Draft not saved (${res.status})`);
    set({ id: data.draft.id, webhookToken: data.draft.webhookToken });
    if (!closing) onCreated(data.draft);
  }

  return { save, set, get: () => current };
}
