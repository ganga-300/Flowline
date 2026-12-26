"use client";

import { Field, Input, Select, Textarea } from "@/components/ui";
import { getIntegrationAction } from "@/integrations";
import { ActionIntegrationSelector } from "@/integrations/ActionIntegrationSelector";
import { HTTP_METHODS, jsonBodyProblem, methodHasBody } from "@/lib/httpRequest";

/** Setup tab for an app action (or a custom HTTP request). */
export function ActionSetup({ draft, updateDraft, sampleData, previousSteps }) {
  const config = draft.config || {};
  const setConfig = (patch) => updateDraft({ config: { ...config, ...patch } });
  // An HTTP request has no provider but has a url (even an empty one); a new step has neither.
  const isHttp = !config.provider && config.url !== undefined;
  const method = config.method || "POST";
  const hasBody = methodHasBody(method);

  // Name the step after its action until the user types their own name.
  const autoName = (c) => (c.provider ? getIntegrationAction(c.provider, c.action)?.name : c.url !== undefined ? "HTTP request" : null);
  const changeConfig = (newConfig) => {
    const usingAutoName = !draft.name || draft.name === "Choose an app" || draft.name === autoName(config);
    const name = usingAutoName ? autoName(newConfig) || draft.name : draft.name;
    updateDraft({ config: newConfig, name });
  };

  return (
    <div className="space-y-5">
      <Field label="Step name" hint="Shown on the canvas and in run history.">
        <Input value={draft.name || ""} placeholder="Named after the action you pick" onChange={(e) => updateDraft({ name: e.target.value })} />
      </Field>

      <ActionIntegrationSelector
        config={config}
        sampleData={sampleData}
        steps={previousSteps}
        onChange={changeConfig}
      />

      {isHttp && (
        <>
          <div id="stage-configure" className="grid scroll-mt-4 grid-cols-[110px_1fr] gap-2">
            <Field label="Method">
              <Select value={method} onChange={(e) => setConfig({ method: e.target.value })}>
                {HTTP_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </Select>
            </Field>
            <Field label="URL" hint={hasBody ? "Use {{trigger.field}} to insert data; values are URL-encoded." : "A GET request sends no body. Add data to the URL instead, e.g. ?name={{trigger.name}}; values are URL-encoded."}>
              <Input type="url" placeholder={hasBody ? "https://api.example.com/hook" : "https://api.example.com/items?id=42"} value={config.url || ""} onChange={(e) => setConfig({ url: e.target.value })} className="font-mono text-[13px]" />
            </Field>
          </div>
          {hasBody && (
            <Field
              label={method === "DELETE" ? "Body (JSON, optional)" : "Body (JSON)"}
              error={jsonBodyProblem(config.body)}
              hint={<>Insert data inside string values, e.g. &quot;{"{{trigger.issue.title}}"}&quot;. Error responses (4xx/5xx) fail the step.</>}
            >
              <Textarea
                rows={6}
                placeholder={'{\n  "event": "new issue"\n}'}
                value={config.body || ""}
                onChange={(e) => setConfig({ body: e.target.value })}
                className="font-mono text-[13px]"
              />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
