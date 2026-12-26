const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const prisma = require("../prismaClient");
const requireAuth = require("../middleware/auth");
const { zapExecutionQueue } = require("../Queue");
const { queueRun } = require("../../../worker/src/runQueue");
const { validateTrigger } = require("../lib/triggerValidation");
const { nestedDelayError, stepConfigError } = require("../lib/stepValidation");
const { planStepTree, saveStepTree } = require("../lib/stepTree");
const { CONNECTION_SELECT, zapListItem } = require("../lib/zapHealth");

// Every account referenced by the trigger or a step must belong to this user;
// otherwise a Flow could act through someone else's Gmail/Slack/GitHub.
async function ownsAllConnections(userId, trigger, steps) {
  const ids = [
    trigger?.connectionId,
    trigger?.config?.connectionId,
    ...(Array.isArray(steps) ? steps.flatMap((s) => [s.connectionId, s.config?.connectionId]) : []),
  ].filter(Boolean);
  const unique = [...new Set(ids)];
  if (unique.length === 0) return true;
  const owned = await prisma.connection.count({ where: { id: { in: unique }, userId } });
  return owned === unique.length;
}

// Fields that decide WHAT a polling trigger watches. If any change, the stored
// "last seen" marker belongs to something else and must be reset.
function triggerWatchKey(type, config = {}, connectionId = null) {
  return JSON.stringify([type, config.provider, config.event, config.repo, config.channel, config.query, connectionId]);
}

const ACCOUNT_ERROR = "One or more selected accounts were not found. Please reselect them in the builder.";
const TURNED_OFF_ERROR = "This Flow is turned off. Turn it on to run it.";

/**
 * How often polling triggers are checked, for the Flow cards ("checks every 5 min"). Same
 * rule as the worker's resolvePollingInterval: the first of POLL_CYCLE_MS, POLL_INTERVAL_MS
 * that is set (an invalid value means the default), else 5 minutes.
 */
function pollEverySeconds(env = process.env) {
  const DEFAULT_MS = 5 * 60 * 1000;
  for (const name of ["POLL_CYCLE_MS", "POLL_INTERVAL_MS"]) {
    const raw = env[name];
    if (raw === undefined || String(raw).trim() === "") continue;
    const ms = Number(raw);
    return Math.round((Number.isFinite(ms) && ms >= 1000 ? ms : DEFAULT_MS) / 1000);
  }
  return DEFAULT_MS / 1000;
}

/**
 * A user's Flows with their trigger, accounts and latest run, in one round trip to the
 * database: the queries don't depend on each other, so they run side by side.
 */
async function loadFlows(userId) {
  const [zaps, triggers, steps, connections, lastRuns] = await Promise.all([
    prisma.zap.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.trigger.findMany({ where: { zap: { userId } } }),
    prisma.step.findMany({ where: { zap: { userId }, connectionId: { not: null } }, orderBy: { order: "asc" }, select: { zapId: true, connectionId: true } }),
    prisma.connection.findMany({ where: { userId }, select: CONNECTION_SELECT }),
    // Raw SQL so the database reads one run per Flow (index on zapId, createdAt). Prisma's
    // `runs: { take: 1 }` fetches every run of every Flow and drops the rest here.
    prisma.$queryRaw`
      SELECT r."id", r."zapId", r."status"::text AS "status", r."createdAt", r."completedAt"
      FROM "Zap" z
      CROSS JOIN LATERAL (
        SELECT * FROM "ZapRun" WHERE "zapId" = z."id" ORDER BY "createdAt" DESC LIMIT 1
      ) r
      WHERE z."userId" = ${userId}`,
  ]);
  const account = new Map(connections.map((c) => [c.id, c]));
  const triggerOf = new Map(triggers.map((t) => [t.zapId, { ...t, connection: account.get(t.connectionId) || null }]));
  const runOf = new Map(lastRuns.map(({ zapId, ...run }) => [zapId, run]));
  return zaps.map((zap) => ({
    ...zap,
    trigger: triggerOf.get(zap.id) || null,
    steps: steps.filter((s) => s.zapId === zap.id).map((s) => ({ connection: account.get(s.connectionId) || null })),
    lastRun: runOf.get(zap.id) || null,
  }));
}

