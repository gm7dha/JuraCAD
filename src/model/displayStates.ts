/**
 * Display states (Onshape's): what's on show saved under a name, per Part Studio or assembly — which parts (or
 * copies) are hidden, which are see-through, the parts' colours and, in an assembly, whether it's exploded — to flip
 * back to later ("Lid off", "Inside view", "Everything"). Kept in the document (`doc.displayStates`; missing in
 * older files) so they're saved and undoable. Applying one never changes the shape of anything. Pure.
 */
import { normaliseColour } from "./colours";
import { setPartSpoolIn } from "./faceColours";
import { setColourIn } from "./finishes";
import type { Assembly, JuraCADDocument } from "./types";

export interface DisplayState {
  id: string;
  name: string;
  /** The Part Studio's or assembly's id it belongs to. */
  owner: string;
  /** Parts (Part Studio: part ids) or copies (assembly: instance keys, "copy/inner" inside sub-assemblies) hidden. */
  hidden: string[];
  /** Parts or copies drawn see-through. */
  seeThrough: string[];
  /** The colour of each part on show when it was saved, by part id ("" = the usual colour). Missing = colours left alone. */
  colours?: Record<string, string>;
  /** Assemblies: how far it was exploded (null = put together). Missing = left as it is. */
  explode?: number | null;
}

/** What's on show now, as saved into a display state. */
export interface ShownNow {
  hidden: string[];
  seeThrough: string[];
  colours?: Record<string, string>;
  explode?: number | null;
}

export const MAX_STATE_NAME = 60;
const MOST_KEYS = 5000;

const NO_STATES: DisplayState[] = [];

/** The display states saved for a Part Studio or assembly, in the order they were saved. */
export function displayStatesOf(doc: JuraCADDocument, owner: string): DisplayState[] {
  const all = doc.displayStates;
  if (!all?.length) return NO_STATES;
  return all.filter((v) => v.owner === owner);
}

/** "Display state 1", "Display state 2"… — the first not yet used there. */
export function nextStateName(doc: JuraCADDocument, owner: string): string {
  const used = new Set(displayStatesOf(doc, owner).map((v) => v.name.toLowerCase()));
  for (let n = 1; ; n++) if (!used.has(`display state ${n}`)) return `Display state ${n}`;
}

export function cleanStateName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_STATE_NAME);
}

const keyList = (v: unknown): string[] | null => {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of v) {
    if (typeof k !== "string" || !k || k.length > 500 || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= MOST_KEYS) break;
  }
  return out;
};

function cleanColours(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [id, c] of Object.entries(v as Record<string, unknown>)) {
    if (!id || n >= MOST_KEYS) continue;
    if (c === "") out[id] = "";
    else {
      const col = normaliseColour(c);
      if (!col) continue;
      out[id] = col;
    }
    n++;
  }
  return out;
}

const cleanExplode = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, 10) : undefined;

/** What's on show, made safe to keep. */
export function cleanShown(s: ShownNow): ShownNow {
  const colours = cleanColours(s.colours);
  const explode = cleanExplode(s.explode);
  return {
    hidden: keyList(s.hidden) ?? [],
    seeThrough: keyList(s.seeThrough) ?? [],
    ...(colours ? { colours } : {}),
    ...(explode !== undefined ? { explode } : {}),
  };
}

/** The parts' colours now, by part id ("" for a part in the usual colour). */
export function coloursNow(doc: JuraCADDocument, partIds: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of partIds) out[id] = doc.appearance?.[id] ?? "";
  return out;
}

/** Save what's on show under a name (a name used there already is replaced, as saving over it). */
export function saveDisplayState(doc: JuraCADDocument, owner: string, name: string, shown: ShownNow, id: string): JuraCADDocument {
  const clean = cleanStateName(name) || nextStateName(doc, owner);
  const all = doc.displayStates ?? [];
  const same = all.find((v) => v.owner === owner && v.name.toLowerCase() === clean.toLowerCase());
  const state: DisplayState = { id: same?.id ?? id, name: clean, owner, ...cleanShown(shown) };
  return { ...doc, displayStates: same ? all.map((v) => (v === same ? state : v)) : [...all, state] };
}

/** Save what's on show now into a display state that's already there (its name and place kept). */
export function updateDisplayState(doc: JuraCADDocument, id: string, shown: ShownNow): JuraCADDocument {
  const all = doc.displayStates ?? [];
  const old = all.find((v) => v.id === id);
  if (!old) return doc;
  const state: DisplayState = { id, name: old.name, owner: old.owner, ...cleanShown(shown) };
  if (JSON.stringify(state) === JSON.stringify(old)) return doc;
  return { ...doc, displayStates: all.map((v) => (v === old ? state : v)) };
}

/** Problem with a new name for a display state (empty, or another one there has it), or null. */
export function stateNameProblem(doc: JuraCADDocument, id: string, name: string): string | null {
  const clean = cleanStateName(name);
  if (!clean) return "Give the display state a name.";
  const state = doc.displayStates?.find((v) => v.id === id);
  if (!state) return null;
  if (displayStatesOf(doc, state.owner).some((v) => v.id !== id && v.name.toLowerCase() === clean.toLowerCase())) return `There's already a display state called “${clean}”.`;
  return null;
}

export function renameDisplayState(doc: JuraCADDocument, id: string, name: string): JuraCADDocument {
  if (stateNameProblem(doc, id, name)) return doc;
  const clean = cleanStateName(name);
  const all = doc.displayStates ?? [];
  if (!all.some((v) => v.id === id && v.name !== clean)) return doc;
  return { ...doc, displayStates: all.map((v) => (v.id === id ? { ...v, name: clean } : v)) };
}

