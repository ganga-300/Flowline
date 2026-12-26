const executeGmailSendEmail = require("./gmail/sendEmail");
const executeSlackSendMessage = require("./slack/sendMessage");
const executeSlackSendDm = require("./slack/sendDm");
const executeGitHubCreateIssue = require("./github/createIssue");
const executeGitHubAddComment = require("./github/addComment");
const executeCapitalizeText = require("./formatter/capitalizeText");
const executeFormatDate = require("./formatter/formatDate");
const executeExtractRegex = require("./formatter/extractRegex");
const textTools = require("./formatter/textTools");
const executeCalculate = require("./math/calculate");
const { percentage, formatNumber } = require("./math/numbers");
const { addTime, dateDifference, convertTimezone } = require("./dates/dateTools");
const { lookup, jsonValue } = require("./data/dataTools");
const executeDiscordSendMessage = require("./discord/sendMessage");

/**
 * Worker Integration Registry
 * Maps `${provider}:${action}` keys to execution handler functions.
 * Connected apps (Gmail, Slack, GitHub), then tools that need no account.
 */
const integrationRegistry = {
  "gmail:send_email": executeGmailSendEmail,
  "slack:send_message": executeSlackSendMessage,
  "slack:send_dm": executeSlackSendDm,
  "github:create_issue": executeGitHubCreateIssue,
  "github:add_comment": executeGitHubAddComment,
  "formatter:capitalize_text": executeCapitalizeText,
  "formatter:format_date": executeFormatDate,
  "formatter:extract_regex": executeExtractRegex,
  "formatter:replace_text": textTools.replaceText,
  "formatter:split_text": textTools.splitText,
  "formatter:shorten_text": textTools.shortenText,
  "formatter:clean_text": textTools.cleanText,
  "formatter:default_value": textTools.defaultValue,
  "formatter:find_in_text": textTools.findInText,
  "math:calculate": executeCalculate,
  "math:percentage": percentage,
  "math:format_number": formatNumber,
  "dates:add_time": addTime,
  "dates:date_difference": dateDifference,
  "dates:convert_timezone": convertTimezone,
  "data:lookup": lookup,
  "data:json_value": jsonValue,
  "discord:send_message": executeDiscordSendMessage,
};

/**
 * Resolves an integration execution handler for a given provider and action
 * @param {string} provider - Integration provider ID (e.g. 'gmail')
 * @param {string} action - Action ID (e.g. 'send_email')
 * @returns {Function | null} Integration handler function or null if not registered
 */
function getIntegrationHandler(provider, action) {
  const key = `${provider}:${action}`;
  return integrationRegistry[key] || null;
}

module.exports = {
  integrationRegistry,
  getIntegrationHandler,
};
