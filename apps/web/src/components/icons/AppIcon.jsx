import { Braces, CalendarClock, Calculator, Type, Webhook, Zap } from "lucide-react";
import { cn } from "@/lib/cn";
import { BrandLogo, hasBrandLogo } from "./BrandLogo";

// Every screen shows apps through this component: official logos for the apps you connect,
// a symbol for the built-in tools.
const APPS = {
  github: { label: "GitHub" },
  slack: { label: "Slack" },
  gmail: { label: "Gmail" },
  webhook: { icon: Webhook, label: "Webhook" },
  formatter: { icon: Type, label: "Formatter" },
  math: { icon: Calculator, label: "Math" },
  dates: { icon: CalendarClock, label: "Date & time" },
  data: { icon: Braces, label: "Data" },
  discord: { label: "Discord" },
};

const sizes = { sm: "size-7 [&_svg]:size-3.5", md: "size-9 [&_svg]:size-4", lg: "size-11 [&_svg]:size-5" };

export function AppIcon({ app, size = "md", className }) {
  const { icon: Icon, label } = APPS[app] || { icon: Zap, label: app || "App" };
  return (
    <span title={label} className={cn("inline-flex shrink-0 items-center justify-center rounded-control border border-line bg-surface text-ink", sizes[size], className)}>
      {hasBrandLogo(app) ? <BrandLogo app={app} /> : <Icon aria-hidden="true" />}
      <span className="sr-only">{label}</span>
    </span>
  );
}
