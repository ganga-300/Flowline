-- TEST ONLY. Run results for capacity tests, for runs created after :'since' (an ISO time).
--   psql "$DATABASE_URL" -v since='2026-11-19T10:00:00Z' -f measure.sql
\pset footer off

-- Status counts and end-to-end latency (event saved -> run finished).
SELECT status,
       count(*) AS runs,
       round(percentile_cont(0.50) WITHIN GROUP (ORDER BY extract(epoch FROM "completedAt" - "createdAt"))::numeric, 2) AS p50_s,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM "completedAt" - "createdAt"))::numeric, 2) AS p95_s,
       round(max(extract(epoch FROM "completedAt" - "createdAt"))::numeric, 2) AS max_s
FROM "ZapRun"
WHERE "createdAt" >= :'since'
GROUP BY status
ORDER BY status;

-- Throughput: finished runs per second while the worker was busy.
SELECT count(*) AS finished,
       round(extract(epoch FROM max("completedAt") - min("completedAt"))::numeric, 1) AS busy_s,
       round((count(*) / nullif(extract(epoch FROM max("completedAt") - min("completedAt")), 0))::numeric, 1) AS runs_per_s
FROM "ZapRun"
WHERE "createdAt" >= :'since' AND "completedAt" IS NOT NULL;

-- Storage: average bytes per run (the run row + its step executions), and total database size.
SELECT round(((pg_total_relation_size('"ZapRun"') + pg_total_relation_size('"StepExecution"'))::numeric
             / nullif((SELECT count(*) FROM "ZapRun"), 0)), 0) AS bytes_per_run,
       pg_size_pretty(pg_database_size(current_database())) AS database_size;
