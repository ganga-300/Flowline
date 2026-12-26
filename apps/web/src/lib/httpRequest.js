// Rules for the "HTTP request" step's form. Pure, so they're unit-tested.

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/** GET requests carry no body (the worker never sends one): their data goes in the URL. */
export function methodHasBody(method) {
  return String(method || "POST").toUpperCase() !== "GET";
}

/**
 * Why the body can't be right, or null. Only text that starts like JSON is checked, with
 * {{data}} placeholders counted as values; anything else is sent as plain text.
 */
export function jsonBodyProblem(body) {
  const text = typeof body === "string" ? body.trim() : "";
  if (!/^[{[]/.test(text)) return null;
  try {
    JSON.parse(text);
    return null;
  } catch {
    // {"count": {{trigger.n}}} is fine: it becomes JSON once filled in.
  }
  if (/^\{\{[^{}]+\}\}$/.test(text)) return null;
  try {
    JSON.parse(text.replace(/\{\{[^{}]+\}\}/g, "0"));
    return null;
  } catch {
    return "This isn't valid JSON yet. Check for a missing quote, comma or bracket.";
  }
}
