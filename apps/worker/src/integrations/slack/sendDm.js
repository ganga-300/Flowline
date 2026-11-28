const prisma = require("../../prismaClient");
const { fetchWithTimeout } = require("../../fetchWithTimeout");
const { resolveTemplate } = require("../../conditions");
const { describeSlackError, slackApiError } = require("./errors");
const { slackMessages, retryAfterMs } = require("../../keyedRateLimiter");

/**
 * Slack -> Send Direct Message (DM) Executor
 * Posts a private message to a specific user by user ID or email.
 */
async function executeSlackSendDm(step, context) {
  const connectionId = step.connectionId || step.config?.connectionId;
  const config = step.config?.config || step.config || {};
  const userId = resolveTemplate(context, config.userId || config.user || "");
  const text = resolveTemplate(context, config.text || config.message || "");

  if (!userId) {
    throw new Error("Slack Send DM step is missing recipient user ID or email");
  }

  let accessToken = config.token;

  if (connectionId) {
    const connection = await prisma.connection.findUnique({
      where: { id: connectionId },
    });
    if (connection && connection.accessToken) {
      accessToken = connection.accessToken;
    }
  }

  if (!accessToken) {
    throw new Error("Slack step is missing connected account or OAuth token");
  }

  // About one message per second per recipient (see keyedRateLimiter.js).
  await slackMessages.take(`slack:${connectionId || "token"}:dm:${userId}`);

  let targetChannelId = userId;

  // If input looks like an email address, lookup the user ID via users.lookupByEmail
  if (userId.includes("@")) {
    const lookupRes = await fetchWithTimeout(`https://slack.com/api/users.lookupByEmail?email=${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const lookupData = await lookupRes.json();
    if (lookupData.ok && lookupData.user?.id) {
      targetChannelId = lookupData.user.id;
    } else {
      if (lookupData.error === "users_not_found") {
        throw new Error(`No Slack user with the email "${userId}" in this workspace.`);
      }
      throw Object.assign(new Error(`Could not look up Slack user "${userId}": ${describeSlackError(lookupData.error || "unknown_error")}`), { slackError: lookupData.error });
    }
  }

  // Open / find conversation ID for DM
  const openRes = await fetchWithTimeout("https://slack.com/api/conversations.open", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ users: targetChannelId }),
  });

  const openData = await openRes.json();
  if (!openData.ok || !openData.channel?.id) {
    // Don't fall back to posting somewhere else - report why the DM couldn't be opened.
    throw Object.assign(new Error(`Could not open a Slack DM: ${describeSlackError(openData.error || "unknown_error")}`), { slackError: openData.error });
  }
  const channelId = openData.channel.id;

  // Post message to the DM channel
  const res = await fetchWithTimeout("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ channel: channelId, text }),
  });

  const data = await res.json();
  if (!data.ok) {
    throw Object.assign(slackApiError(data.error), { retryAfterMs: retryAfterMs(res) });
  }

  return {
    output: {
      status: "SENT",
      messageId: data.ts,
      recipient: userId,
      channelId,
    },
  };
}

module.exports = executeSlackSendDm;