export function removeDisplayState(doc: JuraCADDocument, id: string): JuraCADDocument {
  const all = doc.displayStates ?? [];
  if (!all.some((v) => v.id === id)) return doc;
  return withStates(doc, all.filter((v) => v.id !== id));
}

/** Forget every display state of a Part Studio or assembly that's gone. */
export function removeDisplayStatesOf(doc: JuraCADDocument, owner: string): JuraCADDocument {
  const all = doc.displayStates ?? [];
  if (!all.some((v) => v.owner === owner)) return doc;
  return withStates(doc, all.filter((v) => v.owner !== owner));
}

function withStates(doc: JuraCADDocument, states: DisplayState[]): JuraCADDocument {
  if (states.length) return { ...doc, displayStates: states };
  const { displayStates: _gone, ...rest } = doc;
  return rest;
}

/**
 * Every copy's key in an assembly (top-level instance ids, and "copy/inner/…" for what's inside sub-assemblies,
 * each level too) and the part ids they show. Suppressed copies are left out.
 */
export function assemblyKeys(asm: Assembly, assemblies: readonly Assembly[] = []): { keys: string[]; partIds: string[] } {
  const keys: string[] = [];
  const parts = new Set<string>();
  const walk = (a: Assembly, prefix: string, within: string[]) => {
    for (const i of a.instances) {
      if (i.suppressed) continue;
      const key = prefix ? `${prefix}/${i.id}` : i.id;
      keys.push(key);
      if (i.subAssembly) {
        const sub = within.includes(i.subAssembly) ? undefined : assemblies.find((x) => x.id === i.subAssembly);
        if (sub) walk(sub, key, [...within, sub.id]);
      } else if (i.partId) parts.add(i.partId);
    }
  };
  walk(asm, "", [asm.id]);
  return { keys, partIds: [...parts] };
}

/** What applying a display state does: the design (colours, explode — the same object when nothing changes) and what's hidden / see-through. */
export interface AppliedState {
  doc: JuraCADDocument;
  hidden: string[];
  seeThrough: string[];
}

/**
 * Apply a display state. `keys` = the parts or copies there are now (anything saved that's no longer there is left
 * out); `hidden`/`seeThrough` = the whole lists now (other tabs' entries kept, this one's replaced). `assemblyId` is
 * the assembly to set the explode of, if the state is an assembly's.
 */
export function applyDisplayState(
  doc: JuraCADDocument,
  state: DisplayState,
  now: { keys: readonly string[]; hidden: readonly string[]; seeThrough: readonly string[] },
  assemblyId?: string,
): AppliedState {
  const here = new Set(now.keys);
  const others = (list: readonly string[]) => list.filter((k) => !here.has(k));
  const hidden = [...others(now.hidden), ...state.hidden.filter((k) => here.has(k))];
  const seeThrough = [...others(now.seeThrough), ...state.seeThrough.filter((k) => here.has(k))];
  let out = doc;
  if (state.colours) {
    const known = new Set(partsOf(doc));
    for (const [id, colour] of Object.entries(state.colours)) {
      if (!known.has(id.split(/[~@#]/)[0])) continue;
      const was = out.appearance?.[id] ?? "";
      if (was === colour) continue;
      // (A part's Bambu spool goes with the colour it was picked for.)
      out = setPartSpoolIn(setColourIn(out, id, colour || null), id, null);
    }
  }
  if (assemblyId && state.explode !== undefined) {
    const asm = out.assemblies?.find((a) => a.id === assemblyId);
    const want = state.explode;
    if (asm && (asm.explode ?? null) !== want) {
      out = {
        ...out,
        assemblies: out.assemblies!.map((a) => {
          if (a.id !== assemblyId) return a;
          const { explode: _old, ...rest } = a;
          return want === null ? rest : { ...rest, explode: want };
        }),
      };
    }
  }
  return { doc: out, hidden, seeThrough };
}

/** The ids of every feature (a part's id is its feature's, perhaps with "~2", "@…" or "#member" after it). */
function partsOf(doc: JuraCADDocument): string[] {
  const ids: string[] = [];
  const features = [...doc.features, ...(doc.partStudios ?? []).flatMap((s) => s.features)];
  for (const f of features) ids.push(f.id);
  return ids;
}

/** Is a part id one the design's features could have made ("<feature>", "<feature>~2", "<feature>#member"…)? */
export function knownPart(doc: JuraCADDocument, partId: string): boolean {
  return partsOf(doc).includes(partId.split(/[~@#]/)[0]);
}

/** Read the saved display states from a file (anything odd is left out). */
export function parseDisplayStates(raw: unknown): DisplayState[] {
  if (!Array.isArray(raw)) return [];
  const out: DisplayState[] = [];
  const ids = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const v = r as Record<string, unknown>;
    if (typeof v.id !== "string" || !v.id || ids.has(v.id) || typeof v.owner !== "string" || !v.owner || typeof v.name !== "string") continue;
    const name = cleanStateName(v.name);
    const hidden = keyList(v.hidden);
    const seeThrough = keyList(v.seeThrough);
    if (!name || !hidden || !seeThrough) continue;
    ids.add(v.id);
    out.push({ id: v.id, name, owner: v.owner, ...cleanShown({ hidden, seeThrough, colours: v.colours as Record<string, string> | undefined, explode: v.explode as number | null | undefined }) });
  }
  return out;
}
