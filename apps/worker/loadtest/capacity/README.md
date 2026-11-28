# Capacity tests

Measure how many users one Flowline deployment can serve, using simulated users against fake
GitHub, Gmail and Slack APIs (no real account is touched). Results and analysis are in
[`docs/28-capacity-baseline.md`](../../../../docs/28-capacity-baseline.md).

**Never point these at a real database.** Use throwaway containers:

```bash
docker run -d --name flowline-capacity-pg -e POSTGRES_USER=review -e POSTGRES_PASSWORD=review -e POSTGRES_DB=flowline_capacity -p 55433:5432 postgres:16-alpine
docker run -d --name flowline-capacity-redis -p 56380:6379 redis:7-alpine
cd apps/server && DATABASE_URL=postgresql://review:review@localhost:55433/flowline_capacity npx prisma migrate deploy
```

## 1. Seed simulated users

Each user gets 3 connected accounts, `webhook_flows` webhook Flows (Webhook → Formatter → Slack)
and `polling_flows` polling Flows (Slack / Gmail / GitHub in turn → Slack). Checkpoints are set
so every poll is a normal "anything new?" check.

```bash
psql postgresql://review:review@localhost:55433/flowline_capacity -v users=1000 -v webhook_flows=1 -v polling_flows=2 -v offset=0 -f seed.sql
```

Add more users later with `-v offset=1000 -v users=9000` (ids don't clash). `cleanup.sql` removes them all.

## 2. Run the API + worker with fake providers

From `apps/server`, with the throwaway `DATABASE_URL` / `REDIS_URL` and a `JWT_SECRET`:

```bash
FAKE_PROVIDERS=1 FAKE_PROVIDER_LATENCY_MS=100 FAKE_POLL_LATENCY_MS=150 POLL_CYCLE_MS=60000 \
  node -r ../worker/loadtest/fake-providers.js src/start-all.js
```

| Variable | Meaning |
|---|---|
| `FAKE_PROVIDER_LATENCY_MS` | round trip of an action (send message, create issue...) |
| `FAKE_POLL_LATENCY_MS` | round trip of a polling read; real APIs answer in roughly 100-300 ms |
| `FAKE_SLACK_NEW_MESSAGE_RATE` | 0-1: chance a Slack check finds a new message (starts a run) |
| `POLL_CYCLE_MS` | pause between polling cycles (production: 5 minutes) |

The poller logs `progress N/M triggers in Xs (Y/s)` every 1,000 triggers and
`Cycle complete: M trigger(s) in Xs (Y triggers/s)` at the end.

## 3. Send webhook events

```bash
k6 run -e RATE=20 -e DURATION=60s -e USERS=1000 webhooks.js
```

## 4. Measure

```bash
psql "$DATABASE_URL" -v since='2026-11-19T10:00:00Z' -f measure.sql
```

Run counts by status, latency from event to finished run (p50/p95/max), finished runs per
second, bytes stored per run, and the database size.
