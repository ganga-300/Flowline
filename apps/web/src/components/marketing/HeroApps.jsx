import { Fragment } from "react";
import { BrandLogo } from "@/components/icons/BrandLogo";

const APPS = [
  { id: "github", name: "GitHub" },
  { id: "slack", name: "Slack" },
  { id: "gmail", name: "Gmail" },
];

/** The connected apps' logos above the headline, joined the way steps are in a Flow. */
export function HeroApps() {
  return (
    <ul aria-label="Works with GitHub, Slack and Gmail" className="flex items-start justify-center">
      {APPS.map((app, i) => (
        <Fragment key={app.id}>
          {i > 0 && <li aria-hidden="true" className="mt-7 w-7 border-t-2 border-dashed border-ink/25 sm:mt-8 sm:w-14" />}
          <li className="flex w-16 flex-col items-center gap-2 sm:w-20">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-white shadow-raised ring-1 ring-white sm:size-16">
              <BrandLogo app={app.id} className="size-7 sm:size-8" />
            </span>
            <span className="text-xs font-medium text-ink sm:text-sm">{app.name}</span>
          </li>
        </Fragment>
      ))}
    </ul>
  );
}
