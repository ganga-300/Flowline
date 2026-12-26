"use client";

import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { Button, Spinner } from "@/components/ui";
import { announceConnection } from "@/lib/connectTab";

const NAMES = { github: "GitHub", gmail: "Gmail", slack: "Slack" };

/** Where a connect tab opened by the builder ends: reports back to the builder, then closes. */
export default function ConnectedPage() {
  const [result, setResult] = useState(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = {
      for: params.get("for"),
      provider: params.get("connected"),
      connectionId: params.get("connectionId"),
      error: params.get("error"),
    };
    announceConnection(outcome);
    queueMicrotask(() => setResult(outcome));
    if (outcome.error || !outcome.connectionId) return;
    const timer = setTimeout(() => window.close(), 1200);
    return () => clearTimeout(timer);
  }, []);

  const ok = result && !result.error && result.connectionId;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
      {!result ? (
        <Spinner className="size-6 text-primary" />
      ) : (
        <>
          <span className={`flex size-12 items-center justify-center rounded-full ${ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
            {ok ? <CircleCheck className="size-6" /> : <CircleAlert className="size-6" />}
          </span>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-ink">{ok ? `${NAMES[result.provider] || "Account"} connected` : "Couldn't connect"}</h1>
            <p className="max-w-sm text-sm text-ink-muted">
              {ok ? "It's selected in your Flow. You can close this tab." : result.error || "Go back to your Flow and try again."}
            </p>
          </div>
          <Button variant="secondary" onClick={() => window.close()}>Close this tab</Button>
        </>
      )}
    </main>
  );
}
