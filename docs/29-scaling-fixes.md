# 29 - Fixing the three capacity bottlenecks

[Doc 28](28-capacity-baseline.md) measured one Flowline deployment at **~500 active users**,
limited by three design choices: polling one trigger at a time, a worker running one job at a
time, and one Slack rate limit shared by every user. This change fixes all three, plus two
smaller items doc 28 found (a missing index, run history kept forever), and re-runs the same
tests on the same machine.

## Before and after

Same setup as doc 28: Apple M3 laptop, API + worker in one process, Postgres 16 and Redis 7 in
Docker, fake GitHub / Gmail / Slack answering in **150 ms per read and 100 ms per action**,
simulated users from [`seed.sql`](../apps/worker/loadtest/capacity/seed.sql).

| Test | Before (doc 28) | After |
|---|---|---|
| Poll 2,000 triggers (1,000 users) | 611 s · 3.3 checks/s | **26 s · 76 checks/s** (23x) |
| Poll 20,000 triggers (10,000 users), one process | ~1.7 h (rate measured) | **260 s · 77 checks/s**, inside the 5-minute cycle |
| Poll 20,000 triggers, two worker processes | – | **145 s**: one checked 9,413, the other 10,587, none twice |
| Flow ending in a Slack message, 5 → 50 events/s | 0.9 runs/s · p95 131 s | **50.7 runs/s · p95 0.12 s** |
| Flow with one 100 ms GitHub call, 20 → 150 events/s | 7.7 runs/s · p95 45 s | **151 runs/s · p95 0.25 s** |
| Same, pushed to 250 events/s | – | saturates at **~170 runs/s** per process (default concurrency 20) |

## What changed

### 1. Polling: concurrent, paged, and shared between processes ([`pollingCron.js`](../apps/worker/src/pollingCron.js))

- **Concurrent checks.** A check is mostly waiting on an app's API, so the cycle now runs
  `POLL_CONCURRENCY` checks at once (default 25) instead of one. Each trigger is still checked
  by itself, in the same way, so checkpoints and "no lost events" work exactly as before.
- **Paged loading.** Triggers are loaded 500 at a time (cursor pagination) instead of all at
  once. Doc 28 measured 391 MB just to hold 200,000 triggers; now memory doesn't grow with the
  number of users.
- **Shared between worker processes.** Before checking a trigger, a process claims it in Redis
  (`SET flowline:poll-claim:<id> NX PX <0.8 × cycle>`). Other processes skip it until the
  claim expires, so N worker processes split the triggers instead of all checking all of them.
  A process that dies mid-check frees its triggers when the claims expire. If Redis can't be
  reached the trigger is checked anyway: a duplicate check is harmless (runs are deduplicated
  by idempotency key), a skipped one would delay events.

### 2. Worker: many jobs at once ([`index.js`](../apps/worker/src/index.js))

BullMQ now runs `WORKER_CONCURRENCY` jobs at once (default 20). Runs are independent; each run's
steps still execute in order, and the crash-safety rules (completed steps skipped, a step
interrupted mid-request failed as "outcome unknown" instead of resent) apply per run as before.

### 3. Rate limits per account, not global ([`keyedRateLimiter.js`](../apps/worker/src/keyedRateLimiter.js))

- Slack messages: one bucket **per workspace + channel** (DMs: per recipient), ~1 message per
  second with a burst of 3, Slack's own guidance. Before, one bucket throttled every user
  together.
- Custom HTTP steps: one bucket per destination host (10/s, burst 20). They used to share
  Slack's single bucket.
- Buckets are per worker process. Across processes, the app's own answer covers it: when Slack
  or GitHub replies "rate limited" with a `Retry-After` header, the retry now waits that long
  (at most a minute) instead of 0.5 s / 1 s, which used to give up before the limit reset.

### 4. Database

- **Indexes** on `Zap.userId` (listing a user's Flows: 58 ms → 2.5 ms with 300,000 Flows, doc
  28), `Trigger.connectionId` and `Step.connectionId` (Flows that use an account).
- **Retention** ([`runRetention.js`](../apps/worker/src/runRetention.js)): finished runs older
  than `RUN_RETENTION_DAYS` (default 30; 0 keeps everything) are deleted hourly with their step
  executions, in batches of 1,000 so no statement holds locks for long, and so are alerts that
  old. Runs still queued, running or waiting on a Delay are never touched. One process sweeps
  at a time (Redis lock).

## Capacity now

With the doc 28 user profile (3 Flows each: 1 webhook, 2 polling; 40 runs a day; busiest hour
3x average), per process:

| Limit | Before | After | Users it supports now |
|---|---|---|---:|
| Polling within 5 minutes | ~1,000 triggers | ~23,000 triggers | **~11,500** |
| Slack messages | 1/s for everyone | ~1/s per channel | not a limit |
| Worker (one 100 ms app call per run) | 7.7 runs/s | ~170 runs/s | ~120,000 at peak |

So **one process now serves roughly 10,000 active users (about 20x), limited by polling**, and
both limits scale out: raise `POLL_CONCURRENCY` / `WORKER_CONCURRENCY`, or run more worker
processes (`apps/worker`, `npm start`) next to the API (`apps/server`, `npm start`) instead of
the single `start-all` process. 1 million registered users with 100,000 active is ~10 worker
processes on this measure; the remaining work for that scale is in doc 28 (a dedicated
Postgres with connection pooling, separate API and worker deployments).

## Caveats

- Same as doc 28: one laptop and fake apps with fixed delays. Real APIs vary and rate-limit.
- Higher concurrency means more simultaneous requests to each app from one deployment.
  Per-user tokens keep GitHub (5,000/h per token) and Gmail (per-user quota) comfortable;
  Slack's history reads for apps outside the Slack Marketplace are limited per workspace, and
  a check that hits that limit simply runs again next cycle.
- The Redis claim makes "checked once per cycle" the normal case, not a guarantee (a claim can
  expire during a very slow check); a rare double check only repeats a read, never a run.