// GET /zaps - list all Flows, newest first. Each has `lastRun` ({ id, status, createdAt,
// completedAt } or null) and `brokenConnections` (accounts that need reconnecting).
router.get("/",requireAuth, async (req, res) => {
  const zaps = await loadFlows(req.userId);
  res.json({ zaps: zaps.map(zapListItem), pollEverySeconds: pollEverySeconds() });
});

// GET /zaps/:id - one Flow with trigger and step tree
router.get("/:id",requireAuth, async (req, res) => {
  // Only the owner's Flow: the response includes the webhook token and connection ids.
  const zap = await prisma.zap.findFirst({
    where: { id: req.params.id, userId: req.userId },
    include: {
      trigger: true,
      steps: {
        orderBy: { order: "asc" },
      },
    },
  });

  if (!zap) {
    return res.status(404).json({ error: "Flow not found" });
  }

  res.json({ zap });
});

const MAX_NAME_LENGTH = 120;
function nameError(name) {
  if (typeof name !== "string" || !name.trim()) return "Give the Flow a name.";
  if (name.trim().length > MAX_NAME_LENGTH) return `Keep the Flow's name under ${MAX_NAME_LENGTH} characters.`;
  return null;
}

// POST /zaps - create a Flow with Trigger and Steps
router.post("/",requireAuth, async (req, res) => {
  const { name, trigger, steps, status } = req.body;

  if (!name || !trigger || !trigger.type) {
    return res.status(400).json({ error: "Name and trigger.type are required" });
  }
  if (status !== undefined && status !== "ENABLED" && status !== "DISABLED") {
    return res.status(400).json({ error: 'status must be "ENABLED" or "DISABLED"' });
  }
  const tree = planStepTree(steps);
  const triggerError = nameError(name) || validateTrigger(trigger) || tree.error || nestedDelayError(steps) || stepConfigError(steps);
  if (triggerError) {
    return res.status(400).json({ error: triggerError });
  }

  if (!(await ownsAllConnections(req.userId, trigger, steps))) {
    return res.status(400).json({ error: ACCOUNT_ERROR });
  }

  // Publishing a draft keeps the webhook URL the builder already showed (and the user may have
  // pasted somewhere), and removes the draft.
  const draft = typeof req.body.draftId === "string"
    ? await prisma.flowDraft.findFirst({ where: { id: req.body.draftId, userId: req.userId, zapId: null }, select: { id: true, webhookToken: true } })
    : null;
  const webhookToken =
    trigger.type === "WEBHOOK"
      ? draft?.webhookToken || crypto.randomBytes(16).toString("hex")
      : undefined;

  // Steps are created after the Flow (parents before children) so nested steps can be
  // linked to their parent's new id; all in one transaction.
  const zap = await prisma.$transaction(async (tx) => {
    if (draft) await tx.flowDraft.deleteMany({ where: { id: draft.id } });
    const created = await tx.zap.create({
      data: {
        zapName: name,
        status: status || "ENABLED",
        userId: req.userId,
        trigger: {
          create: {
            type: trigger.type,
            config: trigger.config || {},
            pollIntervalSec: trigger.pollIntervalSec,
            // The first check runs everything that arrives from now on (see pollingStart).
            ...(trigger.type === "POLLING" && { pollingSince: new Date() }),
            ...(webhookToken && { webhookToken }),
            ...((trigger.connectionId || trigger.config?.connectionId) && {
              connectionId: trigger.connectionId || trigger.config?.connectionId,
            }),
          },
        },
      },
    });
    await saveStepTree(tx, created.id, tree.ordered);
    return tx.zap.findFirst({
      where: { id: created.id },
      include: { trigger: true, steps: { orderBy: { order: "asc" } } },
    });
  });

  return res.status(201).json({ zap });
});

