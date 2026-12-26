/**
 * Drafts: the builder's autosaved work (see model FlowDraft). A draft is either a Flow that
 * isn't published yet, or unpublished edits to a published one (zapId). Nothing here runs:
 * publishing goes through POST /zaps (draftId) or PUT /zaps/:id, which delete the draft.
 */
const crypto = require("crypto");
const express = require("express");
const router = express.Router();
const prisma = require("../prismaClient");
const requireAuth = require("../middleware/auth");

const MAX_DRAFTS = 50; // unpublished Flows per account
const MAX_NAME_LENGTH = 120;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** { name, data } from a request, or { error }. A draft may be half-finished, so only its shape is checked. */
function draftInput(body) {
  const { name, data } = body || {};
  if (!isPlainObject(data) || !isPlainObject(data.trigger) || !Array.isArray(data.steps)) {
    return { error: "A draft needs a trigger and a list of steps." };
  }
  const cleanName = typeof name === "string" && name.trim() ? name.trim().slice(0, MAX_NAME_LENGTH) : "Untitled Flow";
  return { name: cleanName, data: { trigger: data.trigger, steps: data.steps } };
}

const FULL = { id: true, zapId: true, name: true, data: true, webhookToken: true, webhookSampleAt: true, updatedAt: true };

/** The apps a draft uses, in order, for its icons on the dashboard. */
function draftApps(data) {
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  return [data?.trigger?.config?.provider, ...steps.map((s) => s?.config?.provider)].filter((p) => typeof p === "string" && p);
}

/** GET /drafts - this account's drafts, most recently edited first (without their contents). */
router.get("/", requireAuth, async (req, res) => {
  const drafts = await prisma.flowDraft.findMany({
    where: { userId: req.userId },
    orderBy: { updatedAt: "desc" },
    take: MAX_DRAFTS,
    select: { id: true, zapId: true, name: true, data: true, updatedAt: true },
  });
  res.json({ drafts: drafts.map(({ data, ...d }) => ({ ...d, apps: draftApps(data), stepCount: 1 + (data?.steps?.length || 0) })) });
});

/** GET /drafts/for/:zapId - the unpublished edits to a published Flow, or { draft: null }. */
router.get("/for/:zapId", requireAuth, async (req, res) => {
  const draft = await prisma.flowDraft.findFirst({ where: { zapId: req.params.zapId, userId: req.userId }, select: FULL });
  res.json({ draft });
});

router.get("/:id", requireAuth, async (req, res) => {
  const draft = await prisma.flowDraft.findFirst({ where: { id: req.params.id, userId: req.userId }, select: FULL });
  if (!draft) return res.status(404).json({ error: "This draft doesn't exist anymore. It may have been published or deleted." });
  res.json({ draft });
});

/** GET /drafts/:id/sample - the last request the draft's webhook URL received, for "Test". */
router.get("/:id/sample", requireAuth, async (req, res) => {
  const draft = await prisma.flowDraft.findFirst({
    where: { id: req.params.id, userId: req.userId },
    select: { webhookSample: true, webhookSampleAt: true },
  });
  if (!draft) return res.status(404).json({ error: "This draft doesn't exist anymore." });
  res.json({ sample: draft.webhookSampleAt ? draft.webhookSample : null, receivedAt: draft.webhookSampleAt });
});

/** POST /drafts - { name, data: { trigger, steps }, zapId? }. The first save of a new Flow or of edits. */
router.post("/", requireAuth, async (req, res) => {
  const input = draftInput(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  const zapId = req.body.zapId ?? null;

  if (zapId !== null) {
    const owned = typeof zapId === "string" && (await prisma.zap.findFirst({ where: { id: zapId, userId: req.userId }, select: { id: true } }));
    if (!owned) return res.status(404).json({ error: "Flow not found" });
    // One draft of edits per Flow: two tabs editing the same Flow share it.
    const draft = await prisma.flowDraft.upsert({
      where: { userId_zapId: { userId: req.userId, zapId } },
      create: { userId: req.userId, zapId, ...input },
      update: input,
      select: FULL,
    });
    return res.status(201).json({ draft });
  }

  if ((await prisma.flowDraft.count({ where: { userId: req.userId, zapId: null } })) >= MAX_DRAFTS) {
    return res.status(409).json({ error: `You have ${MAX_DRAFTS} drafts. Publish or delete some to save new ones.` });
  }
  const draft = await prisma.flowDraft.create({
    data: { userId: req.userId, ...input, webhookToken: crypto.randomBytes(16).toString("hex") },
    select: FULL,
  });
  res.status(201).json({ draft });
});

/** PUT /drafts/:id - autosave. Answers without the contents: the builder already has them. */
router.put("/:id", requireAuth, async (req, res) => {
  const input = draftInput(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  const { count } = await prisma.flowDraft.updateMany({ where: { id: req.params.id, userId: req.userId }, data: { ...input, updatedAt: new Date() } });
  if (count === 0) return res.status(404).json({ error: "This draft doesn't exist anymore. It may have been published or deleted." });
  res.json({ saved: true });
});

/** DELETE /drafts/:id - discard. Deleting one that's already gone is fine. */
router.delete("/:id", requireAuth, async (req, res) => {
  await prisma.flowDraft.deleteMany({ where: { id: req.params.id, userId: req.userId } });
  res.json({ success: true });
});

module.exports = router;
module.exports.draftInput = draftInput;
module.exports.draftApps = draftApps;
