/**
 * Hems (Onshape's Hem), worked out from the feature's choices: the half-turn
 * (or more) bend at the edge and the flat part after it, as a FlangeSpec's
 * numbers. Pure, so the sizes can be tested without OpenCascade.
 *
 *  - No HemDef (hems made before the types were added): folded right back,
 *    inside radius half the gap (0.05 when folded flat), the length the flat
 *    part's own. Kept exactly so older designs build the same.
 *  - Straight: folded right back — flat against the sheet (the gap apart) or
 *    round an inner radius — its length measured, as in Onshape, from the
 *    outside of the fold to its end: flat part = length − (radius + thickness).
 *  - Rolled: the edge rolled round an inner radius by more than 180°, no flat part.
 *
 * Alignment "outer" cuts the wall back by radius + thickness so the fold's
 * outside lines up with where the edge was; otherwise the fold starts at the edge.
 */
import type { HemDef } from "../model/types";

/** The tightest inside radius a hem folded flat can have (the sheet's faces can't quite touch). */
export const FLAT_HEM_RADIUS = 0.05;
/** How far a rolled hem's end must stay off the sheet it rolls back towards (mm). */
export const ROLL_CLEAR = 0.01;

export interface HemShape {
  /** Inside bend radius. */
  radius: number;
  /** Bend angle (degrees): 180, or more for a rolled hem. */
  angle: number;
  /** The flat part after the bend (0 for a rolled hem). */
  straight: number;
  rolled: boolean;
  /** The wall cut back so the fold's outside is where the edge was. */
  outer: boolean;
}

export interface HemValues {
  length: number;
  gap: number;
  radius?: number;
  rollAngle?: number;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The most a hem rolled round inner radius `r` can turn before its end meets the sheet (degrees, under 360). */
export function mostRoll(r: number, thickness: number): number {
  // The roll's outside, at angle a, is (r + T)(1 − cos a) above the sheet's bottom; it must stay above the top (+ a hair).
  const c = (r - ROLL_CLEAR) / (r + thickness);
  return 360 - (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/** A hem's bend and flat part, or why it can't be made. */
export function hemShape(def: HemDef | undefined, v: HemValues, thickness: number): HemShape | string {
  const T = thickness;
  if (!def) return { radius: Math.max(FLAT_HEM_RADIUS, v.gap / 2), angle: 180, straight: v.length, rolled: false, outer: false };
  const outer = def.alignment === "outer";
  if (def.kind === "rolled") {
    const r = v.radius ?? 1;
    const a = v.rollAngle ?? 270;
    if (!(r > 0)) return "Inner radius: make it more than 0 mm.";
    if (!(a > 180)) return "Roll angle: a rolled hem turns more than 180° (270° is usual). For a hem folded right back, choose Straight.";
    const most = mostRoll(r, T);
    if (a > most) return `Roll angle: at ${round2(a)}° the roll runs back into the sheet. Use ${Math.floor(most)}° or less, or a bigger inner radius.`;
    return { radius: r, angle: a, straight: 0, rolled: true, outer };
  }
  const r = def.flattened ? Math.max(FLAT_HEM_RADIUS, v.gap / 2) : v.radius ?? 1;
  if (!(r > 0)) return "Inner radius: make it more than 0 mm.";
  const straight = v.length - (r + T);
  if (straight < 0.01) return `Length: too short for its fold — make it more than ${Math.ceil((r + T + 0.01) * 100) / 100} mm (it's measured from the outside of the fold to the hem's end).`;
  return { radius: r, angle: 180, straight, rolled: false, outer };
}

/**
 * How much longer the flat pattern is for a hem on an edge (bent off the edge,
 * "in place"): the bend's allowance angle × (radius + K × thickness) plus its
 * flat part. With "outer" alignment the wall is first cut back radius + thickness.
 */
export function hemFlatLength(shape: HemShape, thickness: number, k: number): number {
  const allowance = ((shape.angle * Math.PI) / 180) * (shape.radius + k * thickness);
  return allowance + shape.straight - (shape.outer ? shape.radius + thickness : 0);
}
