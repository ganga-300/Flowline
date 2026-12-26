// A template shown with example data: what starts it, and what each step does with it.
// Pure data (relative imports with extensions) so it can be unit-tested.
import { triggerProviders } from "../../integrations/triggers.js";

// One example value per {{path}} the templates insert.
const EXAMPLES = {
  "trigger.issue.number": "42",
  "trigger.issue.title": "Login button broken on Safari",
  "trigger.issue.user.login": "alice",
  "trigger.issue.html_url": "github.com/octo/storefront/issues/42",
  "trigger.repository.full_name": "octo/storefront",
  "trigger.email.subject": "Can't download my invoice",
  "trigger.email.from": "sam@example.com",
  "trigger.email.date": "Mon, 9:14 AM",
  "trigger.email.body": "The button does nothing when I click it.",
  "trigger.message.user_name": "Priya",
  "trigger.message.channel_name": "support",
  "trigger.message.text": "Can someone look at order 1182?",
  "trigger.name": "ada lovelace",
  "trigger.email": "ada@example.com",
  "trigger.subject": "Demo request",
  "trigger.message": "I'd like to see how it works.",
  "steps.step-1.output.result": "Ada Lovelace",
};

/** "New issue #{{trigger.issue.number}}" -> [{ text: "New issue #" }, { text: "42", isData: true }] */
function fillExample(template) {
  return String(template || "")
    .split(/(\{\{.+?\}\})/)
    .filter(Boolean)
    .map((part) => {
      const path = part.match(/^\{\{(.+?)\}\}$/)?.[1].trim();
      return path ? { text: EXAMPLES[path] ?? path, isData: true } : { text: part };
    });
}

/** { trigger: { app, title }, steps: [{ id, app, title, fields: [{ key, parts }] }] } */
export function templatePreview(template) {
  const { trigger, steps } = template.build();
  const { provider, event } = trigger.config;
  return {
    trigger: { app: provider, title: triggerProviders.find((p) => p.id === provider)?.events.find((e) => e.id === event)?.name },
    steps: steps.map((s) => ({
      id: s.id,
      app: s.config.provider,
      title: s.name,
      fields: Object.entries(s.config.config).filter(([key]) => key !== "mode").map(([key, value]) => ({ key, parts: fillExample(value) })),
    })),
  };
}
