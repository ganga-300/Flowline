import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Shown next to "Connect Gmail". Flowline's Google app isn't verified by Google (verification
 * of Gmail access is a paid security review), so Google shows a warning screen first. Saying
 * so up front keeps that screen from looking like something went wrong.
 */
export function GoogleUnverifiedNote({ className }) {
  return (
    <div className={cn("flex gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-xs text-ink-muted", className)}>
      <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <p>
        <span className="font-medium text-ink">Google will say it hasn&apos;t verified Flowline.</span> That&apos;s expected for
        apps that haven&apos;t been through Google&apos;s paid review. Choose <span className="font-medium text-ink">Advanced</span>,
        then <span className="font-medium text-ink">Go to Flowline</span> to continue. Flowline only reads the emails your Flows
        watch and sends the emails your Flows send, and you can revoke access any time in your Google account.
      </p>
    </div>
  );
}
