/**
 * Which AI models a Flow may use, and how big a request may be. AI steps run on the operator's
 * OpenRouter key, so a step must not be able to pick any model (some cost dollars per call) or
 * send unbounded prompts. Used by the worker and by the builder's Test button.
 *
 * AI_ALLOWED_MODELS (comma-separated) adds models to the default list.
 */
const DEFAULT_AI_MODEL = "meta-llama/llama-3.1-8b-instruct:free";
const MAX_PROMPT_CHARS = 8000;
const MAX_OUTPUT_TOKENS = 512;

function allowedAiModels(env = process.env) {
  const extra = (env.AI_ALLOWED_MODELS || "").split(",").map((m) => m.trim()).filter(Boolean);
  return [...new Set([DEFAULT_AI_MODEL, ...extra])];
}

/**
 * The OpenRouter request body for a step's prompt. Throws a user-facing error for a model that
 * isn't allowed or a prompt that's too long (after inserting data), instead of silently changing it.
 */
function aiRequestBody(config = {}, prompt = "", env = process.env) {
  const model = config.model || DEFAULT_AI_MODEL;
  const allowed = allowedAiModels(env);
  if (!allowed.includes(model)) {
    throw new Error(`The AI model "${model}" isn't available. Use one of: ${allowed.join(", ")}.`);
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new Error(`The AI prompt is too long (${prompt.length} characters after inserting data; the limit is ${MAX_PROMPT_CHARS}).`);
  }
  return { model, messages: [{ role: "user", content: prompt }], max_tokens: MAX_OUTPUT_TOKENS };
}

module.exports = { aiRequestBody, allowedAiModels, DEFAULT_AI_MODEL, MAX_PROMPT_CHARS, MAX_OUTPUT_TOKENS };
