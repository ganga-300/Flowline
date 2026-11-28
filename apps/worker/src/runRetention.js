/**
 * Run history retention: finished runs older than RUN_RETENTION_DAYS (default 30) are deleted,
 * with their step executions (ON DELETE CASCADE), and so are alerts that old. Without this,
 * history grows forever: ~1-2.5 KB per run plus the trigger payload (full emails, messages),
 * which at scale is gigabytes a day (docs/28-capacity-baseline.md).
 *
 * Deleted in batches of BATCH_SIZE so no single statement locks the tables for long, at most
 * MAX_BATCHES per sweep (the next sweep carries on). Runs still QUEUED or RUNNING (or waiting
 * on a Delay) are never touched. One sweep at a time across processes (Redis lock).
 */
const DEFAULT_RETENTION_DAYS = 30;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly
const BATCH_SIZE = 1000;
const MAX_BATCHES = 50;
const FINISHED = ["SUCCESS", "FAILED", "FILTERED", "CANCELLED"];
const LOCK_KEY = "flowline:run-retention-lock";

/** RUN_RETENTION_DAYS: days to keep finished runs; 0 keeps them forever. */
function retentionDays(env = process.env) {
  if (env.RUN_RETENTION_DAYS === undefined || env.RUN_RETENTION_DAYS === "") return DEFAULT_RETENTION_DAYS;
  const n = Number(env.RUN_RETENTION_DAYS);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_RETENTION_DAYS;
}

/** One sweep. -> { runs, alerts } deleted (or { skipped }). */
async function pruneOldRuns(prisma, { days = retentionDays(), now = Date.now(), batchSize = BATCH_SIZE, maxBatches = MAX_BATCHES } = {}) {
  if (!days) return { skipped: "retention disabled" };
  const cutoff = new Date(now - days * 24 * 60 * 60 * 1000);
  let runs = 0;
  for (let i = 0; i < maxBatches; i++) {
    const batch = await prisma.zapRun.findMany({
      where: { createdAt: { lt: cutoff }, status: { in: FINISHED } },
      select: { id: true },
      take: batchSize,
    });
    if (batch.length === 0) break;
    const { count } = await prisma.zapRun.deleteMany({ where: { id: { in: batch.map((r) => r.id) } } });
    runs += count;
    if (batch.length < batchSize) break;
  }
  const { count: alerts } = await prisma.alert.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return { runs, alerts };
}

/** A Redis lock so two worker processes don't sweep at the same moment. -> release() or null */
function createRetentionLock(redis, ttlMs = 10 * 60 * 1000) {
  return async () => {
    const token = `${process.pid}-${Date.now()}`;
    if ((await redis.set(LOCK_KEY, token, "PX", ttlMs, "NX")) !== "OK") return null;
    return async () => {
      if ((await redis.get(LOCK_KEY)) === token) await redis.del(LOCK_KEY);
    };
  };
}

/** Sweeps now and every intervalMs. Errors are logged, never thrown. -> stop() */
function startRetentionScheduler({ prisma, redis, intervalMs = SWEEP_INTERVAL_MS, log = console } = {}) {
  const acquire = redis ? createRetentionLock(redis) : async () => async () => {};
  let running = null;
  const sweep = () => {
    if (running) return running;
    running = (async () => {
      const release = await acquire();
      if (!release) return; // another process is sweeping
      try {
        const result = await pruneOldRuns(prisma);
        if (result.runs || result.alerts) log.log(`[retention] deleted ${result.runs} run(s) and ${result.alerts} alert(s) older than ${retentionDays()} days`);
      } finally {
        await release();
      }
    })()
      .catch((err) => log.error("[retention] sweep failed:", err.message))
      .finally(() => { running = null; });
    return running;
  };
  sweep();
  const timer = setInterval(sweep, intervalMs);
  if (timer.unref) timer.unref();
  return {
    sweep,
    async stop() {
      clearInterval(timer);
      if (running) await running;
    },
  };
}

module.exports = { pruneOldRuns, retentionDays, startRetentionScheduler, createRetentionLock, FINISHED, DEFAULT_RETENTION_DAYS };
