"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/api";
import { connectInNewTab, onConnection } from "@/lib/connectTab";
import { Alert, Button, Field, Select } from "@/components/ui";
import { GoogleUnverifiedNote } from "./GoogleUnverifiedNote";

/**
 * Account picker for one app. Lists the user's connections for providerId, selects the
 * first one when nothing valid is selected, and offers "Connect", which opens the app's
 * sign-in in a new tab. When that tab finishes, the builder selects the new account
 * (useZapBuilder.js) and this list reloads.
 */
export function ConnectionSelector({ providerId, providerName = "App", connectionId, connections: propConnections = [], onChange }) {
  const [notice, setNotice] = useState(null);
  const [fetchedConnections, setFetchedConnections] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [reloads, setReloads] = useState(0);

  // Callers pass inline functions; keep the latest without re-fetching on every render.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Reload when a connect tab finishes, and when coming back to this tab after opening one
  // (in case it was closed halfway).
  const waitingRef = useRef(false);
  useEffect(() => {
    const reload = () => {
      waitingRef.current = false;
      setReloads((n) => n + 1);
    };
    const onFocus = () => waitingRef.current && reload();
    window.addEventListener("focus", onFocus);
    const stop = onConnection(reload);
    return () => {
      window.removeEventListener("focus", onFocus);
      stop();
    };
  }, []);

  useEffect(() => {
    if (!providerId) return;
    let isMounted = true;
    queueMicrotask(() => isMounted && setIsLoading(true));
    authFetch(`/connections?provider=${providerId}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!isMounted) return;
        if (!res.ok) throw new Error(data.error || `Couldn't load accounts (HTTP ${res.status})`);
        const list = data.connections || [];
        setFetchedConnections(list);
        setLoadError(null);
        if (list.length > 0 && !list.some((c) => c.id === connectionId)) onChangeRef.current(list[0].id);
      })
      .catch((err) => isMounted && setLoadError(err instanceof TypeError ? "Can't reach the Flowline server." : err.message))
      .finally(() => isMounted && setIsLoading(false));
    return () => {
      isMounted = false;
    };
  }, [providerId, connectionId, reloads]);

  const accounts = propConnections.length > 0 ? propConnections : fetchedConnections;
  const selected = accounts.find((c) => c.id === connectionId);
  const selectedBroken = selected?.status === "NEEDS_RECONNECT";

  const connect = async () => {
    setNotice(null);
    setIsConnecting(true);
    const opened = await connectInNewTab(providerId);
    waitingRef.current = opened;
    setIsConnecting(false);
    if (!opened) setNotice(`Couldn't open ${providerName}'s sign-in. Check your connection and try again.`);
  };

  return (
    <div className="space-y-2">
      {isLoading && accounts.length === 0 ? (
        <Field label={`${providerName} account`}>
          <Select disabled value="" placeholder="Loading accounts…" onChange={() => {}} />
        </Field>
      ) : accounts.length > 0 ? (
        <Field label={`${providerName} account`}>
          <Select value={connectionId || ""} onChange={(e) => onChange(e.target.value || null)}>
            <option value="" disabled>Select an account</option>
            {accounts.map((conn) => (
              <option key={conn.id} value={conn.id}>
                {conn.email || conn.name || `${providerName} account (${conn.id.slice(-6)})`}
                {conn.status === "NEEDS_RECONNECT" ? " (reconnect needed)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <div className="space-y-2 rounded-control border border-dashed border-line-strong p-3.5">
          <p className="text-sm text-ink-muted">No {providerName} account connected yet.</p>
          <Button variant="outline" size="sm" onClick={connect} loading={isConnecting} leftIcon={<Plus className="size-3.5" />}>Connect {providerName}</Button>
          {providerId === "gmail" && <GoogleUnverifiedNote />}
        </div>
      )}

      {selectedBroken && (
        <Alert tone="warning" title={`${providerName} stopped accepting this account`}>
          <p>Flows that use it can&apos;t run until you reconnect it. Your setup here is kept.</p>
          {selected.lastError && <p className="mt-1 break-words text-xs">Details: {selected.lastError}</p>}
          <Button variant="outline" size="sm" className="mt-2" onClick={connect} loading={isConnecting} leftIcon={<RefreshCw className="size-3.5" />}>
            Reconnect {providerName}
          </Button>
        </Alert>
      )}

      {!isLoading && accounts.length > 0 && (
        <div>
          <button type="button" onClick={connect} disabled={isConnecting} className="text-xs font-medium text-primary hover:underline cursor-pointer disabled:opacity-60">
            + Connect another {providerName} account
          </button>
          {providerId === "slack" && (
            <p className="mt-0.5 text-xs text-ink-muted">On Slack&apos;s page, use the workspace menu (top right) to pick the workspace that has your channel.</p>
          )}
        </div>
      )}

      {loadError && <p className="text-xs text-danger">{loadError}</p>}
      {notice && <Alert tone="warning" onDismiss={() => setNotice(null)}>{notice}</Alert>}
    </div>
  );
}
