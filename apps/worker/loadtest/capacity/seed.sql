-- TEST ONLY. Seeds simulated users for capacity tests (never run against a real database).
--
--   psql "$DATABASE_URL" -v users=1000 -v webhook_flows=1 -v polling_flows=2 -v offset=0 -f seed.sql
--
-- Each simulated user gets:
--   * one Slack, one Gmail and one GitHub connection (fake tokens; loadtest/fake-providers.js answers)
--   * `webhook_flows` webhook Flows: Webhook -> Formatter (Title Case {{trigger.name}}) -> Slack message
--     webhook tokens are lt_wh_<user>_<k>, so k6 can address any of them
--   * `polling_flows` polling Flows, rotating Slack new message / Gmail new email / GitHub new issue,
--     each -> Slack message. Their checkpoints are set to the fakes' current state, so every
--     check is a normal "anything new?" check, not a first-time baseline.
-- `offset` lets several batches be added without id clashes. Ids start with lt_ (see cleanup.sql).

\set ON_ERROR_STOP on
BEGIN;

INSERT INTO "User" (id, email, password, "createdAt", "emailAlerts", "tokenVersion")
SELECT 'lt_u_' || u, 'lt' || u || '@load.test', 'not-a-login', now(), false, 0
FROM generate_series(:offset + 1, :offset + :users) AS u;

INSERT INTO "Connection" (id, provider, "accessToken", status, "createdAt", "userId")
SELECT 'lt_c_' || u || '_' || app, app || ':Load test ' || u, 'fake-token', 'OK', now(), 'lt_u_' || u
FROM generate_series(:offset + 1, :offset + :users) AS u, unnest(ARRAY['slack', 'gmail', 'github']) AS app;

-- ── Webhook Flows ──
INSERT INTO "Zap" (id, "zapName", status, "createdAt", "updatedAt", "userId")
SELECT 'lt_zw_' || u || '_' || k, 'Load test webhook ' || u || '/' || k, 'ENABLED', now(), now(), 'lt_u_' || u
FROM generate_series(:offset + 1, :offset + :users) AS u, generate_series(0, :webhook_flows - 1) AS k;

INSERT INTO "Trigger" (id, "zapId", type, config, "webhookToken", "createdAt")
SELECT 'lt_tw_' || u || '_' || k, 'lt_zw_' || u || '_' || k, 'WEBHOOK',
       '{"provider":"webhook","event":"catch_hook"}'::jsonb, 'lt_wh_' || u || '_' || k, now()
FROM generate_series(:offset + 1, :offset + :users) AS u, generate_series(0, :webhook_flows - 1) AS k;

INSERT INTO "Step" (id, "zapId", "connectionId", type, name, config, "order")
SELECT 'lt_sw1_' || u || '_' || k, 'lt_zw_' || u || '_' || k, NULL, 'ACTION', 'Capitalize Text',
       '{"provider":"formatter","action":"capitalize_text","ref":"step-1","config":{"text":"{{trigger.name}}","mode":"title"}}'::jsonb, 0
FROM generate_series(:offset + 1, :offset + :users) AS u, generate_series(0, :webhook_flows - 1) AS k;

INSERT INTO "Step" (id, "zapId", "connectionId", type, name, config, "order")
SELECT 'lt_sw2_' || u || '_' || k, 'lt_zw_' || u || '_' || k, 'lt_c_' || u || '_slack', 'ACTION', 'Send Channel Message',
       jsonb_build_object('provider', 'slack', 'action', 'send_message', 'ref', 'step-2', 'connectionId', 'lt_c_' || u || '_slack',
         'config', jsonb_build_object('channel', 'C1', 'text', 'New signup: {{steps.step-1.output.result}}')), 1
FROM generate_series(:offset + 1, :offset + :users) AS u, generate_series(0, :webhook_flows - 1) AS k;

-- ── Polling Flows (Slack / Gmail / GitHub in turn) ──
CREATE TEMP TABLE lt_polling AS
SELECT u, k, (ARRAY['slack', 'gmail', 'github'])[1 + ((u + k) % 3)] AS app
FROM generate_series(:offset + 1, :offset + :users) AS u, generate_series(0, :polling_flows - 1) AS k;

INSERT INTO "Zap" (id, "zapName", status, "createdAt", "updatedAt", "userId")
SELECT 'lt_zp_' || u || '_' || k, 'Load test ' || app || ' ' || u || '/' || k, 'ENABLED', now(), now(), 'lt_u_' || u
FROM lt_polling;

INSERT INTO "Trigger" (id, "zapId", "connectionId", type, config, "pollIntervalSec", "lastPollHash", "createdAt")
SELECT 'lt_tp_' || u || '_' || k, 'lt_zp_' || u || '_' || k, 'lt_c_' || u || '_' || app, 'POLLING',
       CASE app
         WHEN 'slack'  THEN jsonb_build_object('provider', 'slack', 'event', 'new_message', 'channel', 'C1', 'connectionId', 'lt_c_' || u || '_slack')
         WHEN 'gmail'  THEN jsonb_build_object('provider', 'gmail', 'event', 'new_email', 'query', '', 'connectionId', 'lt_c_' || u || '_gmail')
         ELSE               jsonb_build_object('provider', 'github', 'event', 'new_issue', 'repo', 'fake/repo' || u, 'connectionId', 'lt_c_' || u || '_github')
       END,
       300,
       CASE app
         WHEN 'slack'  THEN '1700000000.000100'
         WHEN 'gmail'  THEN '5000:' || extract(epoch FROM now())::bigint
         ELSE               'n:100'
       END,
       now()
FROM lt_polling;

INSERT INTO "Step" (id, "zapId", "connectionId", type, name, config, "order")
SELECT 'lt_sp_' || u || '_' || k, 'lt_zp_' || u || '_' || k, 'lt_c_' || u || '_slack', 'ACTION', 'Send Channel Message',
       jsonb_build_object('provider', 'slack', 'action', 'send_message', 'ref', 'step-1', 'connectionId', 'lt_c_' || u || '_slack',
         'config', jsonb_build_object('channel', 'C2', 'text', 'Something new from ' || app)), 0
FROM lt_polling;

COMMIT;

SELECT (SELECT count(*) FROM "User" WHERE id LIKE 'lt_%') AS users,
       (SELECT count(*) FROM "Trigger" WHERE id LIKE 'lt_tw_%') AS webhook_flows,
       (SELECT count(*) FROM "Trigger" WHERE id LIKE 'lt_tp_%') AS polling_flows;
