import { checkWhilePicking } from "../model/edgePicking";
import { convertPreview, featuresToBuild, featuresWithDraft, pickingPreview, previewFeatures, previewOf } from "../model/document";
import { resolveVariables } from "../model/variables";
import { useStore } from "../model/store";
import { keepInBrowser, keepProblem, OTHER_TAB, STORAGE_KEY, VERSIONS_KEY, type Kept } from "../model/browserKeep";

import { activeFeatures, activeStudioId, keepIdOf, type VersionCompare } from "../model/store";
import { setCurrentScope, setMeasuredScope } from "../model/expr";
import { measuredScopeFor, NO_MEASURED } from "../model/measuredVariable";
import { studiosOf } from "../model/studios";
import { editRollback } from "../model/finalPreview";
import { noteShownDraft } from "../model/shownDraft";
import type { RebuildResult, StudioInput } from "./protocol";
import type { JuraCADDocument } from "../model/types";
import { configurationsInUse } from "../assembly/configured";
import { KernelClient } from "./client";
import { keepContextParts } from "../app/assemblyFeatureState";
import { compareStudioInputs, configuredStudioInputs, featureForEngine, featuresForEngine, withContexts } from "./buildInput";

let client: KernelClient | null = null;

export function getKernel(): KernelClient {
  if (!client) throw new Error("The geometry engine hasn't started yet.");
  return client;
}

/** What to build right now: every Part Studio, with the feature being edited swapped into the one on show. */
function currentStudios(): StudioInput[] {
  const s = useStore.getState();
  const here = activeStudioId(s);
  const editingIn = s.editing ? here : null;
  return [...studiosOf(s.history.present).map((st) => ({ ...st, features: featuresForEngine(st.features) })).map((st) => {
    // Editing a feature with "Final" off: the studio rolled back to just after it (see finalPreview.ts).
    const bar = st.id === here ? editRollback(st.features, s.editing, s.rollbackTo, s.showFinal) : null;
    const preview = st.id === here && bar !== s.rollbackTo;
    return withContexts(s.history.present, {
    id: st.id,
    ...(preview ? { preview: true } : {}),
    features: checkWhilePicking(convertPreview(
      // Picking parts or faces for the open feature: shown as they were before it (see pickingPreview).
      pickingPreview(st.id === here && bar
        ? featuresToBuild(st.id === editingIn ? previewFeatures(st.features) : st.features, st.id === editingIn ? featureForEngine(previewOf(s.editing?.draft ?? null)) : null, bar)
        : st.id === editingIn
          ? featuresWithDraft(previewFeatures(st.features), featureForEngine(previewOf(s.editing?.draft ?? null)))
          : st.features, st.id === editingIn ? s.editing?.draft ?? null : null),
      st.id === editingIn ? s.editing?.draft ?? null : null,
    ), st.id === editingIn ? s.editing?.draft ?? null : null),
  });
  }), ...configuredStudios(s.history.present), ...versionStudios(s.versionCompare)];
}

/** Old versions being compared: their Part Studios, built alongside (see compareStudioInputs). */
let versionCache: { docs: Record<string, JuraCADDocument>; list: StudioInput[] } | null = null;
function versionStudios(c: VersionCompare | null): StudioInput[] {
  if (!c) return [];
  if (versionCache?.docs === c.docs) return versionCache.list;
  const list = Object.entries(c.docs).flatMap(([id, doc]) => compareStudioInputs(id, doc));
  setCurrentScope(resolveVariables(useStore.getState().history.present.variables).values);
  versionCache = { docs: c.docs, list };
  return list;
}

/** Part Studios that assemblies show in another configuration, built again in it ("<studio>@<configuration>"). */
let configuredCache: { doc: JuraCADDocument; list: StudioInput[] } | null = null;
function configuredStudios(doc: JuraCADDocument): StudioInput[] {
  if (configuredCache?.doc === doc) return configuredCache.list;
  const list = configuredStudioInputs(doc);
  configuredCache = { doc, list };
  return list;
}

/** What decides the configured builds (so a rebuild happens when it changes). */
function configuredKey(doc: JuraCADDocument): string {
  const used = configurationsInUse(doc);
  return used.length ? JSON.stringify([used, doc.configurations, doc.activeConfiguration]) : "";
}

/**
 * Starts the geometry worker and keeps it in sync with the document:
 * every change (including typing in an open feature dialog) triggers a rebuild,
 * and the document is saved to browser storage.
 */
