import { Check } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";

/**
 * Welcome card: a step counter (1 - 2 - 3) with the current step's explanation and button
 * below it. items: from gettingStartedItems().
 * welcome: show the full welcome (no Flows yet) instead of the compact "Getting started" title.
 */
export function GettingStarted({ items, welcome = false }) {
  const doneCount = items.filter((i) => i.done).length;
  const currentIndex = items.findIndex((i) => !i.done);
  const current = items[currentIndex];

  return (
    <section aria-labelledby="getting-started-title" className="mb-6 rounded-card border border-line bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="getting-started-title" className={cn("font-semibold text-ink", welcome ? "text-lg" : "text-base")}>
          {welcome ? "Welcome to Flowline" : "Getting started"}
        </h2>
        <p className="text-sm text-ink-muted tabular-nums">{doneCount} of {items.length} done</p>
      </div>
      {welcome && (
        <p className="mt-1 max-w-2xl text-sm text-ink-muted">
          A Flow runs on its own: when something happens in GitHub, Gmail, Slack or a webhook, Flowline does the next steps for you.
        </p>
      )}

      <ol className="mt-6 grid grid-cols-3">
        {items.map((item, i) => {
          const isCurrent = i === currentIndex;
          return (
            <li key={item.id} aria-current={isCurrent ? "step" : undefined} className="relative flex flex-col items-center px-1 text-center">
              {/* The line to the next step, coloured once this one is done. */}
              {i < items.length - 1 && (
                <span aria-hidden="true" className={cn("absolute left-[calc(50%+26px)] right-[calc(-50%+26px)] top-[17px] h-0.5 rounded-full", item.done ? "bg-success" : "bg-line")} />
              )}
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                  item.done ? "bg-success text-white" : isCurrent ? "bg-primary text-white ring-4 ring-primary-soft" : "border border-line-strong bg-surface text-ink-muted"
                )}
              >
                {item.done ? <Check className="size-4" strokeWidth={3} aria-hidden="true" /> : i + 1}
              </span>
              <span className={cn("mt-2.5 text-xs font-medium sm:text-sm", isCurrent ? "text-ink" : "text-ink-muted")}>
                {item.title}
                <span className="sr-only">{item.done ? " (done)" : " (to do)"}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {current && (
        <div className="mt-6 flex flex-col gap-3 rounded-control bg-subtle/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-muted">{current.description}</p>
          {current.href && <Button href={current.href} size="sm" className="shrink-0">{current.cta}</Button>}
        </div>
      )}
    </section>
  );
}
