// Shared by the built-in tools (Formatter, Math, Date & time, Data).
const { resolveTemplate } = require("../conditions");

/** (key) => the field's text with {{data}} filled in. Fields are nested (builder) or flat (API). */
function fieldReader(step, context) {
  const config = step.config?.config || step.config || {};
  return (key, fallback = "") => {
    const text = resolveTemplate(context, String(config[key] ?? ""));
    return text === "" ? fallback : text;
  };
}

/** "1,299.50" or "$40" -> number. Throws when it isn't a number: a wrong total is worse than a failed step. */
function toNumber(text, label) {
  const cleaned = String(text).replace(/[,\s$€£₹%]/g, "");
  const n = Number(cleaned);
  if (cleaned === "" || !Number.isFinite(n)) throw new Error(`${label} must be a number, but it was "${String(text).slice(0, 60)}".`);
  return n;
}

/** A date from an ISO string, most readable formats, or a Unix timestamp. Empty = now. */
function toDate(text, label) {
  const value = String(text).trim();
  if (!value) return new Date();
  // 10 digits = seconds (Slack, Stripe), 13 = milliseconds.
  const date = /^\d{10}(\.\d+)?$/.test(value) ? new Date(Number(value) * 1000) : /^\d{13}$/.test(value) ? new Date(Number(value)) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} isn't a date Flowline can read: "${value.slice(0, 60)}".`);
  return date;
}

/** Rounds off binary noise (0.1 + 0.2) without changing real decimals. */
const tidy = (n) => Number(n.toPrecision(15));

module.exports = { fieldReader, toNumber, toDate, tidy };