export function connectKernel(): () => void {
  const store = useStore.getState();
  // The engine stopped part-way through (worker died or OpenCascade crashed): the design lives here, so it's safe.
  const onStopped = (reason: string) => {
    if (client !== kernel) return;
    useStore.getState().setRebuildBusy(false);
    useStore.getState().setKernelStatus("stopped", reason);
  };
  client = new KernelClient(onStopped);
  let kernel = client;

  const rebuild = () => {
    useStore.getState().setRebuildBusy(true);
    const doc = useStore.getState().history.present;
    const studios = currentStudios();
    // The open feature as sent, and whether it's in what's built for the studio on show (see shownDraft.ts).
    const sent = useStore.getState().editing?.draft ?? null;
    const here = activeStudioId(useStore.getState());
    const sentIn = !!sent && !!studios.find((st) => st.id === here)?.features.some((f) => f.id === sent.id && !f.suppressed);
    kernel.requestRebuild(studios, resolveVariables(doc.variables).values, doc.partNames ?? {}, (result) => {
      const s = useStore.getState();
      if (result instanceof Error) {
        s.setRebuildBusy(false);
        if (!kernel.stopped) s.showToast(result.message, "error");
        return;
      }
      noteShownDraft(sent, sentIn && !(sent && result.featureErrors?.[sent.id]));
      s.setRebuildResult(result.parts, result.featureErrors, result.durationMs, result.rebuilt, result.studioOrder, result.sketchLinks, result.featureWarnings, result.featureNotes, result.followed, result.curves);
      // Edit in context: the other assembly parts shown in each Part Studio (kept apart from the studio's own parts).
      keepContextParts(result.contextParts, result.contextRebuilt, result.studioOrder);
      // Where each Move / copy's triad goes (kept the same object while nothing changed, so nothing redraws).
      // (Only the Part Studios rebuilt are in the result: the others' are kept.)
      const was = useStore.getState().transformCentres;
      const centres = { ...was, ...(result.transformCentres ?? {}) };
      if (JSON.stringify(centres) !== JSON.stringify(was)) useStore.setState({ transformCentres: centres });
      // Frames' path pieces from part edges and curves (the dialog's corners); kept the same object while nothing changed.
      if (result.framePaths) {
        const had = useStore.getState().framePaths;
        const paths = { ...had, ...result.framePaths };
        if (JSON.stringify(paths) !== JSON.stringify(had)) useStore.setState({ framePaths: paths });
      }
      // Measured variables: their values now (the dialogs and open sketches can use their names).
      keepMeasuredValues(result.measuredValues);
      refreshCandidates();
    });
  };

  /**
   * The sketch open for editing: ask the engine what else it can snap to
   * (other sketches, every part's edges). Worked out from what's already
   * built, so opening or closing a sketch never rebuilds anything.
   */
  const refreshCandidates = () => {
    const s = useStore.getState();
    const draft = s.editing?.draft;
    const studio = activeStudioId(s);
    if (!draft || draft.type !== "sketch" || !draft.sketch?.plane || !studio) {
      if (s.sketchCandidates) s.setSketchCandidates(null);
      return;
    }
    const held = s.sketchCandidates?.id === draft.id && s.sketchCandidates.studioId === studio ? s.sketchCandidates : null;
    kernel.sketchCandidates(studio, draft.id, held?.version).then(
      (r) => {
        const now = useStore.getState();
        if (!r || now.editing?.draft.id !== draft.id) return;
        if (r.list) now.setSketchCandidates({ id: draft.id, studioId: studio, version: r.version, list: r.list });
      },
      () => undefined,
    );
  };

  const whenReady = (k: KernelClient) =>
    k.ready.then(
      () => {
        if (client !== k) return;
        useStore.getState().setKernelStatus("ready");
        rebuild();
      },
      (e: Error) => {
        if (client === k) useStore.getState().setKernelStatus("failed", e.message);
      },
    );
  whenReady(kernel);
  // "Restart the geometry engine": a fresh worker, then everything rebuilt from the design (nothing is lost).
  restarter = () => {
    kernel.terminate();
    useStore.getState().setKernelStatus("loading");
    useStore.getState().setSketchCandidates(null);
    client = new KernelClient(onStopped);
    kernel = client;
    whenReady(kernel);
  };

  let lastFeatures = useStore.getState().history.present.features;
  let lastVariables = useStore.getState().history.present.variables;
  let lastPartNames = useStore.getState().history.present.partNames;
  let lastStudios = useStore.getState().history.present.partStudios;
  let lastContexts = useStore.getState().history.present.contexts;
  let lastAssemblies = useStore.getState().history.present.assemblies;
  let lastDraft = useStore.getState().editing?.draft ?? null;
  let lastDoc = useStore.getState().history.present;
  /** What this tab last wrote to browser storage (null: write the design and its versions again next time). */
  let kept: Kept | null = null;
  // Another tab wrote its design (or versions) over this one's: write both again on this design's next change
  // (not at once, or two open tabs would keep overwriting each other), and say so meanwhile.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY && e.key !== VERSIONS_KEY && e.key !== null) return;
    kept = null;
    if (useStore.getState().storageProblem !== OTHER_TAB) useStore.setState({ storageProblem: OTHER_TAB });
  };
  globalThis.addEventListener?.("storage", onStorage);
  let lastRollback = useStore.getState().rollbackTo;
  let lastFinal = useStore.getState().showFinal;
  let lastConfigured = configuredKey(useStore.getState().history.present);
  let lastCompared = useStore.getState().versionCompare?.docs;

  const unsubscribe = useStore.subscribe((s) => {
    const draft = s.editing?.draft ?? null;
    if (
      s.history.present.features !== lastFeatures ||
      draft !== lastDraft ||
      s.rollbackTo !== lastRollback ||
      // ("Final" ticked or not only matters while a feature is being edited.)
      (s.showFinal !== lastFinal && s.editing?.mode === "edit") ||
      s.history.present.variables !== lastVariables ||
      s.history.present.partNames !== lastPartNames ||
      s.history.present.partStudios !== lastStudios ||
      s.history.present.contexts !== lastContexts ||
      // (A context's assembly or part deleted: its parts stop showing.)
      (!!s.history.present.contexts?.length && s.history.present.assemblies !== lastAssemblies) ||
      configuredKey(s.history.present) !== lastConfigured ||
      s.versionCompare?.docs !== lastCompared
    ) {
      lastCompared = s.versionCompare?.docs;
      lastConfigured = configuredKey(s.history.present);
      lastStudios = s.history.present.partStudios;
      lastContexts = s.history.present.contexts;
      lastAssemblies = s.history.present.assemblies;
      lastPartNames = s.history.present.partNames;
      lastFeatures = s.history.present.features;
      lastVariables = s.history.present.variables;
      lastDraft = draft;
      lastRollback = s.rollbackTo;
      lastFinal = s.showFinal;
      if (s.kernelStatus === "ready") rebuild();
    }
    // An old version open to look at is never kept as the design: the current one (waiting in the stash) is.
    const keep = s.versionView?.stash.present ?? s.history.present;
    if (keep !== lastDoc) {
      lastDoc = keep;
      const storage = globalThis.localStorage;
      if (!storage) return;
      const r = keepInBrowser(storage, keep, keepIdOf(keep), kept);
      kept = r.kept;
      const problem = keepProblem(r, !!keep.versions?.length);
      const was = useStore.getState().storageProblem;
      if (problem !== was) {
        useStore.setState({ storageProblem: problem });
        // Said when it starts (or changes); the top bar keeps saying it until it's fixed.
        if (problem) useStore.getState().showToast(problem, "error");
        else if (was) useStore.getState().showToast("Your design is kept in this browser again.", "success");
      }
    }
  });

  return () => {
    unsubscribe();
    globalThis.removeEventListener?.("storage", onStorage);
    kernel.terminate();
    client = null;
    restarter = null;
  };
}

