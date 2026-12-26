// Email recipient lists ("To", "CC", "BCC"). Stored as text, "a@x.com, {{trigger.email.from}}",
// which is what the worker's Gmail step reads. Pure, so it's unit-tested.

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const TOKEN = /^\{\{.+?\}\}$/;

/** Text, or an older saved list, as separate recipients without repeats. */
export function parseRecipients(value) {
  const text = Array.isArray(value) ? value.join(",") : String(value ?? "");
  const found = [];
  // Commas, semicolons and new lines separate recipients, except inside {{...}}.
  for (const part of text.match(/(?:\{\{.*?\}\}|[^,;\n])+/g) || []) {
    const item = part.trim();
    if (!item) continue;
    // "a@x.com b@x.com" is two addresses; "Ada Lovelace <ada@x.com>" is one.
    const pieces = item.includes("<") ? [item] : item.match(/(?:\{\{.*?\}\}|\S)+/g);
    for (const piece of pieces) {
      if (!found.some((f) => f.toLowerCase() === piece.toLowerCase())) found.push(piece);
    }
  }
  return found;
}

export const joinRecipients = (items) => items.join(", ");

/** An address, "Name <address>", or something containing {{data}} (checked when the Flow runs). */
export function isValidRecipient(item) {
  if (TOKEN.test(item) || /\{\{.+?\}\}/.test(item)) return true;
  const named = item.match(/^[^<>]*<([^<>]+)>$/);
  return EMAIL.test(named ? named[1].trim() : item);
}

export const invalidRecipients = (value) => parseRecipients(value).filter((r) => !isValidRecipient(r));
