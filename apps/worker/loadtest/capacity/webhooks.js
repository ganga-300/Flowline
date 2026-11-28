// TEST ONLY. k6: webhook events spread over the simulated users from seed.sql, at a fixed rate.
//   k6 run -e RATE=20 -e DURATION=60s -e USERS=1000 loadtest/capacity/webhooks.js
// Each request goes to a random user's webhook Flow (lt_wh_<user>_0) with a unique body and
// Idempotency-Key, so every request is a new event (none are deduplicated).
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";

const RATE = Number(__ENV.RATE || 10);
const USERS = Number(__ENV.USERS || 1000);
const API = __ENV.API_URL || "http://localhost:4000";

export const options = {
  discardResponseBodies: true,
  scenarios: {
    events: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1s",
      duration: __ENV.DURATION || "60s",
      preAllocatedVUs: Math.max(20, RATE * 2),
      maxVUs: Math.max(100, RATE * 10),
    },
  },
  thresholds: { http_req_failed: ["rate<0.01"] },
};

export default function () {
  const user = 1 + Math.floor(Math.random() * USERS);
  const id = `${exec.scenario.iterationInTest}-${Date.now()}`;
  const res = http.post(`${API}/webhooks/lt_wh_${user}_0`, JSON.stringify({ name: "ada lovelace", email: `ada${id}@example.test`, id }), {
    headers: { "Content-Type": "application/json", "Idempotency-Key": id },
  });
  check(res, { accepted: (r) => r.status === 202 });
}
