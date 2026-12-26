"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui";
import { AppIcon } from "@/components/icons/AppIcon";
import { TEMPLATES } from "@/features/templates/templates";
import { templatePreview } from "@/features/templates/templatePreview";
import { cn } from "@/lib/cn";
import { useSignedIn } from "@/lib/useSignedIn";
import { SectionHeading } from "./SectionHeading";

function PreviewStep({ app, label, title, children, last }) {
  return (
    <li className="relative flex gap-4 pb-6 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[21px] top-11 border-l-2 border-dashed border-line-strong" />}
      <AppIcon app={app} size="lg" className="relative shadow-card" />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-xs text-ink-muted">{label}</p>
        <p className="text-[15px] font-semibold text-ink">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** The Flow itself: its trigger and steps, filled in with example data. */
function WorkflowPreview({ template }) {
  const { trigger, steps } = templatePreview(template);
  return (
    <ol key={template.id} className="animate-fadeIn">
      <PreviewStep app={trigger.app} label="When this happens" title={trigger.title} />
      {steps.map((s, i) => (
        <PreviewStep key={s.id} app={s.app} label={i === 0 ? "Flowline does this" : "Then this"} title={s.title} last={i === steps.length - 1}>
          <div className="mt-2.5 space-y-2 rounded-2xl border border-line bg-surface p-4 text-sm leading-relaxed text-ink shadow-card">
            {s.fields.map((f) => (
              <p key={f.key} className={cn("whitespace-pre-line break-words", (f.key === "title" || f.key === "subject") && "font-semibold")}>
                {f.parts.map((p, j) => (p.isData ? <span key={j} className="rounded bg-primary-soft px-1 py-0.5 text-primary">{p.text}</span> : p.text))}
              </p>
            ))}
          </div>
        </PreviewStep>
      ))}
    </ol>
  );
}

/**
 * Pick a workflow and see the Flow it creates. The same templates the app offers ("Start from
 * a template" on the dashboard), so what's shown is what you get.
 */
export function ExampleWorkflows() {
  const [activeId, setActiveId] = useState(TEMPLATES[0].id);
  const signedIn = useSignedIn();
  const active = TEMPLATES.find((t) => t.id === activeId);

  return (
    <section id="workflows" className="scroll-mt-24 bg-surface px-5 py-24 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <SectionHeading
          align="left"
          title="Pick a workflow. See what it does."
          description="Each one is a template: choose your accounts and it's ready to turn on. The highlighted words come from whatever started it."
        />

        <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
          <ul className="divide-y divide-line border-y border-line lg:self-start">
            {TEMPLATES.map((t) => {
              const isActive = t.id === activeId;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => setActiveId(t.id)}
                    aria-expanded={isActive}
                    className="group flex w-full items-center gap-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 cursor-pointer"
                  >
                    <span className="flex w-[92px] shrink-0 -space-x-1.5">
                      {t.apps.map((app, i) => <AppIcon key={`${app}-${i}`} app={app} />)}
                    </span>
                    <span className={cn("flex-1 text-[15px] font-semibold transition-colors", isActive ? "text-ink" : "text-ink-muted group-hover:text-ink")}>{t.title}</span>
                    <ArrowRight aria-hidden="true" className={cn("size-4 shrink-0 transition", isActive ? "rotate-90 text-primary lg:rotate-0" : "text-ink-faint")} />
                  </button>
                  {isActive && (
                    <div className="pb-5">
                      <p className="text-sm leading-relaxed text-ink-muted">{t.description}</p>
                      <Button href={signedIn ? `/flows/new?template=${encodeURIComponent(t.id)}` : "/signup"} size="sm" className="mt-4">
                        {signedIn ? "Use this workflow" : "Sign up to use it"}
                      </Button>
                      <div className="mt-5 rounded-card bg-canvas p-4 ring-1 ring-line lg:hidden"><WorkflowPreview template={t} /></div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="hidden min-h-[440px] rounded-[24px] bg-canvas p-8 ring-1 ring-line [background-image:radial-gradient(var(--color-line-strong)_1px,transparent_1px)] [background-size:20px_20px] lg:block">
            <WorkflowPreview template={active} />
          </div>
        </div>
      </div>
    </section>
  );
}
