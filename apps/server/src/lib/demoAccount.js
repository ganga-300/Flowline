/**
 * "Try the live demo": a throwaway account, already set up, so visitors (recruiters!) can see
 * Flowline work without signing up or connecting Gmail, Slack or GitHub.
 *
 * Each demo account gets two webhook Flows that need no connected app, plus a few sample
 * events that the real worker runs, so run history shows real results (including a run a
 * Filter stopped). Demo accounts use the DEMO_DOMAIN email domain, can't log in with a
 * password, never get emails, and are deleted after DEMO_TTL_MS (lazily, when the next demo
 * starts). At most DEMO_DAILY_LIMIT are created per 24 hours.
 */
const crypto = require("crypto");

const DEMO_DOMAIN = "demo.flowline.app";
const DEMO_TTL_MS = 24 * 60 * 60 * 1000;
const DEMO_DAILY_LIMIT = Number(process.env.DEMO_DAILY_LIMIT || 300);

const isDemoEmail = (email) => typeof email === "string" && email.endsWith(`@${DEMO_DOMAIN}`);

// Two Flows that work without any connected account.
const DEMO_FLOWS = [
  {
    zapName: "Tidy up signup names",
    steps: [
      {
        type: "ACTION",
        name: "Capitalize Text",
        config: { provider: "formatter", action: "capitalize_text", ref: "step-1", config: { text: "{{trigger.name}}", mode: "title" } },
      },
    ],
    events: [
      { name: "ada lovelace", email: "ada@example.com" },
      { name: "grace hopper", email: "grace@example.com" },
    ],
  },
  {
    zapName: "Flag big orders",
    steps: [
      {
        type: "FILTER",
        name: "Only orders over $100",
        config: { ref: "step-1", condition: { path: "trigger.amount", operator: "GREATER_THAN", value: "100" } },
      },
      {
        type: "ACTION",
        name: "Capitalize Text",
        config: { provider: "formatter", action: "capitalize_text", ref: "step-2", config: { text: "Big order from {{trigger.customer}}", mode: "title" } },
      },
    ],
    events: [
      { order: "A-1001", customer: "acme corp", amount: 250 },
      { order: "A-1002", customer: "globex", amount: 40 }, // stopped by the Filter
      { order: "A-1003", customer: "initech", amount: 990 },
    ],
  },
];

/** Deletes demo accounts older than DEMO_TTL_MS (their Flows and runs go with them). -> count */
async function cleanupExpiredDemos(prisma, now = Date.now()) {
  const { count } = await prisma.user.deleteMany({
    where: { email: { endsWith: `@${DEMO_DOMAIN}` }, createdAt: { lt: new Date(now - DEMO_TTL_MS) } },
  });
  return count;
}

/** True when DEMO_DAILY_LIMIT demo accounts were already created in the last 24 hours. */
async function demoLimitReached(prisma, now = Date.now()) {
  const recent = await prisma.user.count({
    where: { email: { endsWith: `@${DEMO_DOMAIN}` }, createdAt: { gte: new Date(now - DEMO_TTL_MS) } },
  });
  return recent >= DEMO_DAILY_LIMIT;
}

/**
 * Creates a demo user with the demo Flows and queues their sample events.
 * queueRun(prisma, queue, { zapId, idempotencyKey, triggerPayload }) is createAndQueueRun.
 * -> the new user
 */
async function createDemoAccount(prisma, queue, queueRun) {
  const id = crypto.randomBytes(6).toString("hex");
  const user = await prisma.user.create({
    data: {
      email: `demo-${id}@${DEMO_DOMAIN}`,
      // Random and never shown: demo accounts are entered through the demo button only.
      password: `demo:${crypto.randomBytes(24).toString("hex")}`,
      emailAlerts: false,
    },
  });

  for (const flow of DEMO_FLOWS) {
    const zap = await prisma.zap.create({
      data: {
        zapName: flow.zapName,
        status: "ENABLED",
        userId: user.id,
        trigger: {
          create: {
            type: "WEBHOOK",
            config: { provider: "webhook", event: "catch_hook" },
            webhookToken: crypto.randomBytes(16).toString("hex"),
          },
        },
        steps: { create: flow.steps.map((step, order) => ({ ...step, order })) },
      },
    });
    // Sample events, run by the real worker, so run history has real results.
    for (const [i, payload] of flow.events.entries()) {
      await queueRun(prisma, queue, { zapId: zap.id, idempotencyKey: `demo-${zap.id}-${i}`, triggerPayload: payload });
    }
  }
  return user;
}

module.exports = { DEMO_DOMAIN, DEMO_TTL_MS, DEMO_DAILY_LIMIT, DEMO_FLOWS, isDemoEmail, cleanupExpiredDemos, demoLimitReached, createDemoAccount };
