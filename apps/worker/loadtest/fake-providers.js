/**
 * TEST ONLY - stands in for the GitHub, Slack and Gmail APIs during load and crash tests,
 * so no real account is touched. Load it with:  node -r ./loadtest/fake-providers.js src/index.js
 * It does nothing unless FAKE_PROVIDERS=1.
 *
 * Every request the worker sends is appended as one JSON line to FAKE_PROVIDER_LOG at the
 * moment the "provider receives" it - halfway through FAKE_PROVIDER_LATENCY_MS. A crash can
 * therefore land before the provider got the request, or after it (response lost), like in
 * production. crash-test.js counts these lines to find duplicates.
 * FAKE_FAIL_COMMENTS_FILE: while that file exists, "add comment" fails (used by retry-test.js).
 */
if (process.env.FAKE_PROVIDERS === "1") {
  const fs = require("fs");
  const logFile = process.env.FAKE_PROVIDER_LOG || "fake-provider.log";
  const latencyMs = Number(process.env.FAKE_PROVIDER_LATENCY_MS || 0);
  const realFetch = global.fetch;
  const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  let counter = 0;

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  // ── Polling reads (GitHub, Gmail, Slack triggers) ──
  // FAKE_POLL_LATENCY_MS: round trip of one read (default: FAKE_PROVIDER_LATENCY_MS); real
  // APIs typically answer in 100-300 ms. FAKE_SLACK_NEW_MESSAGE_RATE (0-1): chance that a
  // Slack check finds one new message (which starts a run), to load the whole pipeline.
  const pollLatencyMs = Number(process.env.FAKE_POLL_LATENCY_MS ?? latencyMs);
  const newMessageRate = Number(process.env.FAKE_SLACK_NEW_MESSAGE_RATE || 0);
  const SLACK_READS = /slack\.com\/api\/(conversations\.(history|list|info|join)|auth\.test|users\.info)/;
  const isPollingRead = (u, opts) => SLACK_READS.test(u) || (opts.method || "GET").toUpperCase() === "GET";
  const issue = (n) => ({
    id: 100000 + n, number: n, title: `Existing issue ${n}`, body: "", state: "open", labels: [],
    html_url: `https://github.com/fake/repo/issues/${n}`, user: { login: "octo" }, created_at: "2026-01-01T00:00:00Z",
  });
  const LATEST_ISSUE = 100; // every fake repo has issues 1-100 and nothing newer
  let tsCounter = 0;

  function pollingFake(u) {
    // GitHub
    if (/api\.github\.com\/repos\/[^/]+\/[^/]+\/issues\?/.test(u)) return json(200, [issue(LATEST_ISSUE)]);
    const single = u.match(/api\.github\.com\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/);
    if (single) return Number(single[1]) <= LATEST_ISSUE ? json(200, issue(Number(single[1]))) : json(404, { message: "Not Found" });
    if (/api\.github\.com\/repos\/[^/]+\/[^/]+\/commits\?/.test(u)) {
      return json(200, [{ sha: "a1b2c3d4", html_url: "https://github.com/fake/repo/commit/a1b2c3d4", author: { login: "octo" }, commit: { message: "init", author: { name: "octo", date: "2026-01-01T00:00:00Z" } } }]);
    }
    if (/api\.github\.com\/repos\/.+\/compare\//.test(u)) return json(200, { commits: [], total_commits: 0 });
    // Gmail
    if (u.includes("gmail.googleapis.com")) {
      if (/\/users\/me\/profile/.test(u)) return json(200, { emailAddress: "fake@gmail.test", historyId: "5000" });
      if (/\/users\/me\/history/.test(u)) return json(200, { historyId: "5000" }); // no new mail
      if (/\/users\/me\/messages\?/.test(u) || /\/users\/me\/messages$/.test(u)) return json(200, { resultSizeEstimate: 0 });
      return json(404, { error: { message: "Not Found" } });
    }
    // Slack
    if (u.includes("auth.test")) return json(200, { ok: true, user_id: "UFLOWLINE", bot_id: "BFLOWLINE", team_id: "T1", team: "Fake" });
    if (u.includes("conversations.history")) {
      const isCheck = u.includes("oldest="); // the baseline read has no `oldest`
      if (isCheck && newMessageRate > 0 && Math.random() < newMessageRate) {
        tsCounter += 1;
        const ts = `${Math.floor(Date.now() / 1000)}.${String(tsCounter % 1e6).padStart(6, "0")}`;
        return json(200, { ok: true, has_more: false, messages: [{ type: "message", user: "UANA", text: `load test message ${tsCounter}`, ts }] });
      }
      return json(200, { ok: true, has_more: false, messages: [] });
    }
    if (u.includes("conversations.list")) return json(200, { ok: true, channels: [] });
    if (u.includes("conversations.info")) return json(200, { ok: true, channel: { id: "C1", name: "general" } });
    if (u.includes("conversations.join")) return json(200, { ok: true });
    if (u.includes("users.info")) return json(200, { ok: true, user: { id: "UANA", name: "ana", real_name: "Ana" } });
    return json(404, { message: `fake-providers: no fake read for ${u}` });
  }

  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!/api\.github\.com|slack\.com\/api|googleapis\.com/.test(u)) return realFetch(url, opts);

    await sleep(latencyMs / 2); // request travelling to the provider
    let body = null;
    try { body = opts.body ? JSON.parse(opts.body) : null; } catch { body = opts.body; }
    // Polling reads (capacity tests): answered like a quiet account - nothing new - after the
    // read latency, and NOT logged (the log is for actions, and writing one line per poll
    // would itself become the bottleneck at thousands of polls per second).
    if (isPollingRead(u, opts)) {
      await sleep(pollLatencyMs - latencyMs / 2);
      return pollingFake(u);
    }
    // retry-test.js: while FAKE_FAIL_COMMENTS_FILE exists, comments fail like a missing issue
    // (404 - not retryable), so the run fails at step 2. Not logged: nothing was created.
    if (/\/comments$/.test(u) && process.env.FAKE_FAIL_COMMENTS_FILE && fs.existsSync(process.env.FAKE_FAIL_COMMENTS_FILE)) {
      return json(404, { message: "Not Found" });
    }
    fs.appendFileSync(logFile, JSON.stringify({ t: Date.now(), pid: process.pid, method: opts.method || "GET", url: u, body }) + "\n");
    await sleep(latencyMs / 2); // response travelling back

    counter += 1;
    if (/api\.github\.com\/repos\/.+\/issues$/.test(u)) {
      return json(201, { number: counter, html_url: `https://github.com/fake/repo/issues/${counter}`, title: body?.title });
    }
    if (/api\.github\.com\/repos\/.+\/issues\/\d+\/comments$/.test(u)) {
      return json(201, { id: counter, html_url: `https://github.com/fake/repo/issues/1#issuecomment-${counter}` });
    }
    if (u.includes("slack.com/api/chat.postMessage")) return json(200, { ok: true, ts: `${Date.now() / 1000}`, channel: body?.channel });
    if (u.includes("gmail.googleapis.com") && u.endsWith("/messages/send")) return json(200, { id: `m${counter}`, threadId: `t${counter}` });
    return json(404, { message: `fake-providers: no fake for ${u}` });
  };
  console.log(`[fake-providers] active: provider requests logged to ${logFile} (latency ${latencyMs}ms)`);
}
