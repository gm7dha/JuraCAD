/**
 * How stiff and how strong each of the app's materials is (model/materials.ts keys), for the strength check. Typical
 * values for solid material: E (MPa = N/mm²), Poisson's ratio, and the stress at which it gives — yield for metals, the
 * usual tensile strength for plastics (printed in-layer, solid infill), along the grain for oak. Pure.
 */
export interface StrengthMaterial {
  key: string;
  label: string;
  /** Young's modulus, MPa. */
  E: number;
  nu: number;
  /** MPa. */
  strength: number;
  /** A 3D printing material: real prints are weaker between layers. */
  printed: boolean;
  /** Bends a lot before it breaks (results are a rough guide). */
  rubbery?: boolean;
  /** Weaker across its grain. */
  grain?: boolean;
}

export const STRENGTH_MATERIALS: StrengthMaterial[] = [
  { key: "pla", label: "PLA", E: 3500, nu: 0.36, strength: 50, printed: true },
  { key: "petg", label: "PETG", E: 2100, nu: 0.38, strength: 45, printed: true },
  { key: "abs", label: "ABS", E: 2200, nu: 0.35, strength: 35, printed: true },
  { key: "asa", label: "ASA", E: 2000, nu: 0.35, strength: 40, printed: true },
  { key: "tpu", label: "TPU (flexible)", E: 26, nu: 0.45, strength: 25, printed: true, rubbery: true },
  { key: "nylon", label: "Nylon", E: 1700, nu: 0.39, strength: 45, printed: true },
  { key: "resin", label: "Resin (SLA)", E: 2500, nu: 0.35, strength: 45, printed: true },
  { key: "aluminium", label: "Aluminium (6061)", E: 69000, nu: 0.33, strength: 240, printed: false },
  { key: "steel", label: "Steel (mild)", E: 200000, nu: 0.29, strength: 250, printed: false },
  { key: "stainless", label: "Stainless steel (304)", E: 193000, nu: 0.29, strength: 215, printed: false },
  { key: "brass", label: "Brass", E: 100000, nu: 0.34, strength: 200, printed: false },
  { key: "copper", label: "Copper", E: 117000, nu: 0.34, strength: 70, printed: false },
  { key: "oak", label: "Wood (oak)", E: 11000, nu: 0.3, strength: 50, printed: false, grain: true },
];

export const strengthMaterialOf = (key: string | undefined): StrengthMaterial =>
  STRENGTH_MATERIALS.find((m) => m.key === key) ?? STRENGTH_MATERIALS[0];

export type VerdictLevel = "ok" | "warn" | "error";

export interface Verdict {
  level: VerdictLevel;
  words: string;
}

/**
 * Plain words for a safety factor (strength ÷ highest stress). Prints need more room: they're weaker between layers,
 * so they count as comfortable from 3 and close from 1.5; other materials from 2 and 1.
 */
export function verdictFor(safety: number, m: StrengthMaterial): Verdict {
  const comfortable = m.printed ? 3 : 2;
  const close = m.printed ? 1.5 : 1;
  if (!(safety > 0) || !Number.isFinite(safety)) return { level: "ok", words: "Comfortably strong" };
  if (safety >= comfortable) return { level: "ok", words: "Comfortably strong" };
  if (safety >= close) return { level: "warn", words: "Close to its limit" };
  return { level: "error", words: "Likely to break" };
}

/** "2.4", "12", "0.8", or "over 100". */
export function safetyText(safety: number): string {
  if (!Number.isFinite(safety) || safety > 100) return "over 100";
  return safety >= 10 ? String(Math.round(safety)) : String(Math.round(safety * 10) / 10);
}

export const GRAVITY = 9.81;
