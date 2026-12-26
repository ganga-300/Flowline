const { fetchWithTimeout } = require("../../fetchWithTimeout");
const { discordMessages, retryAfterMs } = require("../../keyedRateLimiter");
const { retryableError } = require("../../recovery");
const { fieldReader } = require("../values");

// Discord serves channel webhooks only from these hosts. Anything else would let a step POST
// to an arbitrary address, including private ones (SSRF).
const HOSTS = new Set(["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"]);
const MAX_LENGTH = 2000;

function webhookEndpoint(text) {
  let url = null;
  try {
    url = new URL(text.trim());
  } catch {
    // reported below
  }
  if (!url || url.protocol !== "https:" || !HOSTS.has(url.host) || !/^\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname)) {
    throw new Error("Webhook URL must be a Discord webhook (https://discord.com/api/webhooks/...). Copy it from the channel's Settings > Integrations > Webhooks.");
  }
  return `${url.origin}${url.pathname}`;
}

/** Discord -> Send Channel Message, through a channel webhook (no account to connect). */
async function executeDiscordSendMessage(step, context) {
  const field = fieldReader(step, context);
  const endpoint = webhookEndpoint(field("webhookUrl"));
  const content = field("text");
  if (!content.trim()) throw new Error("The Discord message is empty once its data is filled in.");
  if (content.length > MAX_LENGTH) throw new Error(`Discord messages can have at most ${MAX_LENGTH} characters; this one has ${content.length}. Add a Formatter "Shorten Text" step before it.`);

  await discordMessages.take(`discord:${endpoint}`);
  // wait=true: Discord answers once the message exists. No pings from incoming data (@everyone).
  // The address holds a secret, so it never appears in an error.
  const res = await fetchWithTimeout(`${endpoint}?wait=true`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, username: field("username") || undefined, allowed_mentions: { parse: [] } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404 || res.status === 401) throw new Error("This Discord webhook no longer exists. Create a new one in the channel's settings and paste it into this step.");
    const err = retryableError(`Discord didn't accept the message (${res.status}${data.message ? `: ${data.message}` : ""}).`, res.status);
    throw Object.assign(err, { retryAfterMs: retryAfterMs(res) });
  }
  return { output: { messageId: data.id, channelId: data.channel_id, status: "SENT" } };
}

module.exports = executeDiscordSendMessage;
