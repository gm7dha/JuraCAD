import { isSimplifyLevel } from "./simplify";
import { isImportUnit } from "./importScale";
import { parseVariableFillet } from "./variableFillet";
import { parseNamedViews } from "./namedViews";
import { parseDisplayStates } from "./displayStates";
import { parsePick } from "../geometry/topoRef";
import { parseWrapDef } from "./wrap";
import { newMeasuredDef, parseMeasuredDef } from "./measuredVariable";
import { parseVertexPick } from "../geometry/vertexRef";
import { parseMoveFace } from "./moveFace";
import { parseLineRef } from "./patternRefs";
import { FASTENER_KINDS, FASTENER_SIZES, type FastenerKind } from "./fasteners";
import { parsePlane, parseSketchData } from "../sketch/validate";
import { isMorePlaneMode } from "../sketch/planeTypes";
import { defaultAxis } from "../sketch/axis";
import { emptySketch } from "../sketch/types";
import { FEATURE_DEFS, defaultParams, isSolidFeature } from "./features";
import { parseConfigurations } from "./configurations";
import { parseVariables } from "./variables";
import { parseAppearance } from "./colours";
import { parseFinishes } from "./finishes";
import { parseFaceAppearance, parsePartSpools } from "./faceColours";
import { parseMaterials } from "./materials";
import { parsePartProperties } from "../assembly/properties";
import { parseAssemblies } from "../assembly/assembly";
import { isAssemblyFeature, parseContexts, parseFeatureParts } from "../assembly/featureParse";
import { parseDrawings } from "../drawing/drawing";
import { newCurveDef, parseCurveDef } from "./curves";
import { parseSweepControl, withoutSweepPicking } from "./sweepOptions";
import { parseFrameDef, parseGusset, parseTrimFrame } from "./frame";
import type { Assembly, BoundaryCurve, Feature, FeatureType, GeomPick, ImportedFile, LoftCurve, LoftDef, LoftEnd, LoftProfile, MateConnectorDef, Operation, JuraCADDocument, PartStudio, PlaneOptions } from "./types";
import { allFeatures, MAIN_STUDIO } from "./studios";
import { parseHiddenDatums } from "./visibility";
import { parseVersions } from "./versions";
import { parseLibraryInserts } from "../library/parse";
import { NEW_DRAFT, parseDraftDef } from "./draftDef";
import type { AreaPick } from "../sketch/areas";

/**
 * Pure functions for changing a document. They never modify their input;
 * they return a new document, which makes undo/redo trivial.
 */

export function emptyDocument(name = "Untitled part"): JuraCADDocument {
  // "partsmith" is the saved-file format id from the app's old name; it stays so files open in every version.
  return { format: "partsmith", version: 1, name, features: [] };
}

let idCounter = 0;
/** A short, unique, permanent ID. */
export function newId(prefix = "f"): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}

