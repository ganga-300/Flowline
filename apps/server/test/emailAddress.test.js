const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isEmailFormat, domainTakesMail } = require("../src/lib/emailAddress");

const fail = (code) => async () => { throw Object.assign(new Error(code), { code }); };

test("format", () => {
  for (const ok of ["a@b.co", "first.last+tag@mail.example.co.in"]) assert.equal(isEmailFormat(ok), true, ok);
  for (const bad of ["", "a", "a@b", "a b@c.co", "a@b..co", ".a@b.co", "a..b@c.co", "a@-b.co", `${"x".repeat(65)}@b.co`, "a@b.c"]) assert.equal(isEmailFormat(bad), false, bad);
});

test("a domain takes mail with MX records, or without them if it has an address", async () => {
  assert.equal(await domainTakesMail("mx.t", { resolveMx: async () => [{ exchange: "m" }] }), true);
  assert.equal(await domainTakesMail("a-only.t", { resolveMx: fail("ENODATA"), resolve4: async () => ["1.2.3.4"] }), true);
  assert.equal(await domainTakesMail("nothing.t", { resolveMx: fail("ENODATA"), resolve4: fail("ENODATA") }), false);
  assert.equal(await domainTakesMail("nullmx.t", { resolveMx: async () => [{ exchange: "" }] }), false);
  assert.equal(await domainTakesMail("missing.t", { resolveMx: fail("ENOTFOUND") }), false);
});

test("a DNS problem on our side blocks nobody", async () => {
  assert.equal(await domainTakesMail("slow.t", { resolveMx: fail("ETIMEOUT") }), true);
  assert.equal(await domainTakesMail("servfail.t", { resolveMx: fail("ESERVFAIL") }), true);
});
