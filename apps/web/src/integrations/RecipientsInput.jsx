"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { controlClasses } from "@/components/ui/Input";
import { invalidRecipients, isValidRecipient, joinRecipients, parseRecipients } from "@/lib/recipients";

const tokenLabel = (item) => item.replace(/\{\{(.+?)\}\}/g, (_, path) => path.trim().split(".").slice(-2).join(" "));

/**
 * Several email addresses, each shown as a chip. Enter, a comma, a space or leaving the field
 * adds what was typed; pasting a list adds all of it. value/onChange: "a@x.com, b@x.com".
 */
export function RecipientsInput({ id, value, onChange, placeholder }) {
  const [text, setText] = useState("");
  const items = parseRecipients(value);
  const invalid = invalidRecipients(value);

  const add = (raw) => {
    if (raw.trim()) onChange(joinRecipients(parseRecipients([...items, raw])));
    setText("");
  };
  const remove = (index) => onChange(joinRecipients(items.filter((_, i) => i !== index)));

  return (
    <div className="space-y-1.5">
      <div
        className={cn(controlClasses, "flex min-h-10 cursor-text flex-wrap items-center gap-1.5 py-1.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20")}
        onClick={(e) => e.currentTarget.querySelector("input")?.focus()}
      >
        {items.map((item, i) => (
          <span
            key={item}
            title={item}
            className={cn(
              "inline-flex max-w-full items-center gap-1 rounded-md border py-0.5 pl-2 pr-1 text-xs font-medium",
              isValidRecipient(item) ? "border-primary/20 bg-primary-soft text-primary" : "border-danger/30 bg-danger-soft text-danger"
            )}
          >
            <span className="truncate">{tokenLabel(item)}</span>
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={(e) => { e.stopPropagation(); remove(i); }}
              className="rounded p-0.5 hover:bg-ink/10 cursor-pointer"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          type="text"
          inputMode="email"
          autoComplete="off"
          value={text}
          placeholder={items.length === 0 ? placeholder : "Add another…"}
          onChange={(e) => {
            const next = e.target.value;
            // A separator finishes the address, except while typing {{...}} or "Name <".
            const open = (next.match(/\{\{/g) || []).length > (next.match(/\}\}/g) || []).length;
            if (/[,;\n]/.test(next) && !open) add(next);
            else if (/\s$/.test(next) && isValidRecipient(next.trim())) add(next);
            else setText(next);
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (parseRecipients(pasted).length < 2) return;
            e.preventDefault();
            add(`${text}${pasted}`);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && items.length > 0) {
              remove(items.length - 1);
            }
          }}
          onBlur={() => add(text)}
          className="h-6 min-w-32 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
        />
      </div>
      {invalid.length > 0 && (
        <p role="alert" className="text-xs text-danger">
          {invalid.length === 1 ? `"${invalid[0]}" isn't a valid email address.` : `These aren't valid email addresses: ${invalid.join(", ")}.`}
        </p>
      )}
    </div>
  );
}
