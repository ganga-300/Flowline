// Every API path the web app calls must exist on the server. The Zap -> Flow rename once
// changed PUT /zaps/:id to /flows/:id in the builder, and no published Flow could be saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : /\.jsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);

const serverSrc = path.join(here, "../../server/src");
const index = readFileSync(path.join(serverSrc, "index.js"), "utf8");
const mounts = [...index.matchAll(/app\.use\("(\/[^"]+)", (\w+)\)/g)].map(([, mount]) => mount.split("/")[1]);

test("every path the web app calls starts with a mounted API route", () => {
  assert.ok(mounts.includes("zaps") && mounts.includes("drafts"), "found the server's routes");
  const calls = [];
  for (const file of walk(path.join(here, "../src"))) {
    const text = readFileSync(file, "utf8");
    // Any string that starts with "/" inside authFetch(...), api(...), post(...) or after API_BASE_URL.
    for (const [, args] of text.matchAll(/\b(?:authFetch|trackedFetch|api|post)\(([^;]{0,200})/g)) {
      const first = args.split(/,\s*\{/)[0];
      for (const [, segment] of first.matchAll(/(?:["`]|API_BASE_URL\})\/([a-z][\w-]*)/g)) calls.push({ segment, file: path.basename(file) });
    }
  }
  assert.ok(calls.length > 20, `found the calls (${calls.length})`);
  assert.deepEqual(calls.filter((c) => !mounts.includes(c.segment)), []);
});
