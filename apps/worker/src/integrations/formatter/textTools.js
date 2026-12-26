// Formatter actions on text. Every one returns { output: { result, ... } }.
const { fieldReader } = require("../values");

async function replaceText(step, context) {
  const field = fieldReader(step, context);
  const parts = field("text").split(field("find"));
  return { output: { result: parts.join(field("replaceWith")), replacements: parts.length - 1 } };
}

const PICK = { first: 0, second: 1, third: 2, last: -1 };

async function splitText(step, context) {
  const field = fieldReader(step, context);
  const parts = field("text").split(field("separator", ",")).map((p) => p.trim());
  return { output: { result: parts.at(PICK[field("part", "first")] ?? 0) ?? "", count: parts.length, parts } };
}

async function shortenText(step, context) {
  const field = fieldReader(step, context);
  const text = field("text");
  const max = Math.floor(Number(field("maxLength", "100")));
  if (!(max >= 1)) throw new Error("Maximum Length must be a number of 1 or more.");
  const chars = [...text]; // by character, so an emoji isn't cut in half
  const shortened = chars.length > max;
  return { output: { result: shortened ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text, shortened } };
}

const ENTITIES = { "&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };

async function cleanText(step, context) {
  const field = fieldReader(step, context);
  let text = field("text");
  if (field("mode", "spaces") === "html") {
    // [^<>] and "or the end" keep these linear: unclosed tags in a large text would otherwise
    // be rescanned from every "<" and hold up the worker.
    text = text
      .replace(/<(script|style)\b[^<>]*>[^]*?(?:<\/\1>|$)/gi, "")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^<>]*>/gi, "\n")
      .replace(/<[^<>]*>/g, "")
      .replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (e) => ENTITIES[e]);
  }
  const result = text.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { output: { result } };
}

async function defaultValue(step, context) {
  const field = fieldReader(step, context);
  const text = field("text").trim();
  return { output: { result: text || field("fallback"), usedDefault: !text } };
}

const FINDERS = {
  email: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}/g,
  url: /https?:\/\/[^\s<>"')\]]+/g,
  number: /-?\d+(?:[.,]\d+)*/g,
};

async function findInText(step, context) {
  const field = fieldReader(step, context);
  const matches = field("text").match(FINDERS[field("kind", "email")] || FINDERS.email) || [];
  return { output: { result: matches[0] ?? "", found: matches.length > 0, count: matches.length, all: matches.join(", ") } };
}

module.exports = { replaceText, splitText, shortenText, cleanText, defaultValue, findInText };
