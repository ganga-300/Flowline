import { test } from "node:test";
import assert from "node:assert/strict";
import { invalidRecipients, isValidRecipient, parseRecipients } from "../src/lib/recipients.js";
import { jsonBodyProblem, methodHasBody } from "../src/lib/httpRequest.js";
import { toZapPayload } from "../src/lib/zapForm.js";
import { missingSetup } from "../src/features/zap-builder/setupProgress.js";
import { sendEmailAction } from "../src/integrations/gmail/actions/sendEmail.js";

test("recipients: commas, semicolons, spaces and new lines all separate; repeats are dropped", () => {
  assert.deepEqual(parseRecipients("a@x.co, b@x.co;c@x.co\nd@x.co e@x.co, A@x.co"), ["a@x.co", "b@x.co", "c@x.co", "d@x.co", "e@x.co"]);
  assert.deepEqual(parseRecipients(["a@x.co", "", "b@x.co"]), ["a@x.co", "b@x.co"], "lists saved by the old CC field");
  assert.deepEqual(parseRecipients(undefined), []);
});

test("recipients: {{data}} and names stay whole", () => {
  assert.deepEqual(parseRecipients("{{trigger.email.from}}, Ada Lovelace <ada@x.co>"), ["{{trigger.email.from}}", "Ada Lovelace <ada@x.co>"]);
});

test("recipients: mistyped addresses are caught, {{data}} is trusted", () => {
  assert.deepEqual(invalidRecipients("ok@x.co, nope, bad@x, {{trigger.to}}, Ada <ada@x.co>, Bo <bo>"), ["nope", "bad@x", "Bo <bo>"]);
  assert.ok(isValidRecipient("{{trigger.user}}@x.co"));
});

test("a Send Email step with a mistyped address isn't ready", () => {
  const draft = (to) => ({ type: "ACTION", config: { provider: "gmail", action: "send_email", connectionId: "c", config: { to, subject: "s", body: "b" } } });
  const getAction = () => sendEmailAction;
  assert.equal(missingSetup({ draft: draft("a@x.co, b@x.co"), getAction }), null);
  assert.match(missingSetup({ draft: draft("a@x.co, oops"), getAction }).message, /oops/);
});

test("HTTP request: GET has no body, and none is saved for it", () => {
  assert.deepEqual(["GET", "get", "POST", "PUT", "PATCH", "DELETE", undefined].map(methodHasBody), [false, false, true, true, true, true, true]);
  const save = (method) => toZapPayload({ zapName: "x", trigger: { type: "WEBHOOK", config: {} }, steps: [{ id: "s", type: "ACTION", config: { url: "https://x.co", method, body: '{"a":1}' } }] }).steps[0].config;
  assert.equal("body" in save("GET"), false);
  assert.deepEqual(save("PUT").body, { a: 1 });
});

test("HTTP request: broken JSON is pointed out; placeholders and plain text are fine", () => {
  for (const ok of ["", undefined, '{"a": 1}', '{"n": {{trigger.n}}}', '{"t": "{{trigger.t}}"}', "{{trigger.body}}", "just text"]) assert.equal(jsonBodyProblem(ok), null, ok);
  assert.match(jsonBodyProblem('{"a": 1'), /valid JSON/);
});
