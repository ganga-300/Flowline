// Date & time actions. Dates are read as ISO, common formats or Unix timestamps; empty = now.
const { fieldReader, toNumber, toDate } = require("../values");

const UNIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 604_800_000 };

/** Adds calendar months, staying in the target month: Jan 31 + 1 month = Feb 28. */
function addMonths(date, months) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

async function addTime(step, context) {
  const field = fieldReader(step, context);
  const date = toDate(field("dateString"), "Date");
  const amount = toNumber(field("amount"), "Amount");
  const unit = field("unit", "days");
  const result = unit === "months" ? addMonths(date, Math.trunc(amount)) : new Date(date.getTime() + amount * (UNIT_MS[unit] ?? UNIT_MS.days));
  if (Number.isNaN(result.getTime())) throw new Error("The resulting date is out of range. Use a smaller amount.");
  return { output: { result: result.toISOString(), date: result.toISOString().slice(0, 10), timestamp: result.getTime() } };
}

async function dateDifference(step, context) {
  const field = fieldReader(step, context);
  const ms = toDate(field("endDate"), "End Date") - toDate(field("startDate"), "Start Date");
  const unit = field("unit", "days");
  return { output: { result: Math.trunc(ms / (UNIT_MS[unit] ?? UNIT_MS.days)), isPast: ms < 0 } };
}

async function convertTimezone(step, context) {
  const field = fieldReader(step, context);
  const date = toDate(field("dateString"), "Date");
  const timeZone = field("timezone", "UTC");
  let format;
  try {
    format = (options) => new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date);
    return {
      output: {
        result: format({ dateStyle: "medium", timeStyle: "short" }),
        date: new Intl.DateTimeFormat("en-CA", { timeZone }).format(date), // YYYY-MM-DD
        time: format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
        weekday: format({ weekday: "long" }),
      },
    };
  } catch (err) {
    if (err instanceof RangeError) throw new Error(`"${timeZone}" isn't a time zone. Choose one from the list.`);
    throw err;
  }
}

module.exports = { addTime, dateDifference, convertTimezone };
