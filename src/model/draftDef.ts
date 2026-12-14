/**
 * Draft's further choices (Onshape's Draft): tangent propagation (a picked face brings in the faces it runs smoothly
 * into — a filleted box's side and its rounds), "Draft every side face" (every face of the part running along the
 * pull), and the Parting line type (the part split by a plane, the faces on each side tapered away from it, so it is
 * widest at the line and each half pulls out of its own half of the mould). Pure; the engine's side is
 * src/kernel/draftMore.ts.
 *
 * `Feature.draftDef` missing = the first Draft exactly (OpenCascade's own behaviour, byte for byte). New drafts get
 * `{ tangent: true }`.
 */
import type { Feature } from "./types";

export type DraftType = "neutral" | "parting";

export interface DraftDef {
  /** Neutral plane (missing) or Parting line. A parting line's plane is the feature's `neutral`. */
  type?: DraftType;
  /** Tangent propagation: faces running smoothly on from the picked ones are tapered too. */
  tangent?: boolean;
  /** Draft every side face: every face of the part that runs along the pull (within 1°). */
  allSides?: boolean;
  /** The part, for "every side face" with no face picked (else the picked faces' part). */
  part?: string;
}

export const NEW_DRAFT: DraftDef = { tangent: true };

export const DRAFT_TYPES: { id: DraftType; label: string; help: string }[] = [
  { id: "neutral", label: "Neutral plane", help: "The faces pivot where they meet the neutral plane and lean in towards the pull." },
  {
    id: "parting",
    label: "Parting line",
    help: "The part is split where the plane runs through it; the faces above lean in going up and the faces below lean in going down, so the part is widest at the line — for a two-part mould.",
  },
];

export const draftTypeOf = (f: Pick<Feature, "draftDef">): DraftType => f.draftDef?.type ?? "neutral";
export const isPartingDraft = (f: Pick<Feature, "draftDef">) => draftTypeOf(f) === "parting";

/** The draft's choices changed (dropping keys that say only "as usual", so a plain neutral draft stays small). */
export function withDraftDef(def: DraftDef | undefined, change: Partial<DraftDef>): DraftDef {
  const next: DraftDef = { ...(def ?? {}), ...change };
  if (next.type === "neutral") delete next.type;
  if (!next.allSides) {
    delete next.allSides;
    delete next.part;
  }
  if (next.part === undefined) delete next.part;
  return next;
}

/** Read from a saved file: only known values kept (null when nothing usable). */
export function parseDraftDef(raw: unknown): DraftDef | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out: DraftDef = {};
  if (r.type === "parting") out.type = "parting";
  if (typeof r.tangent === "boolean") out.tangent = r.tangent;
  if (r.allSides === true) out.allSides = true;
  if (out.allSides && typeof r.part === "string" && r.part) out.part = r.part;
  return out;
}

/** Ready to build without a face picked ("every side face" finds them itself). */
export const draftNeedsNoPick = (f: Pick<Feature, "draftDef">) => !!f.draftDef?.allSides;

/** The note the engine gives once it's built: what was tapered beyond the faces picked. */
export function draftNote(o: { picked: number; tangent: number; sides: number; above?: number; below?: number }): string | null {
  const parts: string[] = [];
  const faces = (n: number) => `${n} face${n === 1 ? "" : "s"}`;
  if (o.above !== undefined && o.below !== undefined) {
    if (o.above && o.below) parts.push(`Tapered ${faces(o.above)} above the parting line and ${faces(o.below)} below it.`);
    else parts.push(`Tapered ${faces(o.above + o.below)}, all ${o.above ? "above" : "below"} the parting line (it doesn't run through them — move the plane to split the part).`);
  }
  if (o.sides > 0) parts.push(`${faces(o.sides)} running along the pull ${o.sides === 1 ? "was" : "were"} picked by “Draft every side face”.`);
  if (o.tangent > 0) parts.push(`${faces(o.tangent)} running smoothly on from ${o.picked + o.sides === 1 ? "it" : "them"} ${o.tangent === 1 ? "was" : "were"} tapered too (Tangent propagation).`);
  return parts.length ? parts.join(" ") : null;
}
