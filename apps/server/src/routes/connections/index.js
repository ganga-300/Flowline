const express = require("express");
const router = express.Router();
const prisma = require("../../prismaClient");
const requireAuth = require("../../middleware/auth");
const { signOAuthTicket, OAUTH_TICKET_TTL_SECONDS } = require("../../lib/authTokens");
const gmailRouter = require("./gmail");
const slackRouter = require("./slack");
const githubRouter = require("./github");

// Mount OAuth provider routers
router.use("/gmail", gmailRouter);
router.use("/slack", slackRouter);
router.use("/github", githubRouter);

/**
 * POST /connections/oauth-ticket - a one-minute, single-use ticket for opening
 * /connections/<app>/start, so the login token never goes into a URL (see lib/authTokens.js).
 */
router.post("/oauth-ticket", requireAuth, (req, res) => {
  res.json({ ticket: signOAuthTicket(req.userId), expiresIn: OAUTH_TICKET_TTL_SECONDS });
});

// Flows (owned by this user) whose trigger or steps use a connection, for "Used in N Flows".
const ownZap = (userId) => ({
  where: { zap: { userId } },
  select: { zap: { select: { id: true, zapName: true, status: true } } },
});

function zapsUsing(conn) {
  const byId = new Map();
  for (const { zap } of [...(conn.triggers || []), ...(conn.steps || [])]) {
    if (zap && !byId.has(zap.id)) byId.set(zap.id, { zapId: zap.id, zapName: zap.zapName, status: zap.status });
  }
  return [...byId.values()].sort((a, b) => a.zapName.localeCompare(b.zapName));
}

/**
 * GET /connections
 * Returns a list of safe user connections (filtering out secret tokens),
 * each with `usedBy`: the distinct Flows that use it.
 */
router.get("/", requireAuth, async (req, res) => {
  try {
    const { provider } = req.query;

    // Side by side: none of these needs another's result.
    const inFlow = { where: { zap: { userId: req.userId }, connectionId: { not: null } }, select: { zapId: true, connectionId: true } };
    const [rawConnections, zaps, triggers, steps] = await Promise.all([
      prisma.connection.findMany({
        where: { userId: req.userId, ...(provider && { provider: { startsWith: provider } }) },
        orderBy: { createdAt: "desc" },
        select: { id: true, provider: true, createdAt: true, status: true, lastError: true, lastErrorAt: true }, // never tokens
      }),
      prisma.zap.findMany({ where: { userId: req.userId }, select: { id: true, zapName: true, status: true } }),
      prisma.trigger.findMany(inFlow),
      prisma.step.findMany(inFlow),
    ]);
    const zapById = new Map(zaps.map((z) => [z.id, z]));
    const using = (rows, conn) => rows.filter((r) => r.connectionId === conn.id).map((r) => ({ zap: zapById.get(r.zapId) }));

    const connections = rawConnections.map((conn) => {
      const parts = conn.provider.split(":");
      const providerName = parts[0];
      const detail = parts[1] || "";
      return {
        id: conn.id,
        provider: providerName,
        email: detail || `${providerName} Account (${conn.id.slice(-6)})`,
        createdAt: conn.createdAt,
        // "OK" or "NEEDS_RECONNECT" (the app rejected the token; set by the worker).
        status: conn.status || "OK",
        lastError: conn.lastError || null,
        lastErrorAt: conn.lastErrorAt || null,
        usedBy: zapsUsing({ triggers: using(triggers, conn), steps: using(steps, conn) }),
      };
    });

    res.json({ connections });
  } catch (err) {
    console.error("Error fetching connections:", err);
    res.status(500).json({ error: "Failed to fetch connections" });
  }
});

/**
 * DELETE /connections/:id
 * Disconnect / remove a saved connection (ownership check enforced).
 * Flows that use it can't work without it, so the ones that are on are turned off in the
 * same transaction (instead of staying "on" and failing every run). Response:
 * { success, disabledZaps: [{ zapId, zapName }] } - the Flows that were turned off.
 */
router.delete("/:id", requireAuth, async (req, res) => {
  try {
    const connection = await prisma.connection.findUnique({
      where: { id: req.params.id },
      include: { triggers: ownZap(req.userId), steps: ownZap(req.userId) },
    });

    if (!connection) {
      return res.status(404).json({ error: "Connection not found" });
    }
    if (connection.userId !== req.userId) {
      return res.status(403).json({ error: "Not authorized to delete this connection" });
    }

    const disabledZaps = zapsUsing(connection)
      .filter((z) => z.status === "ENABLED")
      .map(({ zapId, zapName }) => ({ zapId, zapName }));

    await prisma.$transaction([
      prisma.zap.updateMany({
        where: { id: { in: disabledZaps.map((z) => z.zapId) }, userId: req.userId, status: "ENABLED" },
        data: { status: "DISABLED" },
      }),
      prisma.connection.delete({ where: { id: req.params.id } }),
    ]);
    res.json({ success: true, disabledZaps });
  } catch (err) {
    console.error("Error deleting connection:", err);
    res.status(500).json({ error: "Failed to delete connection" });
  }
});

module.exports = router;
