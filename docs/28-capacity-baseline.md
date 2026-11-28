# 28 - Capacity baseline: how many users can one Flowline deployment serve?

**Short answer: about 500 active users today, limited by polling.** Webhook intake and the
database are far from their limits; the bottlenecks are three specific design choices, each
with a known fix (see [What it takes to reach 1 million users](#what-it-takes-to-reach-1-million-users)).
Flowline's launch target is 100 users, so it has roughly 5x headroom as it stands.

These are measurements of the current code (`main` after PR #4), not projections, except
where a section says "projection".

## Setup

| | |
|---|---|
| Machine | Apple M3, 8 cores, 8 GB RAM (one laptop runs everything) |
| Process | API + worker in one Node process (`start-all.js`, as on the Render deployment) |
| Database | Postgres 16 and Redis 7 in Docker, throwaway |
| Apps | Fake GitHub, Gmail and Slack ([`fake-providers.js`](../apps/worker/loadtest/fake-providers.js)): **150 ms per read, 100 ms per action**, typical of the real APIs |
| Users | Simulated with [`seed.sql`](../apps/worker/loadtest/capacity/seed.sql): each has 3 connected accounts, 1 webhook Flow and 2 polling Flows (Slack / Gmail / GitHub in turn). Every poll is a normal "anything new?" check, the steady state of a real account |
| Load | k6 ([`webhooks.js`](../apps/worker/loadtest/capacity/webhooks.js)) sending events to random users' webhooks |

How to rerun it: [`apps/worker/loadtest/capacity/README.md`](../apps/worker/loadtest/capacity/README.md).

## Results

### 1. Polling: 3.3 triggers per second, whatever the number of users

The poller checks every enabled polling trigger in a single loop, one after another
(`runPollingCycle` in `pollingCron.js`), then waits `POLL_CYCLE_MS` (5 minutes) and starts again.

| Simulated users | Polling triggers | Load triggers from DB | Process memory | Check rate | Full cycle (target: 5 min) |
|---:|---:|---:|---:|---:|---:|
| 1,000 | 2,000 | 195 ms | | 3.3 / s | **611 s (10.2 min), measured** |
| 10,000 | 20,000 | 397 ms | 184 MB | 3.3 / s | ~1.7 h (rate measured over the first 1,000) |
| 100,000 | 200,000 | 3,143 ms | 391 MB | 3.3 / s | ~17 h |

A check costs one read for Slack and Gmail and about four for GitHub (issue list plus
look-ahead for new numbers), so ~300 ms on average. Checked one at a time, that's 3.3 per
second, so **a 5-minute cycle covers ~1,000 triggers ≈ 500 users with 2 polling Flows each**.
Beyond that, every check happens later than every 5 minutes, in proportion to the load.

Memory: the cycle loads every trigger, with its Flow and account, into memory at once. At
100,000 users that's 391 MB; Render's free instance has 512 MB for the whole process.

### 2. Worker: one job at a time

| Flow (each run) | Offered | Finished | Event → done p50 / p95 | Verdict |
|---|---:|---:|---:|---|
| Formatter only (no app call) | 50 / s | 50.2 / s | 0.01 s / 0.02 s | keeps up |
| Formatter only | 200 / s | 201 / s | 0.00 s / 0.51 s | keeps up, latency rising |
| Formatter only | 500 / s | **300 / s** | 8.8 s / 19.3 s | saturated: queue grows |
| GitHub "create issue" (one 100 ms call) | 20 / s | **7.7 / s** | 23.6 s / 45.5 s | saturated |
| Formatter → Slack message | 5 / s | **0.9 / s** | 67 s / 131 s | saturated |

- The worker has no `concurrency` setting, so BullMQ runs one job at a time. A run that waits
  100 ms on an app API caps the whole worker at ~8 runs per second (~665,000 a day), for
  every user together.
- **Slack messages are capped at 1 per second for the whole process**: the `TokenBucket` in
  `integrations/slack/sendMessage.js` is shared by every user and workspace. Five
  events per second already produced a 2-minute delay. Slack's real limit is per workspace,
  so this throttles users who aren't anywhere near it.
- Storage: ~1-2.5 KB per run (run row + step executions), plus the trigger payload (~100 bytes
  here; emails and messages are bigger). Nothing deletes old runs.

### 3. Webhook intake and the database: not the bottleneck

| Database size | Rate | Requests | p95 | Errors |
|---|---:|---:|---:|---:|
| 1,000 users | 500 / s | 15,000 | 7.0 ms | 0 |
| 100,000 users (379 MB of data) | 500 / s | 10,000 | 8.5 ms | 0 |

The webhook lookup is by a unique token, so the database's size doesn't matter. (Doc 25 measured
~1,000 req/s sustained on a 4-vCPU VM.) Accepting an event is fast; the worker is what falls
behind.

One query does scale with size: listing a user's Flows (the dashboard) has no index on the
Flow's owner, so Postgres reads the whole table. With 300,000 Flows it took **58 ms**; with an
index on `Zap.userId` it took **2.5 ms**.

## How many users, today

Assume an active user has 3 Flows (1 webhook, 2 polling) and 40 runs a day, each sending one
Slack message, with the busiest hour at 3x the average:

| Limit | Capacity | Users it supports |
|---|---|---:|
| Polling (checks every 5 min) | ~1,000 triggers per cycle | **~500** |
| Slack messages, shared 1/s | 86,400 messages a day | ~720 at peak |
| Worker, one job at a time | ~7.7 runs/s with one app call | ~5,500 at peak |
| Webhook intake | 500+ req/s at p95 < 10 ms | not a limit |
| Memory (512 MB instance) | trigger list + baseline | ~100,000 |

So: **~500 users**, then Slack messages queue up, then the worker. All three are design
choices in the code, not hardware limits: the machine was mostly idle (the process used
<1% CPU while polling), waiting on one network call at a time.

## What it takes to reach 1 million users (projection)

1 million registered users, of whom (say) 1 in 10 are active with the profile above:
200,000 polling triggers and ~4 million runs a day (~46/s on average, ~140/s at peak).

1. **Poll in parallel, across processes.** Check many triggers at once (e.g. 100 concurrent
   checks per process ≈ 330 checks/s instead of 3.3) and split triggers between worker
   processes with a lock per trigger, so none is checked twice. 200,000 triggers every
   5 minutes = 667 checks/s ≈ 2-3 processes. Load triggers in pages, not all at once.
2. **Run jobs concurrently.** A BullMQ `concurrency` of ~50 per process turns 8 runs/s into
   ~300 runs/s per process (runs mostly wait on the network). 140 runs/s at peak = 1 process,
   2 for headroom. The crash-safety design (at-most-once per step) already works per run.
3. **Rate-limit per account, not globally.** One Slack bucket per workspace (and per Gmail /
   GitHub token), shared through Redis between processes.
4. **Database.** Index `Zap.userId` (58 ms → 2.5 ms). Delete runs older than e.g. 30 days
   (4 million runs a day × ~2 KB ≈ 8 GB a day without it). Expect ~1,000 writes a second at
   peak: a small dedicated Postgres (not a free tier) with connection pooling.
5. **Separate API and worker** processes, so a busy worker never slows the API, and scale them
   independently.

With all 1 million users active, multiply the polling and worker processes by ten; webhook
intake and the database design stay the same.

## What these numbers are not

- One laptop, fake apps with a fixed delay. Real APIs vary (and rate-limit); real payloads
  are larger. The rates above are about the code's structure, which doesn't change with the
  machine: one-at-a-time network waits dominate.
- Polling cycles at 10,000 and 100,000 users were not run to the end (1.7 and 17 hours); the
  rate was measured, and the full cycle at 1,000 users confirmed it's constant.
- Real Gmail, Slack and GitHub were never called: their rate limits and terms don't allow
  load tests.
