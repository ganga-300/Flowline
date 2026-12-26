const express = require("express");
const router = express.Router();
const prisma = require("../prismaClient");
const { zapExecutionQueue } = require("../Queue");
const { createAndQueueRun } = require("../../../worker/src/runQueue");
const { parseJsonText, webhookPayload, webhookIdempotencyKey } = require("../lib/webhookDelivery");

// Senders post JSON (parsed in index.js), HTML forms / many SaaS tools post urlencoded, and
// some post plain text or name no content type at all. Anything else arrives with no parsed
// body and runs with {}.
// `curl -d '{"a":1}'` labels JSON as a form, which would parse into nonsense: keep the raw
// text so receive() can tell.
router.use(express.json({ type: ["application/json", "application/*+json"] }));
router.use(express.urlencoded({ extended: true, verify: (req, _res, buf) => { req.rawForm = buf.toString("utf8"); } }));
router.use(express.text({ type: (req) => !req.headers["content-type"] || /^(text\/|application\/xml)/i.test(req.headers["content-type"]) }));

/**
 * /webhooks/:token - starts a run. POST, PUT and PATCH send the data as the body; GET sends it
 * as query parameters (?name=Ada), as some tools only offer. A GET without any is somebody
 * opening the URL (or a chat app previewing the link): it answers that the URL works, and
 * doesn't start a run. HEAD never does.
 */
async function receive(req, res) {
  const trigger = await prisma.trigger.findUnique({
    where: { webhookToken: req.params.token },
    include: { zap: true },
  });
  // The URL of a Flow that isn't published yet: keep the request as sample data for the builder.
  const draft = trigger ? null : await prisma.flowDraft.findUnique({ where: { webhookToken: req.params.token }, select: { id: true } });

  if (!trigger && !draft) {
    return res.status(404).json({ error: "Webhook not found. Check the URL: it may be incomplete, or its Flow was deleted." });
  }

  const hasQuery = Object.keys(req.query || {}).length > 0;
  if (req.method === "HEAD" || (req.method === "GET" && !hasQuery)) {
    return res.status(200).json({
      ready: true,
      message: "This webhook URL works. Send it a POST request with a JSON body, or a GET request with query parameters, to start the Flow.",
    });
  }
  const body = (req.rawForm && parseJsonText(req.rawForm)) || req.body;
  const payload = webhookPayload(req.method === "GET" ? undefined : body, req.query);

  if (draft) {
    // updateMany: the draft may be published or deleted meanwhile, which isn't an error.
    await prisma.flowDraft.updateMany({ where: { id: draft.id }, data: { webhookSample: payload, webhookSampleAt: new Date() } });
    return res.status(202).json({ accepted: true, test: true, message: "Received as test data. Publish the Flow to run it." });
  }

  if (trigger.zap.status !== "ENABLED") {
    return res.status(200).json({ accepted: false, reason: "zap_disabled" });
  }

  const idempotencyKey = webhookIdempotencyKey(trigger.id, { headers: req.headers || {}, payload });

  // One run per event (idempotencyKey) and one job per run (fixed jobId). A redelivered
  // event whose run was saved but never queued (crash in between) gets queued now.
  const { run, created } = await createAndQueueRun(prisma, zapExecutionQueue, {
    zapId: trigger.zapId,
    idempotencyKey,
    triggerPayload: payload,
  });

  return res.status(202).json({ accepted: true, runId: run.id, ...(!created && { duplicate: true }) });
}

router.post("/:token", receive);
router.put("/:token", receive);
router.patch("/:token", receive);
router.get("/:token", receive); // Express also sends HEAD here
router.all("/:token", (req, res) => {
  res.set("Allow", "GET, POST, PUT, PATCH");
  res.status(405).json({ error: `Webhooks accept GET, POST, PUT and PATCH requests, not ${req.method}.` });
});

module.exports = router;
