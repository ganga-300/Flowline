// The tools that need no account: Formatter, Math, Date & time, Data, and Discord (its API mocked).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { integrationRegistry } = require("../src/integrations/registry");
const { REQUIRED_FIELDS } = require("../src/integrations/requiredConfig");
const { isRetryable } = require("../src/recovery");

const run = async (key, config, trigger = {}) => (await integrationRegistry[key]({ id: "s", config: { config } }, { trigger, steps: {} })).output;
const web = (file) => import(pathToFileURL(path.join(__dirname, "../../web/src/integrations", file)).href);

test("each tool in the builder has a handler, outputs, and the same required fields as the worker", async () => {
  const { ACTION_OUTPUTS } = await web("stepOutputs.js");
  const apps = [];
  for (const f of ["formatter", "math", "dates", "data", "discord"]) apps.push(...Object.values(await web(`${f}.js`)));
  for (const app of apps) {
    for (const action of app.actions) {
      const key = `${app.id}:${action.id}`;
      assert.equal(typeof integrationRegistry[key], "function", key);
      assert.ok(ACTION_OUTPUTS[key]?.length, `${key} outputs`);
      const required = action.fields.filter((f) => f.required && f.defaultValue === undefined).map((f) => [f.key, f.label]);
      assert.deepEqual(REQUIRED_FIELDS[key], required, `${key} required fields`);
    }
  }
});

test("formatter: replace, split, shorten, clean, default, find", async () => {
  assert.equal((await run("formatter:replace_text", { text: "a.b.c", find: ".", replaceWith: "$&" })).result, "a$&b$&c", "plain text, not a pattern");
  assert.equal((await run("formatter:split_text", { text: "{{trigger.name}}", separator: " ", part: "last" }, { name: "Ada King Lovelace" })).result, "Lovelace");
  assert.equal((await run("formatter:split_text", { text: "one", part: "third" })).result, "", "no such part");
  assert.equal((await run("formatter:shorten_text", { text: "hello world", maxLength: "6" })).result, "hello…");
  assert.equal((await run("formatter:shorten_text", { text: "👍👍👍", maxLength: "3" })).result, "👍👍👍");
  assert.equal((await run("formatter:clean_text", { mode: "html", text: "<style>x{}</style><p>Hi&nbsp;<b>Ada</b></p><p>1 &lt; 2 &amp;lt;</p>" })).result, "Hi Ada\n1 < 2 &lt;");
  assert.equal((await run("formatter:clean_text", { mode: "html", text: "<p>Hi</p><script>never closed" })).result, "Hi");
  assert.deepEqual(await run("formatter:default_value", { text: "{{trigger.name}}", fallback: "there" }), { result: "there", usedDefault: true });
  assert.equal((await run("formatter:find_in_text", { text: "to ada@example.com, sam@x.io." })).all, "ada@example.com, sam@x.io");
  assert.equal((await run("formatter:find_in_text", { kind: "url", text: "see (https://x.io/a?b=1) now" })).result, "https://x.io/a?b=1");
  assert.equal((await run("formatter:find_in_text", { kind: "number", text: "none" })).found, false);
});

test("math: percentages and number formats; text that isn't a number fails instead of becoming 0", async () => {
  assert.equal((await run("math:percentage", { value: "12345678901.23", percent: "0" })).increased, 12345678901.23); // large amounts keep their cents
  assert.deepEqual(await run("math:percentage", { value: "$1,200", percent: "18%" }), { result: 216, increased: 1416, decreased: 984 });
  assert.equal((await run("math:percentage", { value: "0.7", percent: "10" })).increased, 0.77);
  assert.equal((await run("math:format_number", { value: "1234567.891" })).result, "1,234,567.89");
  assert.equal((await run("math:format_number", { value: "100000", style: "INR", decimals: "0" })).result, "₹1,00,000");
  assert.equal((await run("math:format_number", { value: "12.5", style: "percent", decimals: "1" })).result, "12.5%");
  await assert.rejects(run("math:percentage", { value: "lots", percent: "5" }), /Number must be a number, but it was "lots"/);
});

