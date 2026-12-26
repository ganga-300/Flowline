"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Spinner } from "@/components/ui";
import { finishSignIn } from "@/lib/signIn";

/** Where "Continue with Google / GitHub / Slack" ends: swaps the code for a login, then opens the app. */
export function SignedIn() {
  const router = useRouter();
  const [error, setError] = useState(null);
  const started = useRef(false); // the code works once, and React may run effects twice in development

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
    window.history.replaceState(null, "", "/signed-in"); // the code doesn't stay in the address bar
    finishSignIn(code)
      .then(() => router.replace("/dashboard"))
      .catch((err) => setError(err instanceof TypeError ? "Can't reach the Flowline server right now. Please try again in a moment." : err.message));
  }, [router]);

  if (error) {
    return (
      <div className="space-y-5 text-center">
        <h1 className="heading-display text-3xl text-ink">You&apos;re not signed in yet</h1>
        <Alert tone="danger" className="text-left">{error}</Alert>
        <Button href="/login" className="w-full">Back to log in</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 py-6 text-center">
      <Spinner className="mx-auto size-6" />
      <h1 className="heading-display text-3xl text-ink">Signing you in…</h1>
    </div>
  );
}
