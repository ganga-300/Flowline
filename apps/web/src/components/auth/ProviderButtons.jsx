"use client";

import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/icons/BrandLogo";
import { Spinner } from "@/components/ui";
import { API_BASE_URL } from "@/lib/api";
import { startSignIn } from "@/lib/signIn";

const PROVIDERS = [
  { id: "google", name: "Google" },
  { id: "github", name: "GitHub" },
  { id: "slack", name: "Slack" },
];

/** "Continue with Google / GitHub / Slack", for signing up and logging in alike. */
export function ProviderButtons({ onError }) {
  const [available, setAvailable] = useState(null); // null: not known yet, show all
  const [leaving, setLeaving] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/auth/providers`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => alive && data && setAvailable(data.providers))
      .catch(() => {});
    // Coming back with the browser's Back button restores the page as it was: buttons on again.
    const onShow = (e) => e.persisted && setLeaving(null);
    window.addEventListener("pageshow", onShow);
    return () => {
      alive = false;
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  const shown = PROVIDERS.filter((p) => !available || available.includes(p.id));
  if (shown.length === 0) return null;

  const start = async (id) => {
    setLeaving(id);
    try {
      await startSignIn(id);
    } catch {
      setLeaving(null);
      onError("Your browser blocked the sign-in. Allow site storage for Flowline and try again.");
    }
  };

  return (
    <>
      <div className="mt-8 space-y-2.5">
        {shown.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => start(p.id)}
            disabled={Boolean(leaving)}
            className="flex h-11 w-full items-center justify-center gap-2.5 rounded-control border border-line bg-surface text-sm font-medium text-ink shadow-card transition-colors hover:border-line-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-60 cursor-pointer"
          >
            {leaving === p.id ? <Spinner className="size-4" /> : <BrandLogo app={p.id} className="size-[18px]" />}
            Continue with {p.name}
          </button>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-3 text-xs text-ink-faint" aria-hidden="true">
        <span className="h-px flex-1 bg-line-strong" /> or use your email <span className="h-px flex-1 bg-line-strong" />
      </div>
    </>
  );
}
