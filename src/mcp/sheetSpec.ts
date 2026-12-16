/**
 * Sheet metal from Claude's settings — Sheet metal (from a sketch, or from a part: Onshape's Convert), Flange, Hem,
 * Tab, Bend, Jog and Corner break — the same Feature records the app's dialogs make (createFeature's defaults, then
 * the dialog's fields), plus the plain words describe_design and add_feature give back for them.
 */
import type { FlatPatternData, PartMesh } from "../kernel/protocol";
import type { Feature } from "../model/types";
import { amount, bool, InputError, list, oneOf, type Obj } from "./args";
import { pickEdges, pickFaces } from "./picks";
import type { SpecContext } from "./featureSpec";

type F = Feature;
const has = (a: Obj, k: string) => a[k] !== undefined && a[k] !== null;

export const SHEET_KEYS = {
  sheet_metal: ["sketch", "thickness", "depth", "bend_radius", "k_factor", "flip", "from_part", "walls", "rips", "rip_gap", "metal_outside"],
  flange: ["part", "edges", "length", "angle", "inset", "down", "position", "close_corners", "mitre_corners", "corner_gap", "relief", "corner_relief"],
  hem: ["part", "edges", "length", "gap", "hem_type", "folded_flat", "radius", "roll_angle", "alignment", "inset", "under", "mitre_corners", "corner_gap"],
  tab: ["sketch", "subtract"],
  bend: ["sketch", "angle", "radius", "down", "keep_other_side"],
  jog: ["sketch", "height", "angle", "radius", "down", "keep_other_side"],
  corner_break: ["part", "edges", "size", "style"],
} as const;
export type SheetKind = keyof typeof SHEET_KEYS;

export const SHEET_HELP: Record<SheetKind, string> = {
  sheet_metal:
    'sheet_metal (a sheet metal part, as Onshape\'s Sheet metal model; describe_design lists its bends and flat-pattern size, export_for_laser "flat_pattern" saves the flat pattern): sketch (default the latest: a closed shape makes a flat sheet, holes go through; or connected lines — the side view of an L, U or Z — make a bent sheet, its corners becoming bends, made "depth" deep), thickness (default 1.5), depth (lines only, default 30), bend_radius (inside, default 1.5), k_factor (default 0.45), flip (the metal on the other side of the sketch) — or from_part (a solid part turned into sheet metal, Onshape\'s Convert) with walls (its flat faces that become the walls, the first stays flat in the flat pattern — for a hollowed box its outside faces) and rips (edges between two walls left open so it unfolds: a box needs one at each upright corner), rip_gap (default 0.2), metal_outside (true: the faces become the metal\'s inside instead)',
  flange:
    'flange (bends a wall off straight edges of a sheet metal part): edges (edge choices on part, default the latest sheet metal part — an edge of the sheet\'s top or bottom face, e.g. {"near":[x,y,z]}), length (outside, to the tip, default 20), angle (° default 90), down (true: bend down instead of up), position ("edge" default — bent off the edge, the sheet grows | "outside" — its outside face flush with the edge | "inside" — its inside face flush), inset (shorten each end by, a relief is cut), relief ("rectangle" | "round" | "tear"), corner_relief ("none" | "round" | "square"), close_corners (true: lap the ends where 90° flanges meet), mitre_corners (true: trim where they meet others, corner_gap apart)',
  hem:
    'hem (folds straight edges right back on themselves): edges (edge choices on part), length (default 8; from the outside of the fold to the end), hem_type ("straight" default | "rolled"), folded_flat (straight: default true; false = round an inner "radius"), gap (inside the fold when folded flat, default 0), roll_angle (rolled: ° more than 180, default 270), alignment ("in_place" default | "outer" — the fold\'s outside on the edge), under (true: fold under instead of over), inset, mitre_corners, corner_gap',
  tab: 'tab (joins flat shapes onto a sheet metal wall): sketch (closed shapes drawn on a face of the sheet — add_sketch "on_face" — overlapping or meeting its edge; default the latest), subtract (true: cut it out of other walls it runs into)',
  bend: 'bend (bends a flat wall along a line): sketch (one line drawn on the wall\'s face, across it; default the latest), angle (° default 90), radius (inside; 0 = the sheet\'s), down (true: bend down), keep_other_side (true: the other side of the line stays still; normally the smaller piece moves)',
  jog: "jog (steps a flat wall up along a line: two bends, one each way): sketch (one line on the wall's face), height (of the step, face to face, default 10), angle (° default 90), radius (0 = the sheet's), down (step down), keep_other_side",
  corner_break: 'corner_break (rounds or cuts off outside corners of walls): edges (the short edges through the sheet at each corner — e.g. "along z" on a flat sheet, or {"near":[x,y,z]}) on part, size (radius, or distance back along each edge; default 5), style ("round" default | "cut_off")',
};

