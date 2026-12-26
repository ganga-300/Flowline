const { resolvePath } = require("../../conditions");
const { fieldReader } = require("../values");

/** Swaps a value for another using "key = value" lines, e.g. bug = #engineering. */
async function lookup(step, context) {
  const field = fieldReader(step, context);
  const wanted = field("value").trim().toLowerCase();
  for (const line of field("table").split("\n")) {
    const at = line.indexOf("=");
    if (at === -1) continue;
    if (line.slice(0, at).trim().toLowerCase() === wanted) return { output: { result: line.slice(at + 1).trim(), found: true } };
  }
  return { output: { result: field("fallback"), found: false } };
}

/** One value out of JSON text, by path: customer.name or items.0.price. */
async function jsonValue(step, context) {
  const field = fieldReader(step, context);
  let data;
  try {
    data = JSON.parse(field("json"));
  } catch {
    throw new Error("JSON Text isn't valid JSON, so no value could be read from it.");
  }
  const path = field("path").trim().replace(/\[(\d+)\]/g, ".$1").replace(/^\./, "");
  const value = resolvePath({ data }, `data.${path}`);
  const found = value !== undefined && value !== null;
  return { output: { result: !found ? "" : typeof value === "object" ? JSON.stringify(value) : value, found } };
}

module.exports = { lookup, jsonValue };
