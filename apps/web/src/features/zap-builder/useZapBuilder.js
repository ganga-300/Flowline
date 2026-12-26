"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authFetch } from "@/lib/api";
import { getPlaceholderSample } from "@/integrations/triggerVariables";
import { validateZapForPublish } from "@/lib/zapValidation";
import { toZapPayload, fromSavedZap } from "@/lib/zapForm";
import { buildSampleStepContext } from "@/integrations/stepOutputs";
import { getIntegrationAction } from "@/integrations";
import * as tree from "@/lib/stepTree";
import { saveBuilderDraft, consumeBuilderDraft, clearBuilderDraft, applyConnectionToDraft } from "@/lib/builderDraft";
import { getTemplate } from "@/features/templates/templates";
import { createAutosaver } from "@/lib/autosave";
import { createDraftStore } from "@/lib/draftStore";
import { onConnection } from "@/lib/connectTab";
import { createStep } from "./stepTypes";

const PROVIDER_NAMES = { gmail: "Gmail", slack: "Slack", github: "GitHub" };

// A new Flow starts with no trigger app picked: the user chooses, nothing is preselected.
const initialTrigger = () => ({ type: "WEBHOOK", config: {}, isConfigured: false });
const initialSteps = () => [createStep("ACTION", "step-1")];

// Ids for new steps; they become the step's ref ({{steps.<id>...}}) when the Flow is saved.
let idCounter = 0;
const newId = () => `step-${Date.now().toString(36)}${(idCounter++).toString(36)}`;

// The drawer edits a copy; Paths keep their own copy of each path's name and rule.
const copyForDraft = (step) => ({
  ...step,
  config: { ...step.config },
  ...(step.paths && { paths: step.paths.map((p) => ({ ...p, condition: p.condition && { ...p.condition } })) }),
});

/**
 * All builder state and actions. Used by /zaps/new and /zaps/[id]/edit (zapId set = editing).
 * steps is a tree (Paths, Loop): see lib/stepTree.js.
 * panel: { target: "trigger" | "step", stepId?, tab: "setup" | "test" } and draft hold the
 * drawer's unsaved copy of what's being edited.
 */