/** The latest sheet metal part (or the one named). */
function sheetPart(ctx: SpecContext, ref: unknown, f: F): PartMesh {
  if (ref !== undefined && ref !== null) return ctx.session.part(ctx.parts, ref, "part");
  const was = f.picks?.[0]?.partId;
  const mine = was ? ctx.parts.find((p) => p.id === was) : undefined;
  if (mine) return mine;
  const sheets = ctx.parts.filter((p) => p.flat);
  if (!sheets.length) throw new InputError('There\'s no sheet metal part yet. Make one first with add_feature "sheet_metal" (or give "part").');
  return sheets[sheets.length - 1];
}

function sketchOf(a: Obj, ctx: SpecContext, f: F): void {
  if (has(a, "sketch")) f.sketchRef = ctx.session.feature(a.sketch, "sketch", ["sketch"], ctx.doc).id;
  if (!f.sketchRef) throw new InputError('There\'s no sketch to use yet. Draw one first with add_sketch, then give its name as "sketch".');
}

function size(f: F, a: Obj, key: string, paramKey: string, ctx: SpecContext, opts: { positive?: boolean; min?: number; unit?: string } = {}) {
  if (has(a, key)) f.params = { ...f.params, [paramKey]: amount(a[key], key, ctx.scope, opts).text };
}

type FlagField = "flipSide" | "closeCorners" | "mitreCorners" | "keepOtherSide" | "tabSubtract";

function setFlag(f: F, a: Obj, key: string, field: FlagField) {
  if (!has(a, key)) return;
  if (bool(a[key], key)) f[field] = true;
  else delete f[field];
}

