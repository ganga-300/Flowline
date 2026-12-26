"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { signInErrorMessage } from "@/lib/signIn";
import { Alert, Button, Field, Input } from "@/components/ui";
import { RedirectIfSignedIn } from "./RedirectIfSignedIn";
import { ProviderButtons } from "./ProviderButtons";
import { CheckYourEmail } from "./ConfirmEmail";
import { post } from "./authApi";

const COPY = {
  login: {
    title: "Welcome back",
    subtitle: "Log in to your automations.",
    submit: "Log in",
    submitting: "Logging in...",
    switchText: "Don't have an account?",
    switchLink: { href: "/signup", label: "Sign up" },
  },
  signup: {
    title: "Create your account",
    subtitle: "Connect GitHub, Slack and Gmail and build your first Flow.",
    submit: "Create account",
    submitting: "Creating account...",
    switchText: "Already have an account?",
    switchLink: { href: "/login", label: "Log in" },
  },
};

/**
 * Shared login/signup form. mode: "login" | "signup" (also the API path: /auth/<mode>).
 * Signing up doesn't sign in: the account is created by the link in the email.
 */
export function AuthForm({ mode }) {
  const copy = COPY[mode];
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [confirmEmail, setConfirmEmail] = useState(null); // the address a confirm link was sent to
  const [canResend, setCanResend] = useState(false); // logging in to a signup that isn't confirmed

  // Back from Google, GitHub or Slack without signing in: /login?signin_error=...
  useEffect(() => {
    const message = signInErrorMessage(window.location.search);
    if (!message) return;
    queueMicrotask(() => setError(message));
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setCanResend(false);
    setIsSubmitting(true);
    try {
      const data = await post(`/auth/${mode}`, { email, password });
      if (data.confirmationSent) {
        setConfirmEmail(data.email);
        setIsSubmitting(false);
        return;
      }
      localStorage.setItem("flowline_token", data.token);
      router.push("/dashboard"); // the button keeps loading until the page changes
    } catch (err) {
      setError(err.message);
      setCanResend(err.code === "email_unconfirmed");
      setIsSubmitting(false);
    }
  };

  const resend = async () => {
    setError(null);
    setCanResend(false);
    setIsSubmitting(true);
    try {
      await post("/auth/resend-verification", { email });
      setConfirmEmail(email.trim());
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (confirmEmail) return <CheckYourEmail email={confirmEmail} onChangeEmail={() => setConfirmEmail(null)} />;

  return (
    <>
      <RedirectIfSignedIn />
      <div className="text-center">
        <h1 className="heading-display text-4xl text-ink">{copy.title}</h1>
        <p className="mt-2 text-sm text-ink-muted">{copy.subtitle}</p>
      </div>

      <ProviderButtons onError={setError} />

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {error && (
          <Alert tone="danger" onDismiss={() => setError(null)}>
            {error}{" "}
            {canResend && <button type="button" onClick={resend} className="font-medium text-primary underline underline-offset-2 cursor-pointer">Send a new link</button>}
          </Alert>
        )}

        <Field label="Email" htmlFor="email">
          <Input
            id="email"
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>

        <Field label="Password" htmlFor="password" hint={mode === "signup" ? "At least 8 characters." : undefined}>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              required
              minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-ink-faint hover:text-ink cursor-pointer"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>

        {mode === "login" && (
          <p className="-mt-1 text-right text-sm">
            <Link href="/forgot-password" className="font-medium text-primary hover:text-primary-hover">Forgot password?</Link>
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
          {isSubmitting ? copy.submitting : copy.submit}
        </Button>

        {mode === "signup" && (
          <p className="text-center text-xs text-ink-muted">
            By creating an account you agree to the{" "}
            <Link href="/terms" className="underline underline-offset-2 hover:text-ink">Terms of Service</Link> and{" "}
            <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy Policy</Link>.
          </p>
        )}
      </form>

      {mode === "login" && (
        <p className="mt-6 rounded-control bg-white/60 px-3 py-2 text-center text-sm text-ink-muted">
          Just looking around?{" "}
          <Link href="/demo" className="font-medium text-primary hover:text-primary-hover">Try the live demo</Link>, no signup needed.
        </p>
      )}

      <p className="mt-6 text-center text-sm text-ink-muted">
        {copy.switchText}{" "}
        <Link href={copy.switchLink.href} className="font-medium text-primary hover:text-primary-hover">
          {copy.switchLink.label}
        </Link>
      </p>
    </>
  );
}