// PUT /zaps/:id - edit a published Flow (name, trigger and steps).
// The request carries the whole step tree. Existing steps are updated in place by id so their
// run history (StepExecution rows, deleted on cascade with a step) and `ref` (used by
// {{steps.<ref>...}}) are kept; saved steps missing from the request are deleted.
router.put("/:id", requireAuth, async (req, res) => {
  try {
    const { name, trigger, steps = [] } = req.body;
    if (!name || !trigger || !trigger.type) {
      return res.status(400).json({ error: "Name and trigger.type are required" });
    }
    const tree = planStepTree(steps);
    const triggerError = nameError(name) || validateTrigger(trigger) || tree.error || nestedDelayError(steps) || stepConfigError(steps);
    if (triggerError) {
      return res.status(400).json({ error: triggerError });
    }

    const existing = await prisma.zap.findFirst({
      where: { id: req.params.id, userId: req.userId },
      include: { trigger: true, steps: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Flow not found" });
    }

    if (!(await ownsAllConnections(req.userId, trigger, steps))) {
      return res.status(400).json({ error: ACCOUNT_ERROR });
    }
    const existingStepIds = new Set(existing.steps.map((st) => st.id));
    if (steps.some((st) => st.id && !existingStepIds.has(st.id))) {
      return res.status(400).json({ error: "A step in this request doesn't belong to this Flow." });
    }

    const connectionId = trigger.connectionId || trigger.config?.connectionId || null;
    const old = existing.trigger;
    const watchChanged = !old ||
      triggerWatchKey(old.type, old.config, old.connectionId) !== triggerWatchKey(trigger.type, trigger.config, connectionId);
    const triggerData = {
      type: trigger.type,
      config: trigger.config || {},
      pollIntervalSec: trigger.pollIntervalSec ?? null,
      connectionId: trigger.type === "POLLING" ? connectionId : null,
      ...(watchChanged && { lastPollHash: null, pollingSince: new Date(), lastPolledAt: null }),
      ...(trigger.type === "WEBHOOK" && !old?.webhookToken && { webhookToken: crypto.randomBytes(16).toString("hex") }),
    };

    await prisma.$transaction(async (tx) => {
      await tx.zap.update({ where: { id: existing.id }, data: { zapName: name } });

      if (old) {
        await tx.trigger.update({ where: { id: old.id }, data: triggerData });
      } else {
        await tx.trigger.create({ data: { zapId: existing.id, ...triggerData } });
      }

      const savedIds = await saveStepTree(tx, existing.id, tree.ordered, existingStepIds);
      await tx.step.deleteMany({ where: { zapId: existing.id, id: { notIn: savedIds } } });
      // The autosaved edits are published now.
      await tx.flowDraft.deleteMany({ where: { zapId: existing.id, userId: req.userId } });
    });

    const zap = await prisma.zap.findFirst({
      where: { id: existing.id, userId: req.userId },
      include: { trigger: true, steps: { orderBy: { order: "asc" } } },
    });
    return res.json({ zap });
  } catch (err) {
    console.error("Error editing zap:", err);
    return res.status(500).json({ error: "Failed to save changes" });
  }
});

// PATCH /zaps/:id - update name and/or status
router.patch("/:id", requireAuth, async (req, res) => {
  try {
    const { name, status } = req.body;

    if (status && !["ENABLED", "DISABLED"].includes(status)) {
      return res.status(400).json({ error: "Invalid status. Must be ENABLED or DISABLED" });
    }

    const existingZap = await prisma.zap.findUnique({
      where: { id: req.params.id },
    });

    if (!existingZap) {
      return res.status(404).json({ error: "Flow not found" });
    }

    if (existingZap.userId !== req.userId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    // Turning a polling Flow back on starts fresh from "now" (the next check sets a new
    // baseline): it doesn't replay what arrived while it was off, or fail on a backlog.
    const turningOn = status === "ENABLED" && existingZap.status !== "ENABLED";
    const zap = await prisma.$transaction(async (tx) => {
      if (turningOn) {
        await tx.trigger.updateMany({ where: { zapId: existingZap.id, type: "POLLING" }, data: { lastPollHash: null, pollingSince: new Date(), lastPolledAt: null } });
      }
      return tx.zap.update({
        where: { id: req.params.id },
        data: {
          ...(name !== undefined && { zapName: name }),
          ...(status !== undefined && { status }),
        },
        include: {
          trigger: true,
          steps: {
            orderBy: { order: "asc" },
          },
        },
      });
    });

    res.json({ zap });
  } catch (err) {
    console.error("Error updating zap:", err);
    res.status(500).json({ error: "Failed to update zap" });
  }
});

// DELETE /zaps/:id - delete a zap and all related runs, steps, and triggers
router.delete("/:id", requireAuth, async (req, res) => {
  try {
    const existingZap = await prisma.zap.findUnique({
      where: { id: req.params.id },
    });

    if (!existingZap) {
      return res.status(404).json({ error: "Flow not found" });
    }

    if (existingZap.userId !== req.userId) {
      return res.status(403).json({ error: "Unauthorized to delete this zap" });
    }

    await prisma.$transaction([
      prisma.zapRun.deleteMany({ where: { zapId: req.params.id } }),
      prisma.step.deleteMany({ where: { zapId: req.params.id } }),
      prisma.trigger.deleteMany({ where: { zapId: req.params.id } }),
      prisma.zap.delete({ where: { id: req.params.id } }),
    ]);

    return res.json({ success: true, message: "Flow deleted successfully" });
  } catch (err) {
    console.error("Error deleting zap:", err);
    return res.status(500).json({ error: "Failed to delete zap" });
  }
});

// GET /zaps/:id/runs?status=FAILED - execution history list
router.get("/:id/runs",requireAuth, async (req, res) => {
  try {
    const { status } = req.query;

    const zap = await prisma.zap.findFirst({ where: { id: req.params.id, userId: req.userId } });
    if (!zap) {
      return res.status(404).json({ error: "Flow not found" });
    }

    const runs = await prisma.zapRun.findMany({
      where: {
        zapId: req.params.id,
        ...(status && status !== "ALL" && { status }),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      // Just enough per step for the list to show progress and "outcome unknown".
      include: { stepExecutions: { select: { id: true, status: true, error: true } } },
    });

    res.json({ runs });
  } catch (err) {
    console.error("Error fetching zap runs:", err);
    // Not an empty list: that would show "No runs yet" instead of the page's retry banner.
    res.status(500).json({ error: "Failed to load runs" });
  }
});

// GET /zaps/:id/runs/:runId - one run's full step-by-step trace
router.get("/:id/runs/:runId",requireAuth, async (req, res) => {
  try {
    // The run must belong to this Flow, and the Flow to this user.
    const run = await prisma.zapRun.findFirst({
      where: { id: req.params.runId, zapId: req.params.id, zap: { userId: req.userId } },
      include: {
        stepExecutions: {
          include: { step: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!run) {
      return res.status(404).json({ error: "Run not found" });
    }

    res.json({ run });
  } catch (err) {
    console.error("Error fetching zap run trace:", err);
    res.status(500).json({ error: "Failed to fetch run trace" });
  }
});

// POST /zaps/:id/runs/:runId/retry - start a new run with the original triggerPayload.
// body.mode: "resume" (default for failed runs) reuses the steps that succeeded in the
// original run and only runs the failed step and those after it; "all" runs every step.
// "resume" only applies to FAILED runs; any other run is always re-run in full.
router.post("/:id/runs/:runId/retry", requireAuth, async (req, res) => {
  try {
    const zap = await prisma.zap.findFirst({
      where: { id: req.params.id, userId: req.userId },
    });

    if (!zap) {
      return res.status(404).json({ error: "Flow not found" });
    }

    const previousRun = await prisma.zapRun.findFirst({
      where: { id: req.params.runId, zapId: zap.id },
    });

    if (!previousRun) {
      return res.status(404).json({ error: "Original run not found" });
    }
    // The worker cancels runs of a Flow that's off, so don't start one that can't run.
    if (zap.status !== "ENABLED") {
      return res.status(409).json({ error: TURNED_OFF_ERROR });
    }

    const requested = req.body?.mode;
    if (requested !== undefined && requested !== "resume" && requested !== "all") {
      return res.status(400).json({ error: 'mode must be "resume" or "all"' });
    }
    const mode = previousRun.status === "FAILED" && requested !== "all" ? "resume" : "all";

    const idempotencyKey = `${zap.id}-retry-${previousRun.id}-${Date.now()}`;
    const newRun = await prisma.zapRun.create({
      data: {
        zapId: zap.id,
        status: "QUEUED",
        idempotencyKey,
        triggerPayload: previousRun.triggerPayload || { retriedFrom: previousRun.id },
        ...(mode === "resume" && { retryOfRunId: previousRun.id }),
      },
    });

    await queueRun(zapExecutionQueue, newRun);

    return res.status(202).json({
      success: true,
      runId: newRun.id,
      mode,
      message: mode === "resume" ? "Retrying from the failed step." : "Running every step again.",
    });
  } catch (err) {
    console.error("Error retrying run:", err);
    return res.status(500).json({ error: "Failed to retry run: " + err.message });
  }
});

// POST /zaps/:id/run - trigger a manual instant run for a Flow
router.post("/:id/run", requireAuth, async (req, res) => {
  try {
    const zap = await prisma.zap.findFirst({
      where: { id: req.params.id, userId: req.userId },
      include: { trigger: true, steps: true },
    });

    if (!zap) {
      return res.status(404).json({ error: "Flow not found" });
    }
    // The worker cancels runs of a Flow that's off, so don't start one that can't run.
    if (zap.status !== "ENABLED") {
      return res.status(409).json({ error: TURNED_OFF_ERROR });
    }

    // Polling triggers (GitHub, Gmail, Slack): check the provider now and report exactly
    // what happened. Never fall through to a manual run - that would execute the actions
    // with fake trigger data and send blank messages/issues.
    if (zap.trigger?.type === "POLLING") {
      const { pollSingleTrigger } = require("../../../worker/src/pollingCron");
      const config = zap.trigger.config || {};
      const appName = { github: "GitHub", gmail: "Gmail", slack: "Slack" }[config.provider] || "the app";
      const noun = config.provider === "github" ? (config.event === "new_push" ? "commit" : "issue")
        : config.provider === "gmail" ? "email" : config.provider === "slack" ? "message" : "event";

      const before = await prisma.trigger.findUnique({
        where: { id: zap.trigger.id },
        include: { connection: true },
      });
      if (!before) {
        return res.status(404).json({ error: "Trigger not found" });
      }
      const runsBefore = await prisma.zapRun.count({ where: { zapId: zap.id } });

      try {
        await pollSingleTrigger(before);
      } catch (pollErr) {
        console.error("[manual run] Error executing poller:", pollErr.message);
        return res.status(502).json({ error: `Could not check ${appName} for new ${noun}s: ${pollErr.message}` });
      }

      const after = await prisma.trigger.findUnique({ where: { id: zap.trigger.id } });
      const newCount = (await prisma.zapRun.count({ where: { zapId: zap.id } })) - runsBefore;

      if (newCount > 0) {
        const newRuns = await prisma.zapRun.findMany({
          where: { zapId: zap.id },
          orderBy: { createdAt: "desc" },
          take: newCount,
          select: { id: true },
        });
        return res.status(202).json({
          success: true,
          newEvents: newCount,
          runId: newRuns[0]?.id || null,
          runIds: newRuns.map((r) => r.id),
          message: `Found ${newCount} new ${noun}${newCount === 1 ? "" : "s"} in ${appName}. Running now.`,
        });
      }

      if (!before.lastPollHash && after?.lastPollHash) {
        return res.json({
          success: true,
          newEvents: 0,
          runId: null,
          message: `First check done. Flowline will run this Flow for new ${noun}s from now on - create one and click Run again.`,
        });
      }

      if (!after?.lastPollHash) {
        return res.json({
          success: false,
          newEvents: 0,
          runId: null,
          message: `Couldn't read any ${noun}s from ${appName} yet. Check the trigger's account and settings (the server log shows the exact error).`,
        });
      }

      return res.json({
        success: true,
        newEvents: 0,
        runId: null,
        message: `No new ${noun}s in ${appName} since the last check.`,
      });
    }

    const payload = req.body?.payload || { manual: true, triggeredAt: new Date().toISOString() };
    const idempotencyKey = `${zap.id}-manual-${Date.now()}`;

    const run = await prisma.zapRun.create({
      data: {
        zapId: zap.id,
        status: "QUEUED",
        idempotencyKey,
        triggerPayload: payload,
      },
    });

    await queueRun(zapExecutionQueue, run);

    return res.status(202).json({ success: true, runId: run.id, message: "Flow triggered successfully" });
  } catch (err) {
    console.error("Error running zap:", err);
    return res.status(500).json({ error: "Failed to run zap: " + err.message });
  }
});

module.exports = router;