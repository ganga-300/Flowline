"use client";

import Link from "next/link";
import { ArrowRight, Trash2 } from "lucide-react";
import { AppIcon } from "@/components/icons/AppIcon";
import { formatRelativeTime } from "@/features/runs/runStatus";

/** Unpublished work: new Flows, and edits to published ones. Click to pick up where it stopped. */
export function DraftList({ drafts, onDelete }) {
  if (drafts.length === 0) return null;
  return (
    <section aria-labelledby="drafts-title" className="mb-8">
      <h2 id="drafts-title" className="mb-3 text-sm font-semibold text-ink">Drafts</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">
        {drafts.map((d) => (
          <li key={d.id} className="group flex items-center gap-2 pr-3 transition-colors hover:bg-subtle/60">
            <Link
              href={d.zapId ? `/flows/${d.zapId}/edit` : `/flows/new?draft=${d.id}`}
              className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
            >
              <span className="flex shrink-0 gap-1">
                {(d.apps.length ? d.apps.slice(0, 3) : ["webhook"]).map((app, i) => <AppIcon key={`${app}-${i}`} app={app} size="sm" />)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{d.name}</span>
                <span className="block text-xs text-ink-muted">
                  {d.zapId ? "Unpublished changes" : "Not published yet"} · edited {formatRelativeTime(d.updatedAt)}
                </span>
              </span>
              <span className="hidden shrink-0 items-center gap-1 text-sm font-medium text-primary sm:inline-flex">
                Continue <ArrowRight className="size-3.5" aria-hidden="true" />
              </span>
            </Link>
            <button type="button" onClick={() => onDelete(d)} aria-label={`Delete the draft "${d.name}"`} title="Delete draft" className="rounded-md p-2 text-ink-faint transition-colors hover:bg-danger-soft hover:text-danger cursor-pointer">
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
