"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MailCheck } from "lucide-react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { post } from "./authApi";

const RESEND_WAIT = 30; // seconds between "Send again" clicks

/** After signing up: the account exists only once the emailed link is opened. */
export function CheckYourEmail({ email, onChangeEmail }) {
  const [wait, setWait] = useState(RESEND_WAIT);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { tone, message }

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const resend = async () => {
    setBusy(true);
    setResult(null);
    try {
      await post("/auth/resend-verification", { email });
      setResult({ tone: "success", message: "Sent. Use the newest email; the earlier link no longer works." });
      setWait(RESEND_WAIT);
    } catch (err) {
      setResult({ tone: "danger", message: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary">
        <MailCheck className="size-6" />
      </span>
      <h1 className="heading-display mt-4 text-3xl text-ink">Confirm your email</h1>
      <p className="mt-2 text-sm text-ink-muted">
        We sent a link to <span className="break-all font-medium text-ink">{email}</span>. Open it and enter your password to create your account.
        It works for 24 hours; check spam if it isn&apos;t there in a few minutes.
      </p>
      {result && <Alert tone={result.tone} className="mt-5 text-left">{result.message}</Alert>}
      <Button variant="secondary" className="mt-6 w-full" onClick={resend} loading={busy} disabled={wait > 0}>
        {wait > 0 ? `Send again in ${wait}s` : "Send again"}
      </Button>
      <button type="button" onClick={onChangeEmail} className="mt-4 text-sm font-medium text-primary hover:text-primary-hover cursor-pointer">
        Wrong address? Change it
      </button>
    </div>
  );
}

/**
 * The page the emailed link opens. It asks for the signup's password, so an account someone
 * else started with this address can't be activated for them by mistake.
 */
export function VerifyEmail({ token }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(token ? null : "This link is incomplete. Open it from the email again.");

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await post("/auth/verify-email", { token, password });
      localStorage.setItem("flowline_token", data.token);
      router.push("/dashboard"); // the button keeps loading until the page changes
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary">
        <MailCheck className="size-6" />
      </span>
      <h1 className="heading-display mt-4 text-3xl text-ink">Activate your account</h1>
      <p className="mt-2 text-sm text-ink-muted">Enter the password you signed up with and you&apos;re in. If you didn&apos;t sign up for Flowline, just close this page.</p>
      {error && <Alert tone="danger" className="mt-5 text-left">{error}</Alert>}
      {token && (
        <form onSubmit={confirm} className="mt-6 space-y-4 text-left">
          <Field label="Password" htmlFor="password">
            <Input id="password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>{busy ? "Activating…" : "Activate my account"}</Button>
        </form>
      )}
      {error && (
        <p className="mt-5 text-sm text-ink-muted">
          <Link href="/login" className="font-medium text-primary hover:text-primary-hover">Log in</Link> or{" "}
          <Link href="/signup" className="font-medium text-primary hover:text-primary-hover">sign up again</Link>
        </p>
      )}
    </div>
  );
}