export function useZapBuilder(zapId) {
  const router = useRouter();
  const [isLoadingZap, setIsLoadingZap] = useState(Boolean(zapId));
  const [zapName, setZapName] = useState("Untitled Flow");
  const [trigger, setTrigger] = useState(initialTrigger);
  const [steps, setSteps] = useState(initialSteps);

  const [panel, setPanel] = useState(null);
  const [draft, setDraft] = useState(null);
  // The drawer's copy as it was when opened, so just opening a step isn't an unsaved change.
  const [panelOrigin, setPanelOrigin] = useState(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [askName, setAskName] = useState(false); // "Name your Flow" before the first publish
  const [published, setPublished] = useState(null); // the Flow just created (success dialog)
  const [loadError, setLoadError] = useState(null); // { notFound, message } when editing fails to load
  const [error, setErrorMessage] = useState(null);
  // "connect" when the error came back from connecting an app (OAuth), so it isn't shown as a publish failure.
  const [errorKind, setErrorKind] = useState(null);
  const setError = useCallback((message, kind = null) => {
    setErrorMessage(message);
    setErrorKind(message ? kind : null);
  }, []);
  const [notice, setNotice] = useState(null);
  // What was last loaded or published, to tell whether there are unsaved changes.
  const [baseline, setBaseline] = useState(null);
  const leavingRef = useRef(false); // set once published or discarded: nothing more is saved

  // The autosaved draft on the server: { id, webhookToken? }, null until the first change.
  const [savedDraft, setSavedDraft] = useState(null);
  const [saveState, setSaveState] = useState("idle"); // idle | pending | saving | saved | error
  const [draftStore] = useState(() =>
    createDraftStore({
      fetchApi: authFetch,
      zapId,
      onChange: setSavedDraft,
      // A reload, or the browser's history, comes back to this draft.
      // (Not if the save finished after leaving the builder.)
      onCreated: (d) => {
        if (!zapId && window.location.pathname === "/flows/new") window.history.replaceState(null, "", `/flows/new?draft=${d.id}`);
      },
    })
  );
  const [autosaver] = useState(() => createAutosaver({ save: draftStore.save, onState: setSaveState }));

  // Same shape as the payload the worker receives, so {{trigger.*}} paths match real runs.
  const [sampleData, setSampleData] = useState(() => getPlaceholderSample("webhook", "catch_hook"));
  const [sampleStatus, setSampleStatus] = useState(null); // { tone, message }
  const [isFetchingSample, setIsFetchingSample] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [isTesting, setIsTesting] = useState(false);

  // On load: restore the draft saved before an OAuth redirect (?connected=...), or load the Flow,
  // or start a new Flow from a template (?template=<id>; unknown ids start empty).
  const [restoreDone, setRestoreDone] = useState(false);
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const connected = urlParams.get("connected");
    const connectionIdParam = urlParams.get("connectionId");
    const errorParam = urlParams.get("error");
    const draftParam = zapId ? null : urlParams.get("draft");
    const isOAuthReturn = Boolean((connected && connectionIdParam) || errorParam);

    // Only a return from OAuth restores a saved draft, and only into the same Flow.
    let restored = isOAuthReturn ? consumeBuilderDraft() : null;
    if (restored && (restored.editingZapId || null) !== zapId) restored = null;
    if (restored && connected && connectionIdParam) {
      restored = applyConnectionToDraft(restored, connected, connectionIdParam);
    }
    // A restored draft wins over the template it may have started from.
    const template = !zapId && !restored && !draftParam ? getTemplate(urlParams.get("template")) : null;
    const fromTemplate = template ? template.build() : null;

    queueMicrotask(() => {
      if (restored) {
        if (restored.zapName) setZapName(restored.zapName);
        if (restored.trigger) setTrigger(restored.trigger);
        if (Array.isArray(restored.steps)) setSteps(restored.steps);
        if (restored.sampleData) setSampleData(restored.sampleData);
        if (restored.savedDraft) draftStore.set(restored.savedDraft);
        if (restored.panelDraft && restored.activePanel) {
          setDraft(restored.panelDraft);
          setPanel(restored.activePanel);
          setPanelOrigin(restored.panelOrigin ?? null);
        }
        // What was saved before the redirect, so unsaved changes are still detected (and
        // leaving still warns) after coming back from connecting an account.
        setBaseline(restored.baseline ?? (zapId ? "" : snapshot("Untitled Flow", initialTrigger(), initialSteps())));
      }
      if (connected && connectionIdParam) {
        setNotice(`${PROVIDER_NAMES[connected] || "Account"} connected.`);
      } else if (errorParam) {
        setError(errorParam, "connect");
      }
      if (fromTemplate) {
        const { zapName: name, trigger: t, steps: s } = fromTemplate;
        setZapName(name);
        setTrigger(t);
        setSteps(s);
        setSampleData(getPlaceholderSample(t.config?.provider, t.config?.event));
        if (!connected && !errorParam) {
          setNotice(`Started from the "${template.title}" template. Finish the steps marked Needs setup.`);
        }
      }
      if (restored || (!zapId && !draftParam)) {
        setIsLoadingZap(false);
        setRestoreDone(true);
        // The starting point (empty or the template) is the baseline, so leaving untouched doesn't warn.
        if (!restored) {
          setBaseline(fromTemplate
            ? snapshot(fromTemplate.zapName, fromTemplate.trigger, fromTemplate.steps)
            : snapshot("Untitled Flow", initialTrigger(), initialSteps()));
        }
      }
    });

    if (isOAuthReturn) {
      window.history.replaceState({}, document.title, window.location.pathname + (draftParam ? `?draft=${encodeURIComponent(draftParam)}` : ""));
    }

    // Puts a saved draft on the canvas.
    const applyDraft = (saved) => {
      const { trigger: t, steps: s } = saved.data;
      draftStore.set({ id: saved.id, webhookToken: saved.webhookToken });
      setZapName(saved.name);
      setTrigger(t);
      setSteps(s);
      setSampleData(getPlaceholderSample(t.config?.provider || "webhook", t.config?.event || "catch_hook", t.config?.repo));
      setSaveState("saved");
    };
    const failed = (err) =>
      setLoadError({
        notFound: err.status === 404 || err.status === 400,
        isDraft: Boolean(draftParam),
        message: err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message,
      });

    if (draftParam && !restored) {
      authFetch(`/drafts/${encodeURIComponent(draftParam)}`)
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.draft) throw Object.assign(new Error(data.error || `Could not load this draft (${res.status})`), { status: res.status });
          applyDraft(data.draft);
          setBaseline(snapshot("Untitled Flow", initialTrigger(), initialSteps()));
        })
        .catch(failed)
        .finally(() => {
          setIsLoadingZap(false);
          setRestoreDone(true);
        });
    }

    if (zapId && !restored) {
      // Unpublished edits from last time, if any. Failing to load them doesn't block editing.
      const draftRequest = authFetch(`/drafts/for/${zapId}`)
        .then(async (res) => (res.ok ? (await res.json()).draft : null))
        .catch(() => null);
      authFetch(`/zaps/${zapId}`)
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.zap) {
            throw Object.assign(new Error(data.error || `Could not load this Flow (${res.status})`), { status: res.status });
          }
          const loaded = fromSavedZap(data.zap);
          setZapName(loaded.zapName);
          setTrigger(loaded.trigger);
          setSteps(loaded.steps);
          setSampleData(getPlaceholderSample(loaded.trigger.config?.provider, loaded.trigger.config?.event, loaded.trigger.config?.repo));
          setBaseline(snapshot(loaded.zapName, loaded.trigger, loaded.steps));
          const edits = await draftRequest;
          if (edits) {
            applyDraft(edits);
            setNotice("Picked up your unpublished changes.");
          }
        })
        .catch(failed)
        .finally(() => {
          setIsLoadingZap(false);
          setRestoreDone(true);
        });
    }
  }, [zapId, setError, draftStore]);

  // Keep the in-progress Flow in sessionStorage so the full-page OAuth redirect
  // started by "Connect account" doesn't wipe it. Starts only after the restore check above.
  useEffect(() => {
    if (!restoreDone) return;
    if (published || loadError) return;
    saveBuilderDraft({ editingZapId: zapId, zapName, trigger, steps, activePanel: panel, panelDraft: draft, panelOrigin, sampleData, baseline, savedDraft });
  }, [restoreDone, zapId, zapName, trigger, steps, panel, draft, panelOrigin, sampleData, baseline, published, loadError, savedDraft]);

  // ── Drawer ──
  const openTrigger = useCallback(() => {
    const copy = { ...trigger, config: { ...trigger.config } };
    setDraft(copy);
    setPanelOrigin(JSON.stringify(copy));
    setPanel({ target: "trigger", tab: "setup" });
    setError(null);
    setTestResult(null);
    setSampleStatus(null);
  }, [trigger, setError]);

  const openStep = useCallback((step) => {
    const copy = copyForDraft(step);
    setDraft(copy);
    setPanelOrigin(JSON.stringify(copy));
    setPanel({ target: "step", stepId: step.id, tab: "setup" });
    setError(null);
    setTestResult(null);
  }, [setError]);

  const closePanel = useCallback(() => {
    setPanel(null);
    setDraft(null);
    setPanelOrigin(null);
  }, []);

  const setTab = useCallback((tab) => setPanel((p) => (p ? { ...p, tab } : p)), []);

  /** Merge into the drawer draft: updateDraft({ name }) or updateDraft({ config: {...} }). */
  const updateDraft = useCallback((patch) => setDraft((d) => (d ? { ...d, ...patch } : d)), []);
  const updateDraftConfig = useCallback((patch) => setDraft((d) => (d ? { ...d, config: { ...d.config, ...patch } } : d)), []);

  // Apply the drawer's draft to the trigger or step it belongs to.
  const commitDraft = useCallback(() => {
    const next = withDrawer({ trigger, steps }, panel, draft);
    if (next.trigger !== trigger) setTrigger(next.trigger);
    if (next.steps !== steps) setSteps(next.steps);
    return next;
  }, [draft, panel, trigger, steps]);

  const savePanel = useCallback(() => {
    commitDraft();
    closePanel();
  }, [commitDraft, closePanel]);

  // ── Steps ──
  /** Adds a step to a list (where: tree.ROOT, a path or a loop body) and opens it. */
  const addStep = useCallback((type, where, index) => {
    const step = createStep(type, newId());
    setSteps((prev) => tree.insertStep(prev, where, index, step));
    const copy = copyForDraft(step);
    setDraft(copy);
    setPanelOrigin(JSON.stringify(copy));
    setPanel({ target: "step", stepId: step.id, tab: "setup" });
    setTestResult(null);
  }, []);

  const removeStep = useCallback((id) => {
    setSteps((prev) => tree.removeStep(prev, id));
    // Close the drawer if it shows this step or something inside it.
    const open = panel?.stepId;
    if (open && (open === id || !tree.findStep(tree.removeStep(steps, id), open))) closePanel();
  }, [panel, steps, closePanel]);

  const duplicateStep = useCallback((id) => {
    setSteps((prev) => tree.duplicateStep(prev, id, newId).steps);
  }, []);

  const moveStep = useCallback((id, delta) => setSteps((prev) => tree.moveStep(prev, id, delta)), []);

  const renameStep = useCallback((id, name) => {
    setSteps((prev) => tree.updateStep(prev, id, (s) => ({ ...s, name })));
  }, []);

  /** Path edits made on the canvas: add a path, or update one (name/rule) of a Paths step. */
  const addPath = useCallback((stepId) => {
    setSteps((prev) => tree.updateStep(prev, stepId, (s) => {
      const paths = s.paths || [];
      const path = tree.newPath(paths, newId);
      // New paths go before "Otherwise", which is checked last.
      const otherwise = paths.findIndex((p) => !p.condition);
      const next = [...paths];
      next.splice(otherwise === -1 ? next.length : otherwise, 0, path);
      return { ...s, paths: next };
    }));
  }, []);

  /**
   * Steps whose data the open step can use: earlier steps, numbered as on the canvas; the
   * Loop it is inside is marked so the picker offers the current item.
   */
  const previousStepsFor = useCallback((id) => {
    const numbers = tree.stepNumbers(steps);
    const enclosingLoop = tree.enclosingLoopId(steps, id);
    return tree.stepsBefore(steps, id).map((s) => ({
      ...s,
      number: numbers.get(s.id),
      ...(s.id === enclosingLoop && { isCurrentLoop: true, loopSample: loopSampleFor(s, sampleData) }),
    }));
  }, [steps, sampleData]);

  // ── Testing ──
  // quiet: the test tab listening for the first webhook request; only a result shows.
  const fetchSample = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) {
      setIsFetchingSample(true);
      setSampleStatus(null);
    }
    try {
      const provider = draft?.config?.provider || "webhook";
      if (provider === "webhook") {
        // Webhooks: the last request this URL actually received, published or still a draft.
        const path = draft?.webhookToken ? `/zaps/test-step/sample/${draft.id}` : savedDraft?.webhookToken ? `/drafts/${savedDraft.id}/sample` : null;
        if (!path) return;
        const res = await authFetch(path);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Couldn't load the last request");
        if (data.sample) {
          setSampleData(data.sample);
          const when = data.receivedAt ? new Date(data.receivedAt).toLocaleString() : null;
          setSampleStatus({ tone: "success", message: `Showing the last request this Flow received${when ? ` (${when})` : ""}.` });
        } else if (!quiet) {
          setSampleStatus({ tone: "info", message: "No requests yet. Send a request to the webhook URL; it shows up here by itself." });
        }
        return;
      }
      const res = await authFetch("/zaps/test-step/fetch-sample", {
        method: "POST",
        body: JSON.stringify({
          provider,
          event: draft?.config?.event,
          config: draft?.config || {},
          connectionId: draft?.config?.connectionId || draft?.connectionId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || "Couldn't load a sample");
      if (data.sample) {
        setSampleData(data.sample);
        setSampleStatus({ tone: "success", message: `Loaded a real record from ${PROVIDER_NAMES[provider] || provider}.` });
      }
    } catch (err) {
      if (quiet) return;
      setSampleStatus({ tone: "danger", message: err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message });
    } finally {
      if (!quiet) setIsFetchingSample(false);
    }
  }, [draft, savedDraft]);

  const testStep = useCallback(async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const previous = previousStepsFor(panel?.stepId);
      const loop = previous.find((s) => s.isCurrentLoop);
      const res = await authFetch("/zaps/test-step", {
        method: "POST",
        body: JSON.stringify({
          step: draft,
          sampleContext: {
            trigger: sampleData,
            steps: buildSampleStepContext(previous),
            ...(loop && { loopItem: loop.loopSample ?? null }),
          },
        }),
      });
      const data = await res.json().catch(() => ({ status: "ERROR", error: `Server returned ${res.status}` }));
      setTestResult(data);
    } catch (err) {
      setTestResult({ status: "ERROR", error: err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message, output: null });
    } finally {
      setIsTesting(false);
    }
  }, [draft, sampleData, panel, previousStepsFor]);

  // ── Publish ──
  /**
   * Checks the Flow, asks for a name the first time (when it's still "Untitled Flow"), then
   * saves it. name: the name chosen in that prompt.
   */
  const publish = useCallback(async ({ name } = {}) => {
    setError(null);
    // An open drawer's changes are included, as if "Save step" was pressed.
    const current = commitDraft();
    const validationError = validateZapForPublish(current, { getAction: getIntegrationAction });
    if (validationError) {
      setError(validationError);
      return;
    }
    const finalName = (name ?? zapName).trim();
    if (!zapId && name === undefined && (!finalName || finalName === "Untitled Flow")) {
      closePanel();
      setAskName(true);
      return;
    }
    setAskName(false);
    if (name !== undefined) setZapName(finalName);
    setIsPublishing(true);
    // No draft save may land after publishing: it would bring the draft back.
    await autosaver.stop();
    try {
      const draftId = draftStore.get()?.id;
      const payload = {
        ...toZapPayload({ zapName: finalName, trigger: current.trigger, steps: current.steps }),
        ...(!zapId && draftId && { draftId }), // publishing it keeps its webhook URL
      };
      const res = await authFetch(zapId ? `/zaps/${zapId}` : "/zaps", {
        method: zapId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server responded with status ${res.status}`);
      clearBuilderDraft();
      setBaseline(snapshot(finalName, current.trigger, current.steps));
      leavingRef.current = true;
      draftStore.set(null);
      setSaveState("idle");
      closePanel();
      // A new Flow shows what happens next (its webhook URL, when it runs); edits go back.
      if (zapId || !data.zap) router.push("/dashboard");
      else setPublished(data.zap);
    } catch (err) {
      setError(err instanceof TypeError ? "Can't reach the Flowline server right now." : err.message || "Couldn't save this Flow.");
      autosaver.resume();
      autosaver.push({ zapName: finalName, trigger: current.trigger, steps: current.steps });
    } finally {
      setIsPublishing(false);
    }
  }, [commitDraft, closePanel, zapId, zapName, router, setError, autosaver, draftStore]);

  // ── Autosave ──
  const isDirty = useMemo(
    () =>
      baseline !== null &&
      (snapshot(zapName, trigger, steps) !== baseline || Boolean(panel && draft && JSON.stringify(draft) !== panelOrigin)),
    [baseline, panel, draft, panelOrigin, zapName, trigger, steps]
  );
  // A webhook trigger needs its draft saved to have a URL to show, even with nothing changed yet.
  const needsWebhookUrl = !zapId && !savedDraft && panel?.target === "trigger" && draft?.config?.provider === "webhook";
  const lastSavedRef = useRef(null); // text of what was last handed to the autosaver
  useEffect(() => {
    if (!restoreDone || isPublishing || published || loadError || leavingRef.current) return;
    if (!isDirty && !savedDraft && !needsWebhookUrl) return;
    const drawerChanged = panel && draft && JSON.stringify(draft) !== panelOrigin;
    const value = { zapName, ...(drawerChanged ? withDrawer({ trigger, steps }, panel, draft) : { trigger, steps }) };
    const text = JSON.stringify(value);
    // Opening an existing draft isn't a change to save.
    if (lastSavedRef.current === null && savedDraft && !drawerChanged) {
      lastSavedRef.current = text;
      return;
    }
    if (text === lastSavedRef.current) return;
    lastSavedRef.current = text;
    autosaver.push(value);
  }, [autosaver, restoreDone, isPublishing, published, loadError, isDirty, needsWebhookUrl, savedDraft, zapName, trigger, steps, panel, draft, panelOrigin]);

  // Leaving (another tab, closing, navigating): save what's still waiting right away.
  useEffect(() => {
    const flush = () => !leavingRef.current && autosaver.flush({ closing: true });
    const onHide = () => document.visibilityState === "hidden" && flush();
    const warn = (e) => {
      // Only when the draft couldn't be saved: then leaving really loses work.
      if (leavingRef.current || saveState !== "error") return;
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", warn);
    };
  }, [autosaver, saveState]);

  // Leaving for another page of the app (e.g. the logo) saves right away too.
  useEffect(
    () => () => {
      if (!leavingRef.current) autosaver.flush();
    },
    [autosaver]
  );

  /** Saves what's waiting. -> true if everything on screen is saved. */
  const saveNow = useCallback(async () => {
    await autosaver.flush();
    return !autosaver.hasUnsaved();
  }, [autosaver]);

  /** Deletes the draft and goes back to the published version, or to the dashboard. */
  const discardDraft = useCallback(async () => {
    await autosaver.stop();
    try {
      if (draftStore.get()) {
        const res = await authFetch(`/drafts/${draftStore.get().id}`, { method: "DELETE" });
        if (!res.ok) throw new Error();
      }
    } catch {
      autosaver.resume();
      setError("Couldn't discard the draft. Check your connection and try again.");
      return false;
    }
    leavingRef.current = true;
    clearBuilderDraft();
    if (zapId) window.location.reload();
    else router.push("/dashboard");
    return true;
  }, [autosaver, draftStore, router, zapId, setError]);

  // ── Accounts connected in another tab ──
  useEffect(
    () =>
      onConnection(({ provider, connectionId, error: failure, startedHere }) => {
        if (failure) {
          if (startedHere) setError(failure, "connect");
          return;
        }
        if (!provider || !connectionId) return;
        const attach = (state) => applyConnectionToDraft(state, provider, connectionId);
        // Whatever uses this app and has no account yet gets it; the open step does when the
        // connect button was pressed in it.
        setTrigger((t) => attach({ trigger: t }).trigger);
        setSteps((s) => attach({ steps: s }).steps);
        if (!startedHere) return;
        setDraft((d) => attach({ panelDraft: d }).panelDraft);
        setError(null);
        setNotice(`${PROVIDER_NAMES[provider] || "Account"} connected.`);
      }),
    [setError]
  );

  return {
    zapId, isEditing: Boolean(zapId), isLoadingZap, isDirty,
    zapName, setZapName, trigger, steps,
    panel, draft, openTrigger, openStep, closePanel, setTab, updateDraft, updateDraftConfig, savePanel,
    addStep, removeStep, duplicateStep, moveStep, renameStep, addPath, previousStepsFor,
    restoreSteps: setSteps, // undo a delete
    sampleData, setSampleData, sampleStatus, isFetchingSample, fetchSample,
    testResult, isTesting, testStep,
    publish, isPublishing, error, errorKind, setError, notice, setNotice,
    askName, setAskName, published, loadError,
    saveState, saveNow, discardDraft, hasDraft: Boolean(savedDraft),
    // Published triggers have their own; a new Flow's comes with its draft.
    webhookToken: draft?.webhookToken || trigger.webhookToken || savedDraft?.webhookToken || null,
  };
}

/** The Flow with the open drawer's edits applied, as "Save step" would. */
function withDrawer({ trigger, steps }, panel, draft) {
  if (!draft || !panel) return { trigger, steps };
  if (panel.target === "trigger") return { trigger: { ...draft, isConfigured: true }, steps };
  // Containers keep the steps drawn on the canvas; the drawer only edits their settings
  // (and, for Paths, each path's name and rule).
  const nextSteps = tree.updateStep(steps, panel.stepId, (current) => ({
    ...draft,
    isConfigured: true,
    ...(current.type === "LOOP" && { steps: current.steps || [] }),
    ...(draft.paths && {
      paths: draft.paths.map((p) => ({ ...p, steps: current.paths?.find((c) => c.id === p.id)?.steps || [] })),
    }),
  }));
  return { trigger, steps: nextSteps };
}

// Comparable text of what would be saved (ignores the drawer and test state).
function snapshot(zapName, trigger, steps) {
  return JSON.stringify({ zapName, trigger, steps });
}

/** One sample item of the Loop's list, from the trigger sample, for the picker and tests. */
function loopSampleFor(loop, sampleData) {
  const list = tree.resolvePath({ trigger: sampleData }, (loop.config?.arrayPath || "").trim());
  if (Array.isArray(list)) return list[0];
  return list;
}
