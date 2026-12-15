/**
 * Bend table (Onshape's): each bend line on a flat pattern view is labelled
 * B1, B2… and a table on the sheet lists every bend's direction, angle, inside
 * radius, K-factor and bend allowance — the numbers a press brake needs.
 * The same rows are shown in the Part Studio's flat pattern window.
 */
import type { FlatPatternData, ViewProjection } from "../kernel/protocol";
import type { Drawing } from "../model/types";
import { lengthNumber } from "../model/units";
import { viewKey } from "./sections";

type ProjectionsLike = Partial<Record<string, ViewProjection>>;

export interface BendRow {
  tag: string;
  /** Bends up (towards the sheet's top side) or down. */
  up: boolean;
  /** Degrees. */
  angle: number;
  /** Inside radius (mm). */
  radius: number;
  /** K-factor and bend allowance (mm); missing when not known. */
  k?: number;
  allowance?: number;
}

/** The table's headings, in order. */
export const BEND_HEADINGS = ["BEND", "DIRECTION", "ANGLE", "RADIUS", "K-FACTOR", "ALLOWANCE"] as const;

type BendLike = { angle: number; radius: number; up: boolean; k?: number; allowance?: number };

/** Rows from a flat pattern view's bends (in the order the view numbers them). */
export function bendRows(bends: readonly BendLike[] | undefined): BendRow[] {
  return (bends ?? []).map((b, i) => ({
    tag: `B${i + 1}`,
    up: b.up,
    angle: b.angle,
    radius: b.radius,
    ...(b.k !== undefined && Number.isFinite(b.k) ? { k: b.k } : {}),
    ...(b.allowance !== undefined && Number.isFinite(b.allowance) ? { allowance: b.allowance } : {}),
  }));
}

/** Rows from a part's flat pattern (the Part Studio's flat pattern window). */
export function flatBendRows(flat: Pick<FlatPatternData, "bends" | "k" | "thickness">): BendRow[] {
  return bendRows(flat.bends.map((b) => ({ ...b, k: flat.k, allowance: b.allowance ?? (b.angle * Math.PI) / 180 * (b.radius + flat.k * flat.thickness) })));
}

const round = (v: number, places: number) => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return String(Object.is(r, -0) ? 0 : r);
};

/** One row's cells, as the table shows them (lengths in the design's unit). */
export function bendCells(r: BendRow, unit?: "mm" | "in"): string[] {
  return [
    r.tag,
    r.up ? "UP" : "DOWN",
    `${round(r.angle, 1)}°`,
    `R${unit ? lengthNumber(r.radius, unit) : lengthNumber(r.radius)}`,
    r.k === undefined ? "-" : round(r.k, 3),
    r.allowance === undefined ? "-" : unit ? lengthNumber(r.allowance, unit) : lengthNumber(r.allowance),
  ];
}

/**
 * The flat pattern view the table describes: the sheet's own part's flat view,
 * else the first flat view of another part that has bends.
 */
export function bendTableView(drawing: Pick<Drawing, "views">, projections: ProjectionsLike): string | null {
  const keys = drawing.views.filter((v) => v.kind === "flat").map(viewKey);
  const withBends = keys.filter((k) => (projections[k]?.bends?.length ?? 0) > 0);
  return withBends.find((k) => k === "flat") ?? withBends[0] ?? null;
}

/** A sheet with its bend table on (`on`) or off (which also forgets where it was dragged). */
export function withBendTable<D extends Pick<Drawing, "bendTable" | "bendTableAt">>(d: D, on: boolean): D {
  const { bendTable: _was, bendTableAt: _at, ...rest } = d;
  return (on ? { ...rest, bendTable: true } : rest) as unknown as D;
}

/** Does the sheet have a flat pattern view (the bend table lists its bends)? */
export const hasFlatView = (d: Pick<Drawing, "views">): boolean => d.views.some((v) => v.kind === "flat");

/** The bend table in words (Claude's tools): one line per bend. */
export function bendTableLines(drawing: Pick<Drawing, "views">, projections: ProjectionsLike, unit: "mm" | "in"): string[] {
  const key = bendTableView(drawing, projections);
  if (!key) return [];
  return bendRows(projections[key]?.bends).map((r) => {
    const [tag, way, angle, radius, k, allowance] = bendCells(r, unit);
    return `${tag}: ${way.toLowerCase()} ${angle}, inside radius ${radius.slice(1)} ${unit}, K-factor ${k}, bend allowance ${allowance}${allowance === "-" ? "" : ` ${unit}`}`;
  });
}
