"use client";

import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui";
import { useSignedIn } from "@/lib/useSignedIn";

/** The landing page's main buttons: sign up or try the demo, or back to the app when signed in. */
export function SignedInActions({ signUpLabel = "Get started" }) {
  const signedIn = useSignedIn();
  if (signedIn) {
    return <Button href="/dashboard" size="lg" rightIcon={<ArrowRight className="size-4" />}>Open your dashboard</Button>;
  }
  return (
    <>
      <Button href="/signup" size="lg" rightIcon={<ArrowRight className="size-4" />}>{signUpLabel}</Button>
      <Button href="/demo" size="lg" variant="outline" className="bg-white/70 backdrop-blur">Try the live demo</Button>
    </>
  );
}
