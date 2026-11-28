const prisma = require("../../prismaClient");
const { fetchWithTimeout } = require("../../fetchWithTimeout");
const { resolveTemplate } = require("../../conditions");
const { slackApiError } = require("./errors");
const { slackMessages, retryAfterMs } = require("../../keyedRateLimiter");

// Slack incoming webhooks are only ever served from these hosts. Anything else would let a
// step POST to an arbitrary address, including private/internal ones (SSRF).
const SLACK_WEBHOOK_HOSTS = new Set(["hooks.slack.com", "hooks.slack-gov.com"]);

function assertSlackWebhookUrl(url) {
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch {
    // reported below
  }
  if (!parsed || parsed.protocol !== "https:" || !SLACK_WEBHOOK_HOSTS.has(parsed.hostname)) {
    throw new Error("Slack webhook URL must be a Slack incoming webhook (https://hooks.slack.com/...).");
  }
}

/**
 * Slack -> Send Message Executor
 * Supports both connected OAuth accounts and custom Webhook URLs.
 */
async function executeSlackSendMessage(step, context) {
  const connectionId = step.connectionId || step.config?.connectionId;
  const config = step.config?.config || step.config || {};
  const webhookUrl = resolveTemplate(context, config.webhookUrl || "");
  const text = resolveTemplate(context, config.text || config.message || "");
  const channel = resolveTemplate(context, config.channel || "").trim();

  let accessToken = config.token;

  if (connectionId) {
    const connection = await prisma.connection.findUnique({
      where: { id: connectionId },
    });
    if (connection && connection.accessToken) {
      accessToken = connection.accessToken;
    }
  }

  if (!webhookUrl && !channel) {
    throw new Error("Slack Send Message step has no channel selected. Choose a channel in the step settings.");
  }

  // Slack allows about one message per second per channel: limit per workspace + channel, not
  // one line for every user (see keyedRateLimiter.js).
  await slackMessages.take(`slack:${connectionId || "webhook"}:${channel || webhookUrl}`);

  // 1. Direct Webhook execution if specified
  if (webhookUrl) {
    assertSlackWebhookUrl(webhookUrl);
    const res = await fetchWithTimeout(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, channel }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Slack webhook post failed (${res.status}): ${errText}`);
    }

    return { output: { status: "SENT", text, channel } };
  }

  // 2. OAuth API execution
  if (!accessToken) {
    throw new Error(`Slack step is missing connected account or OAuth token`);
  }

  const res = await fetchWithTimeout("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ channel, text }),
  });

  const data = await res.json();
  if (!data.ok) {
    // Rate limited: Slack says how long to wait (Retry-After); the retry waits that long.
    throw Object.assign(slackApiError(data.error), { retryAfterMs: retryAfterMs(res) });
  }

  return { output: { status: "SENT", messageId: data.ts, channel } };
}

module.exports = executeSlackSendMessage;
