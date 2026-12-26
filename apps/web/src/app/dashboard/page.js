"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/api";
import { AppShell, PageHeader } from "@/components/layout";
import { Alert, Button, Modal, Toast } from "@/components/ui";
import { ZapCard, ZapCardSkeleton } from "@/features/zaps/ZapCard";
import { DraftList } from "@/features/zaps/DraftList";
import { accountName, accountsNeedingReconnect, reconnectBanner } from "@/features/zaps/zapHealth";
import { GettingStarted } from "@/features/templates/GettingStarted";
import { TemplateGrid, TemplateRow } from "@/features/templates/TemplateCards";
import { gettingStartedItems, hasAnyRun } from "@/features/templates/gettingStarted";

export default function DashboardPage() {
  const [zaps, setZaps] = useState([]);
  const [pollEverySeconds, setPollEverySeconds] = useState(null); // how often GitHub/Gmail/Slack are checked
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [runningZapId, setRunningZapId] = useState(null);
  const [toast, setToast] = useState(null); // { tone, message, href? }
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // For the getting-started checklist: undefined while loading, null if it couldn't be loaded.
  const [connections, setConnections] = useState(undefined);
  const [drafts, setDrafts] = useState([]);
  const [draftToDelete, setDraftToDelete] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((tone, message, ms = 5000, href = null) => {
    clearTimeout(toastTimer.current);
    setToast({ tone, message, href });
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);

  // quiet: refresh in place (e.g. a run's status after Run) without the loading skeleton.
  // background: the periodic refresh; a failure keeps what's shown instead of an error.
  const loadZaps = useCallback(async ({ quiet = false, background = false } = {}) => {
    if (!quiet && !background) setIsLoading(true);
    if (!background) setLoadError(null);
    try {
      const res = await authFetch("/zaps");
      const data = await res.json().catch(() => {
        throw new Error("Server returned an invalid response");
      });
      if (!res.ok) throw new Error(data.error || `Couldn't load your Flows (${res.status})`);
      setZaps(data.zaps || []);
      if (data.pollEverySeconds) setPollEverySeconds(data.pollEverySeconds);
    } catch (err) {
      if (background) return;
      setLoadError(err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message || "Failed to load Flows");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Only fetch when signed in; AppShell redirects to /login otherwise.
    if (!localStorage.getItem("flowline_token")) return;
    queueMicrotask(loadZaps);
    authFetch("/connections")
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        setConnections(res.ok && Array.isArray(data.connections) ? data.connections : null);
      })
      .catch(() => setConnections(null));
    authFetch("/drafts")
      .then(async (res) => res.ok && setDrafts((await res.json()).drafts || []))
      .catch(() => {}); // the Flows list already says when the server can't be reached
    return () => clearTimeout(toastTimer.current);
  }, [loadZaps]);

  // Keep each card's "last checked" and last run current while the dashboard is open.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && localStorage.getItem("flowline_token")) loadZaps({ background: true });
    }, 60_000);
    return () => clearInterval(id);
  }, [loadZaps]);

  const handleRun = async (zap) => {
    setRunningZapId(zap.id);
    try {
      const res = await authFetch(`/zaps/${zap.id}/run`, {
        method: "POST",
        body: JSON.stringify({ payload: { triggeredBy: "user_click", timestamp: new Date().toISOString() } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to run Flow");
      // The server says what actually happened: new events, nothing new, first check, or a read problem.
      // A started run links to its trace, so the result is one click away.
      const href = data.runId ? `/flows/${zap.id}/runs?run=${encodeURIComponent(data.runId)}` : null;
      showToast(data.success === false ? "warning" : "success", data.message || "Flow triggered. Actions are running.", href ? 10000 : 7000, href);
      // Show the run's outcome (after a moment) or the new "last checked" on the card.
      setTimeout(() => loadZaps({ background: true }), data.runId ? 3000 : 0);
    } catch (err) {
      showToast("danger", err.message || "Failed to run Flow");
    } finally {
      setRunningZapId(null);
    }
  };

  // Pausing cancels runs that are waiting, so it asks first; turning on doesn't.
  const [pauseTarget, setPauseTarget] = useState(null);
  const [isPausing, setIsPausing] = useState(false);
  const handleToggle = (zap) => (zap.status === "ENABLED" ? setPauseTarget(zap) : setStatus(zap, "ENABLED"));
  const confirmPause = async () => {
    setIsPausing(true);
    await setStatus(pauseTarget, "DISABLED");
    setIsPausing(false);
    setPauseTarget(null);
  };

  const setStatus = async (zap, nextStatus) => {
    try {
      const res = await authFetch(`/zaps/${zap.id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to update Flow status");
      }
      setZaps((prev) => prev.map((z) => (z.id === zap.id ? { ...z, status: nextStatus } : z)));
      if (nextStatus === "ENABLED") loadZaps({ background: true }); // its checks start over
      showToast(
        "success",
        nextStatus === "ENABLED"
          ? zap.trigger?.type === "POLLING" ? "Flow turned on. It starts from now: anything that arrived while it was off won't run." : "Flow turned on."
          : "Flow paused. Runs that haven't started yet are cancelled.",
        5000
      );
    } catch (err) {
      showToast("danger", err.message || "Failed to update Flow status");
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await authFetch(`/zaps/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete Flow");
      }
      setZaps((prev) => prev.filter((z) => z.id !== deleteTarget.id));
      showToast("success", "Flow deleted.", 3000);
      setDeleteTarget(null);
    } catch (err) {
      showToast("danger", err.message || "Failed to delete Flow");
    } finally {
      setIsDeleting(false);
    }
  };

  const confirmDeleteDraft = async () => {
    setIsDeleting(true);
    try {
      const res = await authFetch(`/drafts/${draftToDelete.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Couldn't delete the draft");
      setDrafts((prev) => prev.filter((d) => d.id !== draftToDelete.id));
      setDraftToDelete(null);
    } catch (err) {
      showToast("danger", err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const activeCount = zaps.filter((z) => z.status === "ENABLED").length;
  const brokenAccounts = useMemo(() => accountsNeedingReconnect(zaps), [zaps]);
  const banner = reconnectBanner(brokenAccounts);
  // The checklist stays until some Flow has run; it waits for /connections so items don't flicker.
  const showChecklist = !isLoading && !loadError && connections !== undefined && !hasAnyRun(zaps);

  return (
    <AppShell>
      <PageHeader
        title="Flows"
        description={
          zaps.length > 0
            ? `${zaps.length} Flow${zaps.length === 1 ? "" : "s"}, ${activeCount} on. Run them now, pause them, or see what happened.`
            : "Your automations between GitHub, Slack and Gmail."
        }
        actions={<Button href="/flows/new" leftIcon={<Plus className="size-4" />}>New Flow</Button>}
      />

      {loadError && (
        <Alert tone="danger" title="Couldn't load your Flows" className="mb-6">
          {loadError}{" "}
          <button type="button" onClick={() => loadZaps()} className="font-medium text-ink underline underline-offset-2 cursor-pointer">Try again</button>
        </Alert>
      )}

      {banner && !isLoading && (
        <Alert tone="warning" title={banner.title} className="mb-6">
          <p>{banner.body}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {brokenAccounts.map((a) => (
              <Button key={a.connectionId} size="sm" variant="outline" href={`/connections?app=${encodeURIComponent(a.app)}`} leftIcon={<RefreshCw className="size-3.5" />}>
                Reconnect {accountName(a)}
              </Button>
            ))}
          </div>
        </Alert>
      )}

      {!isLoading && <DraftList drafts={drafts} onDelete={setDraftToDelete} />}

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <ZapCardSkeleton key={i} />)}
        </div>
      ) : zaps.length === 0 && !loadError ? (
        <>
          {showChecklist && <GettingStarted welcome items={gettingStartedItems({ connections, zaps })} />}
          <TemplateGrid />
        </>
      ) : (
        <>
          {showChecklist && <GettingStarted items={gettingStartedItems({ connections, zaps })} />}
          {!loadError && <TemplateRow />}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {zaps.map((zap) => (
              <ZapCard
                key={zap.id}
                zap={zap}
                pollEverySeconds={pollEverySeconds}
                running={runningZapId === zap.id}
                onRun={handleRun}
                onToggle={handleToggle}
                onDelete={setDeleteTarget}
              />
            ))}
          </div>
        </>
      )}

      <Modal
        open={Boolean(pauseTarget)}
        onClose={() => !isPausing && setPauseTarget(null)}
        title={`Pause "${pauseTarget?.zapName || "this Flow"}"?`}
        description="It stops reacting to new events, and runs that haven't started yet are cancelled. You can turn it on again at any time."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPauseTarget(null)} disabled={isPausing}>Cancel</Button>
            <Button onClick={confirmPause} loading={isPausing}>Pause Flow</Button>
          </>
        }
      />

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !isDeleting && setDeleteTarget(null)}
        title={`Delete "${deleteTarget?.zapName || "this Flow"}"?`}
        description="Its run history is deleted too. This can't be undone."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>Cancel</Button>
            <Button variant="danger" onClick={confirmDelete} loading={isDeleting}>Delete Flow</Button>
          </>
        }
      />

      <Modal
        open={Boolean(draftToDelete)}
        onClose={() => !isDeleting && setDraftToDelete(null)}
        title={`Delete the draft "${draftToDelete?.name}"?`}
        description={draftToDelete?.zapId ? "Your unpublished changes are deleted. The published Flow keeps running as it is." : "This Flow was never published, so nothing of it is kept. This can't be undone."}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDraftToDelete(null)} disabled={isDeleting}>Cancel</Button>
            <Button variant="danger" onClick={confirmDeleteDraft} loading={isDeleting}>Delete draft</Button>
          </>
        }
      />

      {toast && (
        <Toast tone={toast.tone} onClose={() => setToast(null)}>
          {toast.message}
          {toast.href && (
            <>
              {" "}
              <Link href={toast.href} className="font-medium text-primary underline underline-offset-2">View run</Link>
            </>
          )}
        </Toast>
      )}
    </AppShell>
  );
}