test("dates: add, difference, time zone; timestamps in seconds; month ends", async () => {
  assert.equal((await run("dates:add_time", { dateString: "2026-01-31T10:00:00Z", amount: "1", unit: "months" })).date, "2026-02-28");
  assert.equal((await run("dates:add_time", { dateString: "1767312000", amount: "-2", unit: "days" })).date, "2025-12-31");
  assert.ok(Math.abs((await run("dates:add_time", { amount: "1", unit: "hours" })).timestamp - Date.now() - 3_600_000) < 5000, "empty date = now");
  assert.deepEqual(await run("dates:date_difference", { startDate: "2026-01-10", endDate: "2026-01-02" }), { result: -8, isPast: true });
  assert.deepEqual(await run("dates:convert_timezone", { dateString: "2026-01-02T20:00:00Z", timezone: "Asia/Kolkata" }).then(({ date, time, weekday }) => ({ date, time, weekday })), { date: "2026-01-03", time: "01:30", weekday: "Saturday" });
  await assert.rejects(run("dates:add_time", { dateString: "soon", amount: "1" }), /isn't a date Flowline can read/);
  await assert.rejects(run("dates:convert_timezone", { timezone: "Mars/Base" }), /isn't a time zone/);
});

test("data: lookup table and JSON values", async () => {
  const table = "Bug = #eng\nquery = a=b";
  assert.deepEqual(await run("data:lookup", { value: "{{trigger.kind}}", table }, { kind: "bug" }), { result: "#eng", found: true });
  assert.equal((await run("data:lookup", { value: "query", table })).result, "a=b");
  assert.deepEqual(await run("data:lookup", { value: "other", table, fallback: "#general" }), { result: "#general", found: false });
  const json = '{"items":[{"price":5}],"none":null}';
  assert.equal((await run("data:json_value", { json, path: "items[0].price" })).result, 5);
  assert.equal((await run("data:json_value", { json, path: "items" })).result, '[{"price":5}]');
  assert.equal((await run("data:json_value", { json, path: "none" })).found, false);
  await assert.rejects(run("data:json_value", { json: "{oops", path: "a" }), /isn't valid JSON/);
});

test("discord: posts without pings; only Discord webhook URLs; the secret URL stays out of errors", async () => {
  const realFetch = global.fetch;
  const calls = [];
  let answer = { status: 200, body: { id: "m1", channel_id: "c1" } };
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), body: JSON.parse(opts.body) });
    return { ok: answer.status < 400, status: answer.status, headers: { get: (h) => (h === "retry-after" ? answer.retryAfter : null) }, json: async () => answer.body };
  };
  try {
    const webhookUrl = "https://discord.com/api/webhooks/123/s3cret-token";
    assert.deepEqual(await run("discord:send_message", { webhookUrl, text: "Hi {{trigger.name}}" }, { name: "@everyone" }), { messageId: "m1", channelId: "c1", status: "SENT" });
    assert.equal(calls[0].url, `${webhookUrl}?wait=true`);
    assert.deepEqual(calls[0].body, { content: "Hi @everyone", allowed_mentions: { parse: [] } });

    for (const bad of ["http://discord.com/api/webhooks/1/a", "https://discord.com.evil.io/api/webhooks/1/a", "https://discord.com:8443/api/webhooks/1/a", "http://169.254.169.254/", "nope"]) {
      await assert.rejects(run("discord:send_message", { webhookUrl: bad, text: "x" }), /must be a Discord webhook/, bad);
    }
    await assert.rejects(run("discord:send_message", { webhookUrl, text: "x".repeat(2001) }), /at most 2000 characters/);
    assert.equal(calls.length, 1, "nothing else was sent");

    answer = { status: 429, body: { message: "rate limited" }, retryAfter: "2" };
    await assert.rejects(run("discord:send_message", { webhookUrl, text: "x" }), (err) => isRetryable(err) && err.retryAfterMs === 2000 && !err.message.includes("s3cret"));
    answer = { status: 404, body: {} };
    await assert.rejects(run("discord:send_message", { webhookUrl, text: "x" }), (err) => !isRetryable(err) && /no longer exists/.test(err.message));
  } finally {
    global.fetch = realFetch;
  }
});
