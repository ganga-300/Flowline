"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Spinner } from "@/components/ui";
import { API_BASE_URL } from "@/lib/api";
import { trackedFetch } from "@/lib/serverWaking";

/** Creates a demo account (POST /auth/demo), signs in, and opens the dashboard. */
export function DemoStart() {
  const router = useRouter();
  const [error, setError] = useState(null);
  const started = useRef(false); // React may run effects twice in development

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    trackedFetch(`${API_BASE_URL}/auth/demo`, { method: "POST" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.token) throw new Error(data.error || `Couldn't start the demo (${res.status}).`);
        localStorage.setItem("flowline_token", data.token);
        router.replace("/dashboard");
      })
      .catch((err) => setError(err instanceof TypeError ? "Can't reach the Flowline server right now. Please try again in a moment." : err.message));
  }, [router]);

  if (error) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="heading-display text-3xl text-ink">The demo didn&apos;t start</h1>
        <Alert tone="danger">{error}</Alert>
        <div className="flex justify-center gap-2">
          <Button variant="secondary" onClick={() => window.location.reload()}>Try again</Button>
          <Button href="/signup">Create an account</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 py-6 text-center">
      <Spinner className="mx-auto size-6" />
      <h1 className="heading-display text-3xl text-ink">Setting up your demo…</h1>
      <p className="text-sm text-ink-muted">
        A sample account with two working Flows and their run history. It&apos;s yours to explore for 24 hours.
      </p>
    </div>
  );
}
