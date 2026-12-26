const { fieldReader, toNumber, tidy } = require("../values");

/** percent of a number, and the number with it added or taken off (tax, tips, discounts). */
async function percentage(step, context) {
  const field = fieldReader(step, context);
  const value = toNumber(field("value"), "Number");
  const amount = (value * toNumber(field("percent"), "Percent")) / 100;
  return { output: { result: tidy(amount), increased: tidy(value + amount), decreased: tidy(value - amount) } };
}

async function formatNumber(step, context) {
  const field = fieldReader(step, context);
  const value = toNumber(field("value"), "Number");
  const style = field("style", "decimal");
  const decimals = Number(field("decimals", "2"));
  const digits = Number.isInteger(decimals) && decimals >= 0 && decimals <= 10 ? decimals : 2;
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  if (style === "percent") return { output: { result: `${new Intl.NumberFormat("en-US", options).format(value)}%`, number: value } };
  // Any other style is a currency code. Rupees are grouped the Indian way (1,00,000).
  if (style !== "decimal") Object.assign(options, { style: "currency", currency: style });
  return { output: { result: new Intl.NumberFormat(style === "INR" ? "en-IN" : "en-US", options).format(value), number: value } };
}

module.exports = { percentage, formatNumber };