/** Next free automatic name, e.g. "Box 3" when "Box 1" and "Box 2" exist. */
export function nextFeatureName(doc: JuraCADDocument, type: FeatureType): string {
  const prefix = FEATURE_DEFS[type].namePrefix;
  const used = new Set(doc.features.map((f) => f.name));
  let n = 1;
  while (used.has(`${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
}

/** Saved sketch-area picks: a point inside each, and (newer files) its size. Anything else is dropped. */
function parseAreaPicks(raw: unknown): AreaPick[] {
  return Array.isArray(raw)
    ? raw
        .filter(
          (p): p is (number | string)[] =>
            Array.isArray(p) &&
            p.length >= 2 &&
            p.length <= 100_000 &&
            [p[0], p[1], ...(p.length >= 3 ? [p[2]] : [])].every((x) => typeof x === "number" && Number.isFinite(x)) &&
            p.slice(3).every((x) => typeof x === "string" && /^.{1,200}[+-]$/.test(x)),
        )
        .map((p): AreaPick => {
          const [x, y, size] = p as number[];
          // The size (and signature) only count with a real size; otherwise just the point, as older files had.
          return p.length >= 3 && size > 0 ? [x, y, size, ...(p.slice(3) as string[])] : [x, y];
        })
    : [];
}

/** Features that make no part (sketches, curves, planes, mate connectors, measured variables): they don't make Add the usual choice. */
const NO_PART_TYPES: ReadonlySet<FeatureType> = new Set<FeatureType>(["sketch", "curve", "plane", "mateConnector", "variable"]);

/** Whether anything before makes a part, so a new solid feature starts on Add (as in Onshape); else New. */
export function hasPartBefore(features: Feature[]): boolean {
  return features.some((f) => !f.suppressed && !NO_PART_TYPES.has(f.type));
}

export function createFeature(doc: JuraCADDocument, type: FeatureType, operation?: Operation): Feature {
  const feature: Feature = {
    id: newId(),
    name: nextFeatureName(doc, type),
    type,
    // The first solid has nothing to add to, so it must be a new part.
    operation: operation ?? "new",
    suppressed: false,
    params: defaultParams(type, doc.units === "in" ? "in" : "mm"),
  };
  if (type === "sketch") feature.sketch = { plane: null, data: emptySketch() };
  if (type === "extrude" || type === "revolve") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    const sketch = sketches[sketches.length - 1];
    feature.sketchRef = sketch?.id;
    if (type === "extrude") feature.extrude = { end: "blind", flip: false };
    else feature.revolve = { axis: sketch?.sketch ? defaultAxis(sketch.sketch.data) : "vertical", flip: false };
    // Like Onshape: the first solid is a new part, later extrudes add to it.
    const hasSolid = hasPartBefore(doc.features);
    feature.operation = operation ?? (hasSolid ? "add" : "new");
    // Pieces that don't touch become separate parts (as in Onshape); Intersect works on every part it reaches.
    feature.apart = true;
    feature.intersectAll = true;
  }
  if (type === "sweep" || type === "loft") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    const hasSolid = hasPartBefore(doc.features);
    feature.operation = operation ?? (hasSolid ? "add" : "new");
    if (type === "sweep") {
      feature.apart = true;
      feature.intersectAll = true;
      feature.sketchRef = sketches[sketches.length - 1]?.id;
      feature.pathRef = sketches[sketches.length - 2]?.id;
    } else {
      feature.sections = sketches.slice(-2).map((f) => f.id);
      // As Onshape: Add/Remove/Intersect work on every part the loft reaches, separate pieces are separate parts.
      feature.apart = true;
      feature.intersectAll = true;
    }
  }
  if (type === "text") {
    const hasSolid = hasPartBefore(doc.features);
    feature.operation = operation ?? (hasSolid ? "add" : "new");
    feature.text = { value: "JuraCAD", plane: { kind: "default", name: "Top" }, bold: false, flip: false };
  }
  if (type === "split") feature.splitDef = { plane: { kind: "default", name: "Right" }, keep: "both", picking: "part" };
  if (type === "sheetMetal") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.sketchRef = sketches[sketches.length - 1]?.id;
    feature.operation = "new";
  }
  if (type === "flange" || type === "hem" || type === "cornerBreak") feature.picks = [];
  // New hems are Onshape's: a straight hem folded flat, its length from the outside of the fold.
  if (type === "hem") feature.hemDef = { kind: "straight", flattened: true };
  if (type === "bend" || type === "jog") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.sketchRef = sketches[sketches.length - 1]?.id;
    feature.operation = "add";
  }
  if (type === "tab") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.sketchRef = sketches[sketches.length - 1]?.id;
    feature.operation = "add";
  }
  if (type === "rib") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.sketchRef = sketches[sketches.length - 1]?.id;
    feature.operation = "add";
  }
  if (type === "thicken" || type === "moveFace" || type === "deleteFace" || type === "modifyFillet" || type === "thread" || type === "fullRound" || type === "wrap" || type === "fill" || type === "enclose" || type === "offsetSurface") feature.picks = [];
  if (type === "extendSurface") feature.picks = [];
  if (type === "ruled") {
    feature.picks = [];
    feature.neutral = { kind: "default", name: "Top" };
  }
  if (type === "fill" || type === "enclose" || type === "offsetSurface" || type === "extendSurface" || type === "ruled") feature.operation = "new";
  if (type === "wrap") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.sketchRef = sketches[sketches.length - 1]?.id;
    feature.operation = "add";
    // New wraps are Onshape's exact Wrap (older ones, with no `wrap`, build as before).
    feature.wrap = {};
  }
  // New Move faces are Onshape's Offset type (curved faces too); older ones have no moveFace and build as before.
  if (type === "moveFace") feature.moveFace = { mode: "offset" };
  if (type === "replaceFace") {
    feature.picks = [];
    feature.replaceDef = { target: null, picking: "faces" };
  }
  if (type === "draft") {
    feature.picks = [];
    feature.neutral = { kind: "default", name: "Top" };
    feature.draftDef = { ...NEW_DRAFT };
  }
  if (type === "deletePart") feature.deleteParts = [];
  if (type === "composite") feature.compositeParts = [];
  if (type === "frame") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    const last = sketches[sketches.length - 1];
    feature.operation = "new";
    feature.frame = { paths: last ? [{ sketch: last.id }] : [], profile: { kind: "extrusion", size: "2020" } };
  }
  if (type === "trimFrame") feature.trimFrame = { parts: [], picking: "members" };
  if (type === "gusset") {
    feature.operation = "new";
    feature.gusset = { parts: [] };
  }
  if (type === "simplify") {
    feature.simplifyParts = [];
    feature.simplify = "normal";
  }
  if (type === "fastener") feature.fastener = { kind: "bolt", size: "M6", threaded: false };
  if (type === "boolean") feature.booleanDef = { op: "union", targets: [], tools: [], keepTools: false, picking: "targets" };
  if (type === "plane") feature.planeDef = { mode: "offset", ref: { kind: "default", name: "Top" }, axis: "u" };
  // A mate connector starts at the origin, on Top, until something is clicked.
  if (type === "curve") feature.curve = newCurveDef("helix");
  if (type === "boundary") {
    feature.boundary = { u: [], v: [], picking: "u" };
    feature.operation = "new";
  }
  if (type === "faceBlend") {
    feature.picks = [];
    feature.blend = { side2: [], picking: "side1" };
    feature.operation = "new";
  }
  if (type === "variable") feature.measured = newMeasuredDef([...(doc.variables ?? []).map((v) => v.name), ...allFeatures(doc).flatMap((f) => (f.measured ? [f.measured.name] : []))]);
  if (type === "mateConnector") feature.connector = { at: { p: [0, 0, 0] }, plane: { kind: "default", name: "Top" }, base: { origin: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] } };
  if (type === "transform") {
    feature.operation = "add";
    feature.transform = { axis: "z", about: "centre", copy: false };
  }
  if (type === "hole") {
    const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
    feature.operation = "remove";
    feature.hole = { sketchRef: sketches[sketches.length - 1]?.id, kind: "simple", standard: "M3", fit: "clearance", end: "throughAll", flip: false };
    // Drills every part it reaches (as in Onshape), not just the latest.
    feature.apart = true;
  }
  if (type === "mirror" || type === "linearPattern" || type === "circularPattern" || type === "curvePattern") {
    feature.operation = "add";
    const solids = doc.features.filter((f) => isSolidFeature(f.type) && !f.suppressed);
    const sources = solids.length ? [solids[solids.length - 1].id] : [];
    if (type === "mirror") feature.mirror = { sources, plane: { kind: "default", name: "Right" } };
    else feature.pattern = { sources, axis: type === "circularPattern" ? "z" : "x", flip: false };
    if (type === "curvePattern") {
      const sketches = doc.features.filter((f) => f.type === "sketch" && !f.suppressed);
      feature.pathRef = sketches[sketches.length - 1]?.id;
    }
  }
  if (type === "fillet" || type === "chamfer" || type === "shell") {
    feature.operation = "add";
    feature.picks = [];
  }
  return feature;
}

export function addFeature(doc: JuraCADDocument, feature: Feature): JuraCADDocument {
  return { ...doc, features: [...doc.features, feature] };
}

export function replaceFeature(doc: JuraCADDocument, feature: Feature): JuraCADDocument {
  if (!doc.features.some((f) => f.id === feature.id)) return doc;
  return { ...doc, features: doc.features.map((f) => (f.id === feature.id ? feature : f)) };
}

export function removeFeature(doc: JuraCADDocument, id: string): JuraCADDocument {
  return { ...doc, features: doc.features.filter((f) => f.id !== id) };
}

export function renameFeature(doc: JuraCADDocument, id: string, name: string): JuraCADDocument {
  const trimmed = name.trim();
  const f = doc.features.find((x) => x.id === id);
  if (!f || !trimmed) return doc;
  return replaceFeature(doc, { ...f, name: trimmed });
}

/** Put features in a folder of the feature list (or, with null, take them out). */
export function setFolder(doc: JuraCADDocument, ids: string[], folder: string | null): JuraCADDocument {
  const name = folder?.trim().slice(0, 60) || null;
  const set = new Set(ids);
  return {
    ...doc,
    features: doc.features.map((f) => {
      if (!set.has(f.id)) return f;
      const { folder: _old, ...rest } = f;
      return name ? { ...rest, folder: name } : rest;
    }),
  };
}

/** Rename a folder (every feature in it). */
export function renameFolder(doc: JuraCADDocument, from: string, to: string): JuraCADDocument {
  const name = to.trim().slice(0, 60);
  if (!name || name === from) return doc;
  return { ...doc, features: doc.features.map((f) => (f.folder === from ? { ...f, folder: name } : f)) };
}

/** A free folder name: "Folder 1", "Folder 2"… */
export function nextFolderName(features: readonly Feature[]): string {
  const used = new Set(features.map((f) => f.folder).filter(Boolean));
  let n = 1;
  while (used.has(`Folder ${n}`)) n++;
  return `Folder ${n}`;
}

export function setSuppressed(doc: JuraCADDocument, id: string, suppressed: boolean): JuraCADDocument {
  const f = doc.features.find((x) => x.id === id);
  if (!f) return doc;
  return replaceFeature(doc, { ...f, suppressed });
}

/** The feature list with an unsaved draft swapped in (or appended), for live preview. */
/**
 * What to build for a Part Studio rolled back to `rollbackTo` (Onshape's
 * rollback bar): the features up to and including it, plus a new feature being
 * made (it goes in at the rollback point). Null = everything.
 */
export function featuresToBuild(features: Feature[], draft: Feature | null, rollbackTo: string | null): Feature[] {
  const all = featuresWithDraft(features, draft);
  const at = rollbackTo ? features.findIndex((f) => f.id === rollbackTo) : -1;
  if (at < 0) return all;
  const kept = all.slice(0, at + 1);
  if (draft && !kept.some((f) => f.id === draft.id) && !features.some((f) => f.id === draft.id)) kept.push(draft);
  return kept;
}

/** Add a feature just after another (at the end if that one isn't there). */
export function insertFeatureAfter(doc: JuraCADDocument, feature: Feature, afterId: string | null): JuraCADDocument {
  const at = afterId ? doc.features.findIndex((f) => f.id === afterId) : -1;
  if (at < 0) return addFeature(doc, feature);
  return { ...doc, features: [...doc.features.slice(0, at + 1), feature, ...doc.features.slice(at + 1)] };
}

/**
 * A feature being edited, as previewed: a hole's modelled thread takes seconds
 * to cut, so the preview shows the plain hole and the thread is cut on Accept.
 */
export function previewOf(draft: Feature | null): Feature | null {
  if (!draft?.hole?.modelThread) return draft;
  const { modelThread: _m, ...hole } = draft.hole;
  return { ...draft, hole };
}

/** While a feature is being edited: every hole previewed without its modelled thread (so a drag doesn't re-cut them all). */
export function previewFeatures(features: Feature[]): Feature[] {
  return features.some((f) => f.hole?.modelThread) ? features.map((f) => previewOf(f)!) : features;
}

/**
 * While a "From a part" Sheet metal dialog is open (new or being edited), what
 * the engine builds: the features before it, then it checked but not applied
 * (`sheetConvertCheck`) — so the part on show, and clicked, is the part as it
 * was before it became a sheet (the features after it wait until it's done).
 */
export function convertPreview(features: Feature[], draft: Feature | null): Feature[] {
  if (draft?.type !== "sheetMetal" || !draft.sheetConvert) return features;
  const at = features.findIndex((f) => f.id === draft.id);
  if (at < 0) return features;
  return [...features.slice(0, at), { ...features[at], sheetConvertCheck: true }];
}

/**
 * Is the open feature picking whole parts or faces right now (a Composite part,
 * or a part/face pattern or face mirror whose parts/faces box is the active one)?
 * Then the parts are shown as they were before it (`pickingPreview`), so the real
 * parts are clicked — never the copies it makes — and a picked one can be clicked
 * again to leave it out.
 */
export function picksPartsBefore(draft: Feature | null): boolean {
  if (!draft) return false;
  if (draft.type === "composite") return true;
  if (draft.mergeScopePicking) return true;
  if (draft.pattern?.of && draft.pattern.picking === "items") return true;
  return draft.mirror?.of === "face" && draft.mirror.picking === "faces";
}

/** What the engine builds while `picksPartsBefore`: the features before the open one (it's left out). */
export function pickingPreview(features: Feature[], draft: Feature | null): Feature[] {
  if (!draft || !picksPartsBefore(draft)) return features;
  const at = features.findIndex((f) => f.id === draft.id);
  return at < 0 ? features : features.slice(0, at);
}

/** The open feature as saved: which box a click goes to (`pattern.picking`, `mirror.picking`) is never kept. */
export function withoutPicking(f: Feature): Feature {
  let out = f;
  if (out.pattern?.picking !== undefined) {
    const { picking: _p, ...pattern } = out.pattern;
    out = { ...out, pattern };
  }
  if (out.mirror?.picking !== undefined) {
    const { picking: _p, ...mirror } = out.mirror;
    out = { ...out, mirror };
  }
  if (out.edgesPicking !== undefined) {
    const { edgesPicking: _e, ...rest } = out;
    out = rest;
  }
  if (out.mergeScopePicking !== undefined) {
    const { mergeScopePicking: _m, ...rest } = out;
    out = rest;
  }
  if (out.curve?.picking !== undefined) {
    const { picking: _p, ...curve } = out.curve;
    out = { ...out, curve };
  }
  if (out.boundary?.picking !== undefined) {
    const { picking: _p, ...boundary } = out.boundary;
    out = { ...out, boundary };
  }
  if (out.blend?.picking !== undefined) {
    const { picking: _p, ...blend } = out.blend;
    out = { ...out, blend };
  }
  if (out.sweepControl?.picking !== undefined) out = withoutSweepPicking(out);
  // A sweep's "part edges" chosen with none clicked: no path yet.
  if (out.pathEdges && !out.pathEdges.length) {
    const { pathEdges: _e, ...rest } = out;
    out = rest;
  }
  if (out.loft?.picking !== undefined) {
    const { picking: _p, ...loft } = out.loft;
    if (Object.keys(loft).length) out = { ...out, loft };
    else {
      const { loft: _l, ...rest } = out;
      out = rest;
    }
  }
  return out;
}

/** Is this part made by the open feature itself (a copy it makes, or the composite)? */
export function madeByDraft(partId: string, draftId: string): boolean {
  return partId === draftId || partId.startsWith(`${draftId}~`);
}

export function featuresWithDraft(features: Feature[], draft: Feature | null): Feature[] {
  if (!draft) return features;
  return features.some((f) => f.id === draft.id)
    ? features.map((f) => (f.id === draft.id ? draft : f))
    : [...features, draft];
}

// ---------------------------------------------------------------------------
// Undo / redo history

export interface History {
  past: JuraCADDocument[];
  present: JuraCADDocument;
  future: JuraCADDocument[];
}

const HISTORY_LIMIT = 200;

export function historyOf(doc: JuraCADDocument): History {
  return { past: [], present: doc, future: [] };
}

/** Record a change. No-op when nothing actually changed (e.g. a dialog accepted without edits). */
export function commit(h: History, next: JuraCADDocument): History {
  if (next === h.present || JSON.stringify(next) === JSON.stringify(h.present)) return h;
  const past = [...h.past, h.present].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [] };
}

export function undo(h: History): History {
  if (h.past.length === 0) return h;
  const previous = h.past[h.past.length - 1];
  return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (h.future.length === 0) return h;
  const [next, ...rest] = h.future;
  return { past: [...h.past, h.present], present: next, future: rest };
}

/**
 * Give a part a name (an empty name goes back to "Part N"). Copies of it in
 * assemblies that still carry the old name ("Part 1 <2>") follow the new one.
 */
export function renamePart(doc: JuraCADDocument, partId: string, oldName: string, newName: string): JuraCADDocument {
  const name = newName.trim().slice(0, 80);
  const names = { ...(doc.partNames ?? {}) };
  if (name) names[partId] = name;
  else delete names[partId];
  const { partNames: _old, ...rest } = doc;
  const shown = name || oldName;
  const assemblies = doc.assemblies?.map((a) => ({
    ...a,
    instances: a.instances.map((i) => {
      if (i.partId !== partId) return i;
      const m = /^(.*) <(\d+)>$/.exec(i.name);
      return m && m[1] === oldName ? { ...i, name: `${shown} <${m[2]}>` } : i;
    }),
  }));
  return { ...rest, ...(Object.keys(names).length ? { partNames: names } : {}), ...(assemblies ? { assemblies } : {}) };
}

function parsePartNames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "string" && v.trim()) out[id] = v.trim().slice(0, 80);
  return out;
}

// ---------------------------------------------------------------------------
// Loading saved documents safely

function parseImportedFile(raw: unknown): ImportedFile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.format !== "step" && r.format !== "stl") return null;
  if (typeof r.data !== "string" || !r.data) return null;
  return {
    fileName: typeof r.fileName === "string" ? r.fileName : r.format === "step" ? "model.step" : "model.stl",
    format: r.format,
    data: r.data,
    units: r.units === "in" ? "in" : "mm",
    ...(typeof r.reducedFrom === "number" && Number.isInteger(r.reducedFrom) && r.reducedFrom > 0 ? { reducedFrom: r.reducedFrom } : {}),
    ...(r.format === "stl" && (r.from === "3mf" || r.from === "obj") ? { from: r.from } : {}),
    ...(r.format === "stl" && r.from === "3mf" && typeof r.unitMm === "number" && Number.isFinite(r.unitMm) && r.unitMm > 0 && r.unitMm !== 1 ? { unitMm: r.unitMm } : {}),
  };
}

/** A pattern's skipped copies: whole numbers from 2 up (1 is the original), each once, in order. */
function skipList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 2 && x <= 10000))].sort((a, b) => a - b);
}

const FEATURE_TYPES = new Set<string>(Object.keys(FEATURE_DEFS));
const OPERATIONS = new Set<string>(["new", "add", "remove", "intersect"]);

/** Check one Part Studio's features from untrusted JSON (ids must be unique across the document: `seen`). */
const TRANSFORM_MODES = new Set(["free", "xyz", "distance", "line", "rotate", "mates", "scale"]);
const TRANSFORM_PICKING = new Set(["part", "triad", "along", "line", "from", "to"]);

/** Three finite numbers, or null. */
function parseVec3(raw: unknown): [number, number, number] | null {
  return Array.isArray(raw) && raw.length === 3 && raw.every((n) => typeof n === "number" && Number.isFinite(n)) ? [raw[0], raw[1], raw[2]] : null;
}

/** A Move / copy frame (origin, X, Z; the directions not zero and not along each other), or null. */
function parseTransformFrame(raw: unknown): NonNullable<NonNullable<Feature["transform"]>["triad"]> | null {
  const f = (raw ?? {}) as Record<string, unknown>;
  const origin = parseVec3(f.origin);
  const x = parseVec3(f.x);
  const z = parseVec3(f.z);
  if (!origin || !x || !z) return null;
  const c = [x[1] * z[2] - x[2] * z[1], x[2] * z[0] - x[0] * z[2], x[0] * z[1] - x[1] * z[0]];
  return Math.hypot(c[0], c[1], c[2]) > 1e-9 ? { origin, x, z } : null;
}

/** A clicked point / line for a Plane feature or mate connector, or null when it's odd. */
export function parseGeomPick(raw: unknown): GeomPick | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  const p = parseVec3(g.p);
  if (!p) return null;
  const out: GeomPick = { p };
  const dir = parseVec3(g.dir);
  if (dir && Math.hypot(...dir) > 1e-12) out.dir = dir;
  const pick = parsePick(g.pick);
  if (pick) out.pick = pick;
  if (g.end === "a" || g.end === "b" || g.end === "mid") out.end = g.end;
  const sp = (g.sketchPoint ?? null) as Record<string, unknown> | null;
  if (sp && typeof sp.sketch === "string" && typeof sp.point === "string") out.sketchPoint = { sketch: sp.sketch, point: sp.point };
  const sl = parseLineRef(g.sketchLine);
  if (sl) out.sketchLine = sl;
  if (typeof g.connector === "string") out.connector = g.connector;
  if (g.axis === "x" || g.axis === "y" || g.axis === "z") out.axis = g.axis;
  if (typeof g.curve === "string") out.curve = g.curve;
  const vertex = parseVertexPick(g.vertex);
  if (vertex) out.vertex = vertex;
  return out;
}

/** The newer Plane types' choices (left out when missing, so older planes read exactly as before). */
function parsePlaneExtras(pd: Record<string, unknown>): Partial<PlaneOptions> {
  const out: Partial<PlaneOptions> = {};
  if (Array.isArray(pd.points)) {
    const points = pd.points.map(parseGeomPick).filter((x): x is GeomPick => x !== null);
    if (points.length) out.points = points;
  }
  const line = parseGeomPick(pd.line);
  if (line) out.line = line;
  if (typeof pd.position === "number" && Number.isFinite(pd.position)) out.position = Math.min(1, Math.max(0, pd.position));
  if (pd.flip === true) out.flip = true;
  return out;
}

const LOFT_ENDS = new Set(["normal", "tangent", "matchTangent", "matchCurvature", "profileTangent", "direction"]);

function parseLoftEnd(raw: unknown): LoftEnd | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.kind !== "string" || !LOFT_ENDS.has(e.kind)) return null;
  const out: LoftEnd = { kind: e.kind as LoftEnd["kind"] };
  if (typeof e.magnitude === "number" && Number.isFinite(e.magnitude) && e.magnitude > 0) out.magnitude = Math.min(10, e.magnitude);
  if (out.kind === "direction") {
    const towards = parseGeomPick(e.towards);
    if (!towards) return null;
    out.towards = towards;
  }
  return out;
}

function parseLoftCurve(raw: unknown): LoftCurve | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.sketch === "string") return { sketch: c.sketch };
  if (typeof c.curve === "string") return { curve: c.curve };
  if (Array.isArray(c.edges)) {
    const edges = c.edges.map(parsePick).filter((x): x is NonNullable<ReturnType<typeof parsePick>> => !!x && x.ref.kind === "edge");
    if (!edges.length) return null;
    return { edges, ...(c.continuity === "matchTangent" ? { continuity: "matchTangent" as const } : {}), ...(c.otherFace === true ? { otherFace: true } : {}) };
  }
  return null;
}

/** A loft's further choices (Onshape's Loft), or null when there are none to read. */
export function parseLoftDef(raw: unknown): LoftDef | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const out: LoftDef = {};
  if (Array.isArray(d.profiles)) {
    const profiles: LoftProfile[] = [];
    for (const r of d.profiles) {
      if (!r || typeof r !== "object") continue;
      const p = r as Record<string, unknown>;
      const turn = typeof p.turn === "number" && Number.isInteger(p.turn) ? { turn: p.turn } : {};
      if (typeof p.sketch === "string") {
        const areas = parseAreaPicks(p.areas);
        profiles.push({ sketch: p.sketch, ...(areas.length ? { areas } : {}), ...turn });
      } else if (p.face) {
        const face = parsePick(p.face);
        if (face && face.ref.kind === "face") profiles.push({ face, ...turn });
      } else if (p.point) {
        const point = parseGeomPick(p.point);
        if (point) profiles.push({ point });
      } else if (Array.isArray(p.edges)) {
        const edges = p.edges.map(parsePick).filter((x): x is NonNullable<ReturnType<typeof parsePick>> => !!x && x.ref.kind === "edge");
        if (edges.length) profiles.push({ edges });
      }
    }
    out.profiles = profiles;
  }
  const start = parseLoftEnd(d.start);
  if (start) out.start = start;
  const end = parseLoftEnd(d.end);
  if (end) out.end = end;
  const guide = parseLoftCurve(d.guide);
  if (guide) out.guide = guide;
  const path = parseLoftCurve(d.path);
  if (path) out.path = path;
  if (d.matchCorners === true) out.matchCorners = true;
  if (d.periodic === true) out.periodic = true;
  if (Array.isArray(d.moreGuides)) {
    const moreGuides = d.moreGuides.map(parseLoftCurve).filter((x): x is LoftCurve => x !== null);
    if (moreGuides.length) out.moreGuides = moreGuides;
  }
  if (Array.isArray(d.connections)) {
    const connections = d.connections.flatMap((c) => {
      const pts = c && typeof c === "object" && Array.isArray((c as Record<string, unknown>).points) ? ((c as Record<string, unknown>).points as unknown[]) : [];
      const points = pts.map(parseGeomPick).filter((x): x is GeomPick => x !== null);
      return points.length ? [{ points }] : [];
    });
    if (connections.length) out.connections = connections;
  }
  return Object.keys(out).length ? out : null;
}

const CONNECTOR_SPOTS = new Set(["start", "end", "middle", "clicked"]);

/** A Part Studio mate connector's settings, or null when they can't be read. */
function parseConnectorDef(raw: unknown): MateConnectorDef | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const base = parseTransformFrame(c.base);
  const at = parseGeomPick(c.at);
  if (!base || !at) return null;
  const a = (c.at ?? {}) as Record<string, unknown>;
  const spot = typeof a.spot === "string" && CONNECTOR_SPOTS.has(a.spot) ? (a.spot as MateConnectorDef["at"]["spot"]) : undefined;
  const point = parseVec3(a.point);
  const plane = c.plane ? parsePlane(c.plane) : null;
  return {
    at: { ...at, ...(spot ? { spot } : {}), ...(point ? { point } : {}) },
    ...(plane ? { plane } : {}),
    ...(typeof c.owner === "string" ? { owner: c.owner } : {}),
    ...(c.flipZ === true ? { flipZ: true } : {}),
    base,
  };
}

/** Move / copy's newer choices (each left out when missing or odd, so older designs read exactly as before). */
function parseTransformExtras(t: Record<string, unknown>): Partial<NonNullable<Feature["transform"]>> {
  const out: Partial<NonNullable<Feature["transform"]>> = {};
  if (typeof t.mode === "string" && TRANSFORM_MODES.has(t.mode) && t.mode !== "free") out.mode = t.mode as NonNullable<typeof out.mode>;
  const triad = parseTransformFrame(t.triad);
  if (triad) out.triad = triad;
  const along = (t.along ?? null) as Record<string, unknown> | null;
  if (along && (along.axis === "x" || along.axis === "y" || along.axis === "z")) out.along = { axis: along.axis };
  else if (along) {
    const dir = parseVec3(along.dir);
    const through = parseVec3(along.through);
    if (dir && through && Math.hypot(...dir) > 1e-9) out.along = { dir, through };
  }
  const line = (t.line ?? null) as Record<string, unknown> | null;
  const a = parseVec3(line?.a);
  const b = parseVec3(line?.b);
  if (a && b) out.line = { a, b };
  const from = parseTransformFrame(t.from);
  if (from) out.from = from;
  const to = parseTransformFrame(t.to);
  if (to) out.to = to;
  if (t.flip === true) out.flip = true;
  if (typeof t.fromConnector === "string") out.fromConnector = t.fromConnector;
  if (typeof t.toConnector === "string") out.toConnector = t.toConnector;
  if (typeof t.picking === "string" && TRANSFORM_PICKING.has(t.picking) && t.picking !== "part") out.picking = t.picking as NonNullable<typeof out.picking>;
  return out;
}

/** Features read from a file (or pasted); null when anything is off. `seen` collects their ids (a repeat = null). */
export function parseFeatures(list: unknown[], seen: Set<string>): Feature[] | null {
  const features: Feature[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") return null;
    const f = raw as Record<string, unknown>;
    if (typeof f.id !== "string" || seen.has(f.id)) return null;
    if (typeof f.name !== "string" || typeof f.type !== "string" || !FEATURE_TYPES.has(f.type)) return null;
    if (typeof f.operation !== "string" || !OPERATIONS.has(f.operation)) return null;
    if (!f.params || typeof f.params !== "object") return null;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(f.params as Record<string, unknown>)) {
      if (typeof v === "string") params[k] = v;
      else if (typeof v === "number") params[k] = String(v);
    }
    seen.add(f.id);
    const feature: Feature = {
      id: f.id,
      name: f.name,
      type: f.type as FeatureType,
      operation: f.operation === "add" || f.operation === "remove" || f.operation === "intersect" ? f.operation : "new",
      suppressed: f.suppressed === true,
      params: { ...defaultParams(f.type as FeatureType), ...params },
      ...(typeof f.folder === "string" && f.folder.trim() ? { folder: f.folder.trim().slice(0, 60) } : {}),
      // Shown or hidden with the eye (sketches and planes only; missing = automatic).
      ...((f.type === "sketch" || f.type === "plane" || f.type === "curve") && typeof f.visible === "boolean" ? { visible: f.visible } : {}),
    };
    if (feature.type === "sketch") {
      const sk = f.sketch as Record<string, unknown> | undefined;
      const data = parseSketchData(sk?.data);
      if (!data) return null;
      feature.sketch = { plane: sk?.plane === null ? null : parsePlane(sk?.plane), data };
    }
    if (feature.type === "extrude") {
      if (typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
      const ex = f.extrude as Record<string, unknown> | undefined;
      const upTo = parsePick(ex?.upTo);
      const ends = ["symmetric", "throughAll", "upToFace", "upToNext", "upToVertex", "upToPart"] as const;
      feature.extrude = {
        end: ends.find((e) => e === ex?.end) ?? "blind",
        flip: ex?.flip === true,
        ...(upTo ? { upTo } : {}),
        ...(ex?.upToEnd === "a" || ex?.upToEnd === "b" ? { upToEnd: ex.upToEnd } : {}),
        ...(ex?.second === true ? { second: true } : {}),
        ...(parseVertexPick(ex?.upToCorner) ? { upToCorner: parseVertexPick(ex?.upToCorner)! } : {}),
      };
      // A part's flat faces extruded instead of a sketch (missing = the sketch, as before).
      const exFaces = Array.isArray(ex?.faces) ? ex.faces.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null) : [];
      if (exFaces.length) feature.extrude.faces = exFaces;
    }
    const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    if (feature.type === "linearPattern" || feature.type === "circularPattern" || feature.type === "curvePattern") {
      const pt = f.pattern as Record<string, unknown> | undefined;
      const axis = pt?.axis === "y" || pt?.axis === "z" ? pt.axis : pt?.axis === "x" ? "x" : feature.type === "circularPattern" ? "z" : "x";
      const axis2 = pt?.axis2 === "x" || pt?.axis2 === "y" || pt?.axis2 === "z" ? pt.axis2 : undefined;
      feature.pattern = {
        sources: ids(pt?.sources),
        axis,
        flip: pt?.flip === true,
        ...(pt?.follow === true ? { follow: true } : {}),
        ...(feature.type === "linearPattern" && axis2 ? { axis2 } : {}),
        ...(feature.type === "linearPattern" && pt?.flip2 === true ? { flip2: true } : {}),
        ...(feature.type !== "curvePattern" && parsePick(pt?.along) ? { along: parsePick(pt?.along)! } : {}),
        ...(feature.type === "linearPattern" && parsePick(pt?.along2) ? { along2: parsePick(pt?.along2)! } : {}),
        ...(feature.type !== "curvePattern" && parseLineRef(pt?.line) ? { line: parseLineRef(pt?.line)! } : {}),
        ...(feature.type === "linearPattern" && parseLineRef(pt?.line2) ? { line2: parseLineRef(pt?.line2)! } : {}),
        ...(feature.type !== "curvePattern" && pt?.unset === true ? { unset: true } : {}),
        ...(skipList(pt?.skip).length ? { skip: skipList(pt?.skip) } : {}),
        ...(pt?.of === "part" || pt?.of === "face" ? { of: pt.of } : {}),
        ...(pt?.of === "part" ? { parts: ids(pt?.parts) } : {}),
      };
      if (feature.type === "curvePattern" && typeof f.pathRef === "string") feature.pathRef = f.pathRef;
    }
    if (feature.type === "mirror") {
      const mr = f.mirror as Record<string, unknown> | undefined;
      feature.mirror = {
        sources: ids(mr?.sources),
        plane: parsePlane(mr?.plane) ?? { kind: "default", name: "Right" },
        ...(parsePick(mr?.planePick) ? { planePick: parsePick(mr?.planePick)! } : {}),
        ...(parseLineRef(mr?.line) ? { line: parseLineRef(mr?.line)! } : {}),
        ...(mr?.unset === true ? { unset: true } : {}),
        ...(typeof mr?.part === "string" ? { part: mr.part } : {}),
        ...(mr?.join === true ? { join: true } : {}),
        ...(mr?.of === "face" && typeof mr?.part !== "string" ? { of: "face" as const } : {}),
      };
    }
    if (feature.type === "transform") {
      const t = (f.transform ?? {}) as Record<string, unknown>;
      feature.transform = {
        ...(typeof t.partId === "string" ? { partId: t.partId } : {}),
        axis: t.axis === "x" || t.axis === "y" ? t.axis : "z",
        about: t.about === "origin" ? "origin" : "centre",
        copy: t.copy === true,
        ...parseTransformExtras(t),
      };
      // Older designs turned about one chosen axis: that angle becomes the turn about that axis.
      if (typeof params.angle === "string" && params.rx === undefined && params.ry === undefined && params.rz === undefined) {
        feature.params[`r${feature.transform.axis}`] = params.angle;
      }
      delete feature.params.angle;
    }
    if (feature.type === "hole") {
      const h = (f.hole ?? {}) as Record<string, unknown>;
      feature.operation = "remove";
      feature.hole = {
        ...(typeof h.sketchRef === "string" ? { sketchRef: h.sketchRef } : {}),
        kind: h.kind === "counterbore" || h.kind === "countersink" ? h.kind : "simple",
        standard: typeof h.standard === "string" ? h.standard : "Custom",
        fit: h.fit === "tapped" ? "tapped" : "clearance",
        end: h.end === "blind" || h.end === "upToNext" ? h.end : "throughAll",
        flip: h.flip === true,
        ...(h.modelThread === true ? { modelThread: true } : {}),
        ...(h.bothWays === true ? { bothWays: true } : {}),
      };
    }
    if (feature.type === "sweep") {
      if (typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
      if (typeof f.pathRef === "string") feature.pathRef = f.pathRef;
      const c = parseSweepControl(f.sweepControl, parseGeomPick, parsePick);
      if (c) feature.sweepControl = c;
    }
    if (feature.type === "text") {
      const t = (f.text ?? {}) as Record<string, unknown>;
      feature.text = {
        value: typeof t.value === "string" ? t.value.slice(0, 500) : "",
        plane: t.plane === null ? null : parsePlane(t.plane) ?? { kind: "default", name: "Top" },
        bold: t.bold === true,
        flip: t.flip === true,
      };
      const face = parsePick(t.face);
      if (face && face.ref.kind === "face") feature.text.face = face;
    }
    if (feature.type === "split") {
      const sp = (f.splitDef ?? {}) as Record<string, unknown>;
      feature.splitDef = {
        ...(typeof sp.partId === "string" ? { partId: sp.partId } : {}),
        plane: parsePlane(sp.plane) ?? { kind: "default", name: "Right" },
        ...(typeof sp.toolPartId === "string" ? { toolPartId: sp.toolPartId } : {}),
        keep: sp.keep === "front" || sp.keep === "back" ? sp.keep : "both",
        picking: sp.picking === "plane" ? "plane" : sp.mode === "face" && (sp.picking === "faces" || sp.picking === "edges") ? sp.picking : "part",
        ...(sp.mode === "face" ? { mode: "face" as const } : {}),
        ...(sp.mode === "face" && (sp.tool === "sketch" || sp.tool === "edges") ? { tool: sp.tool } : {}),
      };
      if (feature.splitDef.mode === "face") {
        if (typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
        feature.picks = Array.isArray(f.picks) ? f.picks.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null) : [];
      }
    }
    if (feature.type === "modifyFillet") {
      const mf = (f.modifyFillet ?? {}) as Record<string, unknown>;
      const def = { ...(mf.remove === true ? { remove: true } : {}), ...(mf.noPropagate === true ? { noPropagate: true } : {}) };
      if (Object.keys(def).length) feature.modifyFillet = def;
    }
    if ((feature.type === "fillet" || feature.type === "chamfer") && f.allEdges === true) feature.allEdges = true;
    if (feature.type === "moveFace" && f.moveFace && typeof f.moveFace === "object") {
      const mv = parseMoveFace(f.moveFace);
      if (mv) feature.moveFace = mv;
    }
    if (feature.type === "fillet" && f.variableFillet) {
      const vf = parseVariableFillet(f.variableFillet);
      if (vf) feature.variableFillet = vf;
    }
    if (feature.type === "replaceFace") {
      const rd = (f.replaceDef ?? {}) as Record<string, unknown>;
      feature.replaceDef = { target: rd.target ? parsePlane(rd.target) ?? null : null, picking: rd.picking === "target" ? "target" : "faces" };
    }
    if ((feature.type === "rib" || feature.type === "sheetMetal" || feature.type === "tab" || feature.type === "wrap" || feature.type === "bend" || feature.type === "jog") && typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
    if ((feature.type === "sheetMetal" || feature.type === "flange" || feature.type === "hem" || feature.type === "bend" || feature.type === "jog") && f.flipSide === true) feature.flipSide = true;
    if ((feature.type === "bend" || feature.type === "jog") && f.keepOtherSide === true) feature.keepOtherSide = true;
    if ((feature.type === "flange" || feature.type === "hem") && f.mitreCorners === true) feature.mitreCorners = true;
    if (feature.type === "flange" && f.closeCorners === true) feature.closeCorners = true;
    if (feature.type === "flange" && (f.reliefShape === "round" || f.reliefShape === "tear")) feature.reliefShape = f.reliefShape;
    if (feature.type === "flange" && (f.cornerRelief === "round" || f.cornerRelief === "square")) feature.cornerRelief = f.cornerRelief;
    if (feature.type === "flange" && (f.flangePosition === "outside" || f.flangePosition === "inside")) feature.flangePosition = f.flangePosition;
    if (feature.type === "hem" && f.hemDef && typeof f.hemDef === "object") {
      const h = f.hemDef as Record<string, unknown>;
      feature.hemDef = { kind: h.kind === "rolled" ? "rolled" : "straight", ...(h.flattened === true ? { flattened: true } : {}), ...(h.alignment === "outer" ? { alignment: "outer" as const } : {}) };
    }
    if (feature.type === "tab" && f.tabSubtract === true) feature.tabSubtract = true;
    if ((feature.type === "rib" || feature.type === "thicken") && f.flipSide === true) feature.flipSide = true;
    if (feature.type === "thicken" && f.bothSides === true) feature.bothSides = true;
    if (feature.type === "cornerBreak" && f.breakStyle === "chamfer") feature.breakStyle = "chamfer";
    if (feature.type === "sheetMetal" && f.sheetConvert === true) feature.sheetConvert = true;
    if (feature.type === "deleteFace" && f.leaveOpen === true) feature.leaveOpen = true;
    if (feature.type === "fill" && f.continuity === "tangent") feature.continuity = "tangent";
    if (feature.type === "boundary") {
      const bd = (f.boundary ?? {}) as Record<string, unknown>;
      const curves = (list: unknown): BoundaryCurve[] =>
        (Array.isArray(list) ? list : []).flatMap((c: unknown): BoundaryCurve[] => {
          if (!c || typeof c !== "object") return [];
          const o = c as Record<string, unknown>;
          const match: Pick<BoundaryCurve, "match"> = o.match === "tangent" || o.match === "curvature" ? { match: o.match } : {};
          const edge = parsePick(o.edge);
          if (edge && edge.ref.kind === "edge") return [{ edge, ...match, ...(o.otherFace === true && match.match ? { otherFace: true } : {}) }];
          if (typeof o.curve === "string") return [{ curve: o.curve }];
          if (typeof o.sketch === "string") return [{ sketch: o.sketch }];
          return [];
        });
      feature.boundary = { u: curves(bd.u), v: curves(bd.v) };
    }
    if (feature.type === "faceBlend") {
      const fb = (f.blend ?? {}) as Record<string, unknown>;
      const side2 = Array.isArray(fb.side2) ? fb.side2.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null && p.ref.kind === "face") : [];
      feature.blend = { side2, ...(fb.flip1 === true ? { flip1: true } : {}), ...(fb.flip2 === true ? { flip2: true } : {}), ...(fb.noTrim === true ? { noTrim: true } : {}) };
    }
    if (feature.type === "extendSurface" && f.extendTo && typeof f.extendTo === "object") {
      const et = f.extendTo as Record<string, unknown>;
      const target = parsePick(et.target);
      if (et.mode === "face" || et.mode === "part") feature.extendTo = { mode: et.mode, ...(target ? { target } : {}) };
    }
    if (feature.type === "derived") {
      const dv = (f.derived ?? {}) as Record<string, unknown>;
      if (typeof dv.studioId === "string" && typeof dv.partId === "string") feature.derived = { studioId: dv.studioId, partId: dv.partId };
    }
    if (feature.type === "fastener") {
      const fa = (f.fastener ?? {}) as Record<string, unknown>;
      feature.fastener = {
        kind: FASTENER_KINDS.includes(fa.kind as FastenerKind) ? (fa.kind as FastenerKind) : "bolt",
        size: typeof fa.size === "string" && FASTENER_SIZES.some((s) => s.name === fa.size) ? fa.size : "M6",
        threaded: fa.threaded === true,
      };
    }
    if (feature.type === "simplify") {
      feature.simplifyParts = Array.isArray(f.simplifyParts) ? (f.simplifyParts as unknown[]).filter((x): x is string => typeof x === "string") : [];
      feature.simplify = isSimplifyLevel(f.simplify) ? f.simplify : "normal";
    }
    if (feature.type === "import" && isSimplifyLevel(f.simplify)) feature.simplify = f.simplify;
    if (feature.type === "composite") feature.compositeParts = ids(f.compositeParts);
    // Merge scope (Onshape's): only these parts are merged with / cut. Missing = Merge with all.
    if (Array.isArray(f.mergeScope)) feature.mergeScope = ids(f.mergeScope);
    if (feature.type === "frame") feature.frame = parseFrameDef(f.frame, parsePick) ?? { paths: [], profile: { kind: "extrusion", size: "2020" } };
    if (feature.type === "trimFrame") feature.trimFrame = parseTrimFrame(f.trimFrame, parsePlane);
    if (feature.type === "gusset") feature.gusset = parseGusset(f.gusset);
    if (feature.type === "deletePart") {
      feature.deleteParts = Array.isArray(f.deleteParts) ? (f.deleteParts as unknown[]).filter((x): x is string => typeof x === "string") : [];
    }
    if (feature.type === "boolean") {
      const b = (f.booleanDef ?? {}) as Record<string, unknown>;
      feature.booleanDef = {
        op: b.op === "subtract" || b.op === "intersect" ? b.op : "union",
        targets: ids(b.targets),
        tools: ids(b.tools),
        keepTools: b.keepTools === true,
        picking: b.picking === "tools" ? "tools" : "targets",
      };
    }
    if (feature.type === "plane") {
      const pd = (f.planeDef ?? {}) as Record<string, unknown>;
      const ref2 = parsePlane(pd.ref2);
      feature.planeDef = {
        mode: pd.mode === "angle" || pd.mode === "midplane" ? pd.mode : typeof pd.mode === "string" && isMorePlaneMode(pd.mode) ? pd.mode : "offset",
        ref: parsePlane(pd.ref) ?? { kind: "default", name: "Top" },
        ...(ref2 ? { ref2 } : {}),
        axis: pd.axis === "v" ? "v" : "u",
        ...parsePlaneExtras(pd),
      };
    }
    if (feature.type === "variable") {
      const m = parseMeasuredDef(f.measured);
      if (m) feature.measured = m;
    }
    if (feature.type === "mateConnector") {
      const c = parseConnectorDef(f.connector);
      if (c) feature.connector = c;
    }
    if (feature.type === "curve") {
      feature.curve = parseCurveDef(f.curve, { geom: parseGeomPick, pick: parsePick, plane: parsePlane }) ?? newCurveDef("helix");
      if (typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
      if (Array.isArray(f.picks)) feature.picks = f.picks.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null);
    }
    // A sweep's or curve pattern's path picked as part edges.
    if ((feature.type === "sweep" || feature.type === "curvePattern") && Array.isArray(f.pathEdges)) {
      const edges = f.pathEdges.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null && p.ref.kind === "edge");
      if (edges.length) feature.pathEdges = edges;
    }
    if (feature.type === "loft") feature.sections = Array.isArray(f.sections) ? f.sections.filter((x): x is string => typeof x === "string") : [];
    if (feature.type === "loft" && f.loftRuled === true) feature.loftRuled = true;
    if (feature.type === "loft") {
      const def = parseLoftDef(f.loft);
      if (def) feature.loft = def;
    }
    if (feature.type === "revolve") {
      if (typeof f.sketchRef === "string") feature.sketchRef = f.sketchRef;
      const rv = f.revolve as Record<string, unknown> | undefined;
      feature.revolve = { axis: typeof rv?.axis === "string" ? rv.axis : "vertical", flip: rv?.flip === true, ...(rv?.symmetric === true ? { symmetric: true } : {}), ...(rv?.second === true && rv?.symmetric !== true ? { second: true } : {}) };
    }
    if (feature.type === "import") {
      const im = parseImportedFile(f.import);
      if (!im) return null;
      feature.import = im;
      if (isImportUnit(f.importUnits)) feature.importUnits = f.importUnits;
    }
    if (feature.type === "draft" || feature.type === "ruled") feature.neutral = parsePlane(f.neutral) ?? { kind: "default", name: "Top" };
    if ((feature.type === "draft" || feature.type === "ruled") && f.flipSide === true) feature.flipSide = true;
    if (feature.type === "draft") {
      const dd = parseDraftDef(f.draftDef);
      if (dd) feature.draftDef = dd;
    }
    if (feature.type === "coil" && f.flipSide === true) feature.flipSide = true;
    if (feature.type === "shell" && f.hollow === true) feature.hollow = true;
    if ((feature.type === "shell" || feature.type === "chamfer") && f.flipSide === true) feature.flipSide = true;
    if (feature.type === "chamfer" && (f.chamferType === "twoDistances" || f.chamferType === "distanceAngle")) feature.chamferType = f.chamferType;
    if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep" || feature.type === "loft") && f.surface === true) feature.surface = true;
    // Onshape's Wrap (exact): its options, and the sketch areas it wraps. Older wraps have neither.
    if (feature.type === "wrap" && f.wrap && typeof f.wrap === "object") {
      const wd = parseWrapDef(f.wrap, parsePick);
      if (wd) feature.wrap = wd;
      const areas = parseAreaPicks(f.areas);
      if (areas.length) feature.areas = areas;
    }
    if (feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep") {
      // Picked sketch areas: a point inside each, and (newer files) its size. Anything else is dropped, leaving every closed shape.
      const areas = parseAreaPicks(f.areas);
      if (areas.length) feature.areas = areas;
    }
    if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep" || feature.type === "hole" || feature.type === "loft") && f.apart === true) feature.apart = true;
    if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep" || feature.type === "loft") && f.intersectAll === true) feature.intersectAll = true;
    if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep" || feature.type === "loft") && f.thin && typeof f.thin === "object" && f.surface !== true) {
      const th = f.thin as Record<string, unknown>;
      feature.thin = { ...(th.midPlane === true ? { midPlane: true } : {}), ...(th.flip === true ? { flip: true } : {}) };
    }
    if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep") && Array.isArray(f.moreAreas)) {
      const more = f.moreAreas.flatMap((m: unknown) => {
        if (!m || typeof m !== "object") return [];
        const { sketch, areas } = m as { sketch?: unknown; areas?: unknown };
        const picks = parseAreaPicks(areas);
        return typeof sketch === "string" && picks.length ? [{ sketch, areas: picks }] : [];
      });
      if (more.length) feature.moreAreas = more;
    }
    if (["fillet", "chamfer", "shell", "thicken", "draft", "moveFace", "replaceFace", "deleteFace", "modifyFillet", "thread", "flange", "hem", "fullRound", "wrap", "fill", "enclose", "offsetSurface", "extendSurface", "ruled", "cornerBreak", "faceBlend"].includes(feature.type) || (feature.type === "sheetMetal" && feature.sheetConvert) || feature.pattern?.of === "face" || feature.mirror?.of === "face") {
      feature.picks = Array.isArray(f.picks) ? f.picks.map(parsePick).filter((p): p is NonNullable<typeof p> => p !== null) : [];
    }
    features.push(feature);
  }
  return features;
}

/** Check untrusted JSON (e.g. from browser storage) and return a clean document, or null. */
/** Saved configurations, and which is on show. */
function configurationsOf(d: Record<string, unknown>): Pick<JuraCADDocument, "configurations" | "activeConfiguration"> {
  const configurations = parseConfigurations(d.configurations);
  if (!configurations.length) return {};
  const active = configurations.find((c) => c.id === d.activeConfiguration)?.id ?? configurations[0].id;
  return { configurations, activeConfiguration: active };
}

/**
 * The file format version a document is saved as: 2 once its Part Studio tabs
 * were moved or its first studio deleted (`studioId` set), else 1 — so files
 * that never used that are exactly as before, and a JuraCAD (or Claude
 * extension) from before it refuses a version 2 file with its "newer version"
 * message instead of opening it without one of its Part Studios.
 */
export const fileVersionOf = (doc: Pick<JuraCADDocument, "studioId">): 1 | 2 => (doc.studioId ? 2 : 1);

export function parseDocument(data: unknown): JuraCADDocument | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  // The format id stays "partsmith" (the app's old name), so old and new files both open.
  if (d.format !== "partsmith" || (d.version !== 1 && d.version !== 2) || !Array.isArray(d.features)) return null;
  const seen = new Set<string>();
  const features = parseFeatures(d.features, seen);
  if (!features) return null;
  // The first tab's id ("main" unless the tabs were moved); no other Part Studio may have it.
  const firstId = typeof d.studioId === "string" && d.studioId.trim() ? d.studioId : MAIN_STUDIO;
  const partStudios: PartStudio[] = [];
  for (const raw of Array.isArray(d.partStudios) ? d.partStudios : []) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id === firstId || partStudios.some((x) => x.id === r.id) || !Array.isArray(r.features)) continue;
    const list = parseFeatures(r.features, seen);
    if (!list) return null;
    const hidden = parseHiddenDatums(r.hiddenDatums);
    partStudios.push({ id: r.id, name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Part Studio", features: list, ...(hidden ? { hiddenDatums: hidden } : {}) });
  }
  return {
    format: "partsmith",
    version: 1,
    name: typeof d.name === "string" && d.name.trim() ? d.name : "Untitled part",
    features,
    ...(Array.isArray(d.variables) && d.variables.length ? { variables: parseVariables(d.variables) } : {}),
    ...(Object.keys(parseAppearance(d.appearance)).length ? { appearance: parseAppearance(d.appearance) } : {}),
    ...(Object.keys(parseFinishes(d.finishes)).length ? { finishes: parseFinishes(d.finishes) } : {}),
    ...(Object.keys(parseFaceAppearance(d.faceAppearance)).length ? { faceAppearance: parseFaceAppearance(d.faceAppearance) } : {}),
    ...(Object.keys(parsePartSpools(d.partSpools)).length ? { partSpools: parsePartSpools(d.partSpools) } : {}),
    ...(Object.keys(parseMaterials(d.materials)).length ? { materials: parseMaterials(d.materials) } : {}),
    ...(d.units === "in" ? { units: "in" as const } : {}),
    ...(firstId !== MAIN_STUDIO ? { studioId: firstId } : {}),
    ...(typeof d.studioName === "string" && d.studioName.trim() && d.studioName.trim() !== "Part Studio 1" ? { studioName: d.studioName.trim() } : {}),
    ...(parseHiddenDatums(d.hiddenDatums) ? { hiddenDatums: parseHiddenDatums(d.hiddenDatums) } : {}),
    ...(partStudios.length ? { partStudios } : {}),
    ...(Object.keys(parsePartNames(d.partNames)).length ? { partNames: parsePartNames(d.partNames) } : {}),
    ...(Object.keys(parsePartProperties(d.partProperties)).length ? { partProperties: parsePartProperties(d.partProperties) } : {}),
    ...(parseAssemblies(d.assemblies).length ? { assemblies: withAssemblyFeatures(parseAssemblies(d.assemblies), d.assemblies, seen) } : {}),
    ...(parseDrawings(d.drawings).length ? { drawings: parseDrawings(d.drawings) } : {}),
    ...configurationsOf(d),
    ...(parseVersions(d.versions).length ? { versions: parseVersions(d.versions) } : {}),
    ...(parseLibraryInserts(d.libraryInserts).length ? { libraryInserts: parseLibraryInserts(d.libraryInserts) } : {}),
    ...(parseContexts(d.contexts).length ? { contexts: parseContexts(d.contexts) } : {}),
    ...(parseNamedViews(d.namedViews).length ? { namedViews: parseNamedViews(d.namedViews) } : {}),
    ...(parseDisplayStates(d.displayStates).length ? { displayStates: parseDisplayStates(d.displayStates) } : {}),
  };
}

/**
 * Assembly features (sketches, cuts and holes made in an assembly) read with the
 * same checks as a Part Studio's; a broken list is dropped (the assembly opens
 * without its features rather than not at all). Older files have none.
 */
function withAssemblyFeatures(assemblies: Assembly[], raw: unknown, seen: Set<string>): Assembly[] {
  if (!Array.isArray(raw)) return assemblies;
  return assemblies.map((a) => {
    const r = raw.find((x) => x && typeof x === "object" && (x as Record<string, unknown>).id === a.id) as Record<string, unknown> | undefined;
    if (!r || !Array.isArray(r.features) || !r.features.length) return a;
    const trial = new Set(seen);
    const list = parseFeatures(r.features, trial);
    if (!list) return a;
    const features = list.filter(isAssemblyFeature);
    if (!features.length) return a;
    for (const f of features) seen.add(f.id);
    const parts = parseFeatureParts(r.featureParts, features);
    const needs = parseFeatureParts(r.featureNeeds, features, true);
    return { ...a, features, ...(parts ? { featureParts: parts } : {}), ...(needs ? { featureNeeds: needs } : {}) };
  });
}
