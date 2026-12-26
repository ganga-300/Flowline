"use client";

import { useLinkStatus } from "next/link";
import { Spinner } from "./Spinner";

/** Inside a <Link>: `idle`, or a spinner while the page it leads to is loading. */
export function LinkPending({ idle = null, className = "size-4", showWhenIdle = true }) {
  const { pending } = useLinkStatus();
  if (pending) return <Spinner className={className} />;
  return showWhenIdle ? idle : null;
}
