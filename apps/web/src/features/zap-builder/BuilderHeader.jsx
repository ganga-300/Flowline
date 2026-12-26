"use client";

import { useState } from "react";
import { ArrowLeft, Check, CloudAlert, Loader2, Pencil } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/lib/cn";

/**
 * Top bar: back, editable Flow name, whether the draft is saved, Discard, and Publish.
 * Changes save as a draft by themselves; what's live only changes on Publish.
 */
export function BuilderHeader({ zapName, onRename, isEditing, saveState, hasDraft, isPublishing, onPublish, onLeave, onDiscard }) {
  const [editingName, setEditingName] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
        <Logo showWordmark={false} />
        <button type="button" onClick={onLeave} aria-label="Back to Flows" className="rounded-control p-2 text-ink-muted hover:bg-subtle hover:text-ink cursor-pointer">
          <ArrowLeft className="size-4" />
        </button>
        <div className="h-5 w-px bg-line" />

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {editingName ? (
            <input
              autoFocus
              aria-label="Flow name"
              value={zapName}
              onChange={(e) => onRename(e.target.value)}
              onBlur={() => setEditingName(false)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && setEditingName(false)}
              className="h-9 w-full max-w-sm rounded-control border border-primary bg-surface px-2.5 text-base font-semibold text-ink outline-none ring-2 ring-primary/20"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingName(true)}
              className="group flex min-w-0 items-center gap-2 rounded-control px-2.5 py-1.5 hover:bg-subtle cursor-pointer"
              title="Rename"
            >
              <span className="truncate text-base font-semibold text-ink">{zapName || "Untitled Flow"}</span>
              <Pencil className="size-3.5 shrink-0 text-ink-faint opacity-0 transition group-hover:opacity-100" />
            </button>
          )}
          <Badge tone={isEditing ? "neutral" : "primary"} className="shrink-0 max-sm:hidden">{isEditing ? "Editing" : "Draft"}</Badge>
          <SaveStatus state={saveState} hasDraft={hasDraft} isEditing={isEditing} />
        </div>

        {hasDraft && (
          <Button variant="ghost" onClick={onDiscard} disabled={isPublishing} className="max-sm:hidden">
            {isEditing ? "Discard changes" : "Delete draft"}
          </Button>
        )}
        <Button onClick={onPublish} loading={isPublishing}>{isEditing ? "Publish changes" : "Publish"}</Button>
      </div>
    </header>
  );
}

function SaveStatus({ state, hasDraft, isEditing }) {
  const status =
    state === "error" ? { icon: CloudAlert, text: "Not saved. Trying again…", tone: "text-danger" } :
    state === "pending" || state === "saving" ? { icon: Loader2, text: "Saving draft…", spin: true } :
    hasDraft ? { icon: Check, text: isEditing ? "Draft saved, not live yet" : "Draft saved" } :
    isEditing ? { icon: Check, text: "Published" } : null;
  const Icon = status?.icon;
  return (
    <span aria-live="polite" className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs", status?.tone || "text-ink-faint")}>
      {status && (
        <>
          <Icon className={cn("size-3.5", status.spin && "animate-spin")} aria-hidden="true" />
          <span className="max-md:sr-only">{status.text}</span>
        </>
      )}
    </span>
  );
}
