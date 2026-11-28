"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { WAKING_EVENT, isWaking } from "@/lib/serverWaking";

/** Shown while an API request is unusually slow, which almost always means the server is starting. */
export function WakingBanner() {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    const onChange = (e) => setWaking(Boolean(e.detail));
    window.addEventListener(WAKING_EVENT, onChange);
    queueMicrotask(() => setWaking(isWaking())); // a request may already be slow
    return () => window.removeEventListener(WAKING_EVENT, onChange);
  }, []);

  if (!waking) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-control border border-line bg-surface px-4 py-2.5 text-sm shadow-raised animate-fadeIn">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary" />
      <p className="text-ink-muted">
        <span className="font-medium text-ink">Waking up the server…</span> Flowline&apos;s free hosting sleeps when idle, so the
        first request can take up to a minute. Everything after that is fast.
      </p>
    </div>
  );
}