let restarter: (() => void) | null = null;

/** Start the geometry engine again after it stopped (see EngineStatus); the design is rebuilt from scratch. */
export function restartKernel(): void {
  restarter?.();
}

/** A build's measured variables into the store (the same object while nothing changed). */
function keepMeasuredValues(values: RebuildResult["measuredValues"]): void {
  const had = useStore.getState().measuredValues;
  const now = values && Object.keys(values).length ? values : NO_MEASURED;
  if (JSON.stringify(now) !== JSON.stringify(had)) useStore.setState({ measuredValues: now });
}

/**
 * The app's expression scope gets the measured variables of the Part Studio on show only — and, while a feature is
 * open, only those above it (a new one goes at the end): so a box or dimension never takes a name it can't use.
 */
let lastMeasuredScope = "{}";
function refreshMeasuredScope(): void {
  const s = useStore.getState();
  const scope = s.measuredValues === NO_MEASURED ? {} : measuredScopeFor(activeFeatures(s), s.measuredValues, s.editing?.draft.id ?? null);
  const text = JSON.stringify(scope);
  if (text === lastMeasuredScope) return;
  lastMeasuredScope = text;
  setMeasuredScope(scope);
}
useStore.subscribe((now, before) => {
  if (now.measuredValues !== before.measuredValues || now.activeTab !== before.activeTab || now.history.present !== before.history.present || now.editing?.draft.id !== before.editing?.draft.id) refreshMeasuredScope();
});