export function applySheet(f: F, kind: SheetKind, a: Obj, ctx: SpecContext): void {
  switch (kind) {
    case "sheet_metal": {
      const convert = has(a, "from_part") || has(a, "walls") || (ctx.editing && !!f.sheetConvert && !has(a, "sketch"));
      if (convert) {
        if (has(a, "sketch")) throw new InputError('Give either "sketch" or "from_part" with "walls", not both.');
        const part = ctx.session.part(ctx.parts, has(a, "from_part") ? a.from_part : f.picks?.[0]?.partId, "from_part");
        if (part.flat) throw new InputError(`from_part: ${part.name} is sheet metal already.`);
        if (has(a, "walls") || has(a, "rips") || !ctx.editing || !f.sheetConvert) {
          const walls = has(a, "walls") ? pickFaces(part, list(a.walls, "walls"), "walls") : (f.picks ?? []).filter((p) => p.ref.kind === "face");
          if (!walls.length) throw new InputError('"walls" is missing: the flat faces of the part that become the sheet\'s walls (the first stays flat in the flat pattern).');
          const curved = walls.find((p) => p.ref.kind === "face" && p.ref.surface !== "PLANE");
          if (curved) throw new InputError("walls: pick flat faces only (list_faces shows which are flat).");
          const rips = has(a, "rips") ? pickEdges(part, list(a.rips, "rips", { allowEmpty: true }), "rips") : (f.picks ?? []).filter((p) => p.ref.kind === "edge");
          f.picks = [...walls, ...rips];
        }
        f.sheetConvert = true;
        delete f.sketchRef;
        size(f, a, "rip_gap", "ripGap", ctx, { positive: true });
        setFlag(f, a, "metal_outside", "flipSide");
        if (has(a, "flip")) throw new InputError('"flip" is for a sheet from a sketch; from a part, "metal_outside" puts the metal outside the faces.');
      } else {
        if (f.sheetConvert) {
          delete f.sheetConvert;
          delete f.picks;
        }
        sketchOf(a, ctx, f);
        setFlag(f, a, "flip", "flipSide");
        if (has(a, "rips") || has(a, "metal_outside") || has(a, "rip_gap")) throw new InputError('"rips", "rip_gap" and "metal_outside" go with "from_part" (a part turned into sheet metal).');
      }
      size(f, a, "thickness", "thickness", ctx, { positive: true });
      size(f, a, "depth", "depth", ctx, { positive: true });
      size(f, a, "bend_radius", "radius", ctx, { positive: true });
      size(f, a, "k_factor", "kFactor", ctx, { min: 0, unit: "" });
      if (has(a, "k_factor") && amount(a.k_factor, "k_factor", ctx.scope, { min: 0, unit: "" }).value > 1) throw new InputError("k_factor: between 0 and 1 (0.45 is usual: where the bend's middle line sits through the sheet).");
      break;
    }
    case "flange":
    case "hem": {
      if (has(a, "edges") || !ctx.editing) {
        if (!has(a, "edges")) throw new InputError(`"edges" is missing: the straight edges of the sheet to ${kind === "hem" ? "fold back" : "bend a flange off"}.`);
        const part = sheetPart(ctx, a.part, f);
        if (!part.flat) throw new InputError(`part: ${part.name} isn't sheet metal. ${kind === "hem" ? "Hems" : "Flanges"} go on edges of a sheet metal part.`);
        f.picks = pickEdges(part, list(a.edges, "edges"), "edges");
      }
      size(f, a, "length", "length", ctx, { positive: true });
      size(f, a, "inset", "inset", ctx, { min: 0 });
      size(f, a, "corner_gap", "cornerGap", ctx, { positive: true });
      setFlag(f, a, "mitre_corners", "mitreCorners");
      if (kind === "flange") {
        size(f, a, "angle", "angle", ctx, { positive: true, unit: "°" });
        setFlag(f, a, "down", "flipSide");
        setFlag(f, a, "close_corners", "closeCorners");
        if (has(a, "position")) {
          const pos = oneOf(a.position, ["edge", "outside", "inside"] as const, "position");
          if (pos === "edge") delete f.flangePosition;
          else f.flangePosition = pos;
        }
        if (has(a, "relief")) {
          const r = oneOf(a.relief, ["rectangle", "round", "tear"] as const, "relief");
          if (r === "rectangle") delete f.reliefShape;
          else f.reliefShape = r;
        }
        if (has(a, "corner_relief")) {
          const r = oneOf(a.corner_relief, ["none", "round", "square"] as const, "corner_relief");
          if (r === "none") delete f.cornerRelief;
          else f.cornerRelief = r;
        }
      } else {
        setFlag(f, a, "under", "flipSide");
        const def = { ...(f.hemDef ?? { kind: "straight" as const }) };
        if (has(a, "hem_type")) def.kind = oneOf(a.hem_type, ["straight", "rolled"] as const, "hem_type");
        if (has(a, "folded_flat")) {
          if (def.kind === "rolled") throw new InputError('"folded_flat" is for a straight hem; a rolled hem has a roll_angle instead.');
          def.flattened = bool(a.folded_flat, "folded_flat") || undefined;
        }
        if (has(a, "alignment")) {
          const al = oneOf(a.alignment, ["in_place", "outer"] as const, "alignment");
          if (al === "outer") def.alignment = "outer";
          else delete def.alignment;
        }
        if (def.kind === "rolled") delete def.flattened;
        f.hemDef = { kind: def.kind, ...(def.flattened ? { flattened: true } : {}), ...(def.alignment ? { alignment: def.alignment } : {}) };
        size(f, a, "gap", "gap", ctx, { min: 0 });
        size(f, a, "radius", "radius", ctx, { positive: true });
        size(f, a, "roll_angle", "rollAngle", ctx, { positive: true, unit: "°" });
        if (has(a, "roll_angle")) {
          const v = amount(a.roll_angle, "roll_angle", ctx.scope, { positive: true, unit: "°" }).value;
          if (!(v > 180 && v < 360)) throw new InputError("roll_angle: more than 180° and less than 360° (270 is a three-quarter roll).");
        }
      }
      break;
    }
    case "tab":
      sketchOf(a, ctx, f);
      setFlag(f, a, "subtract", "tabSubtract");
      break;
    case "bend":
    case "jog":
      sketchOf(a, ctx, f);
      size(f, a, "angle", "angle", ctx, { positive: true, unit: "°" });
      size(f, a, "radius", "radius", ctx, { min: 0 });
      if (kind === "jog") size(f, a, "height", "height", ctx, { positive: true });
      setFlag(f, a, "down", "flipSide");
      setFlag(f, a, "keep_other_side", "keepOtherSide");
      break;
    case "corner_break": {
      if (has(a, "edges") || !ctx.editing) {
        if (!has(a, "edges")) throw new InputError('"edges" is missing: the short edges through the sheet at the corners to round or cut off.');
        const part = sheetPart(ctx, a.part, f);
        if (!part.flat) throw new InputError(`part: ${part.name} isn't sheet metal.`);
        f.picks = pickEdges(part, list(a.edges, "edges"), "edges");
      }
      size(f, a, "size", "size", ctx, { positive: true });
      if (has(a, "style")) {
        const st = oneOf(a.style, ["round", "cut_off"] as const, "style");
        if (st === "cut_off") f.breakStyle = "chamfer";
        else delete f.breakStyle;
      }
      break;
    }
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** What a sheet metal feature does, in a few words (add_feature's and describe_design's line). */
export function sheetSummary(f: F, nameOf: (id?: string) => string): string {
  const p = f.params;
  const mm = (v?: string) => (v === undefined ? "?" : /^-?[\d.]+$/.test(v) ? `${v} mm` : `"${v}"`);
  const edges = `${f.picks?.length ?? 0} edge(s)`;
  switch (f.type) {
    case "sheetMetal":
      return f.sheetConvert
        ? `sheet metal from a part: ${f.picks?.filter((x) => x.ref.kind === "face").length ?? 0} wall(s), ${f.picks?.filter((x) => x.ref.kind === "edge").length ?? 0} rip(s), ${mm(p.thickness)} thick, bends R${p.radius} K ${p.kFactor}${f.flipSide ? ", metal outside the faces" : ""}`
        : `sheet metal from ${nameOf(f.sketchRef)}, ${mm(p.thickness)} thick, bends R${p.radius} K ${p.kFactor}${f.flipSide ? ", flipped" : ""} (a new part)`;
    case "flange":
      return `flange ${mm(p.length)} at ${p.angle ?? 90}°${f.flipSide ? " down" : " up"} on ${edges}${f.flangePosition ? `, ${f.flangePosition} flush with the edge` : ""}${p.inset && p.inset !== "0" ? `, ends shortened ${mm(p.inset)}` : ""}${f.mitreCorners ? ", mitred corners" : ""}${f.closeCorners ? ", closed corners" : ""}`;
    case "hem": {
      const h = f.hemDef;
      const kind = h?.kind === "rolled" ? `rolled hem ${p.rollAngle ?? 270}°` : `${h?.flattened ? "flat " : ""}hem ${mm(p.length)}`;
      return `${kind}${f.flipSide ? " (under)" : ""} on ${edges}${h?.alignment === "outer" ? ", outer" : ""}`;
    }
    case "tab":
      return `tab from ${nameOf(f.sketchRef)}${f.tabSubtract ? ", cut out of walls it runs into" : ""}`;
    case "bend":
      return `bend ${p.angle ?? 90}°${f.flipSide ? " down" : " up"} along the line in ${nameOf(f.sketchRef)}`;
    case "jog":
      return `jog ${mm(p.height)} ${f.flipSide ? "down" : "up"} at ${p.angle ?? 90}° along the line in ${nameOf(f.sketchRef)}`;
    case "cornerBreak":
      return `corner break, ${f.breakStyle === "chamfer" ? `cut off ${mm(p.size)}` : `rounded R${p.size}`}, on ${edges}`;
    default:
      return `${f.type}`;
  }
}

/** A sheet metal part's bends and flat pattern, for describe_design. */
export function sheetLine(flat: FlatPatternData): string {
  const pts = flat.boundary ? flat.boundary.flat() : flat.outline;
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const w = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const h = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
  const bends = flat.bends.map((b, i) => `B${i + 1} ${r2(b.angle)}° ${b.up ? "up" : "down"} R${r2(b.radius)}${b.allowance !== undefined ? ` (allowance ${r2(b.allowance)} mm)` : ""}`);
  return `sheet metal ${r2(flat.thickness)} mm thick, K ${r2(flat.k)}; ${bends.length ? `${bends.length} bend${bends.length === 1 ? "" : "s"}: ${bends.join(", ")}` : "no bends (flat)"}; flat pattern ${r2(w)} × ${r2(h)} mm${flat.holes.length ? `, ${flat.holes.length} hole(s)` : ""}${flat.notShown.length ? ` (not in the flat pattern: ${flat.notShown.length} later feature(s))` : ""}`;
}
