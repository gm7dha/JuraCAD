import { describe, expect, it } from "vitest";

import { FLAT_HEM_RADIUS, hemFlatLength, hemShape, mostRoll, type HemShape } from "../src/sheetmetal/hem";
import { flatPattern, foldSheet, outlinesTouch, wallPoint, type FlangeSpec, type Frame3, type SheetSpec } from "../src/sheetmetal/sheet";
import { addFeature, createFeature, emptyDocument, parseDocument } from "../src/model/document";
import { hemParamKeys, visibleParamKeys } from "../src/model/features";
import type { Segment } from "../src/sketch/regions";

const top: Frame3 = { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
const rect = (x0: number, y0: number, x1: number, y1: number): Segment[] => [
  { kind: "line", from: [x0, y0], to: [x1, y0] },
  { kind: "line", from: [x1, y0], to: [x1, y1] },
  { kind: "line", from: [x1, y1], to: [x0, y1] },
  { kind: "line", from: [x0, y1], to: [x0, y0] },
];
const T = 2;
const K = 0.45;
const spec = (flanges: FlangeSpec[], extra: Partial<SheetSpec> = {}): SheetSpec => ({ thickness: T, radius: 2, k: K, base: { frame: top, outer: rect(0, 0, 100, 50), holes: [] }, flanges, ...extra });
/** A hem's FlangeSpec on the right edge (x = 100) from its worked-out shape. */
const hemOn = (h: HemShape, extra: Partial<FlangeSpec> = {}): FlangeSpec => ({
  id: "h",
  wall: "base",
  edge: 1,
  length: 0,
  angle: h.angle,
  down: false,
  hem: true,
  radius: h.radius,
  straight: h.straight,
  ...(h.rolled ? { rolled: true } : {}),
  ...(h.outer ? { position: "outside" as const } : {}),
  ...extra,
});
const maxX = (pts: [number, number][]) => Math.max(...pts.map((p) => p[0]));

describe("hem shapes", () => {
  it("keeps the first Hem's meaning when it has no type (length = the flat part)", () => {
    expect(hemShape(undefined, { length: 8, gap: 0 }, T)).toEqual({ radius: FLAT_HEM_RADIUS, angle: 180, straight: 8, rolled: false, outer: false });
    expect(hemShape(undefined, { length: 8, gap: 3 }, T)).toMatchObject({ radius: 1.5, straight: 8 });
  });

  it("measures a straight hem's length from the outside of the fold", () => {
    const flat = hemShape({ kind: "straight", flattened: true }, { length: 8, gap: 0 }, T) as HemShape;
    expect(flat.radius).toBe(FLAT_HEM_RADIUS);
    expect(flat.straight).toBeCloseTo(8 - (0.05 + T), 9);
    const round = hemShape({ kind: "straight" }, { length: 8, gap: 0, radius: 1 }, T) as HemShape;
    expect(round).toMatchObject({ radius: 1, angle: 180, straight: 5, rolled: false });
    expect(hemShape({ kind: "straight" }, { length: 3, gap: 0, radius: 1 }, T)).toMatch(/too short.*more than 3\.01 mm/);
  });

  it("rolls past a half turn, but never back into the sheet", () => {
    expect(hemShape({ kind: "rolled" }, { length: 8, gap: 0, radius: 2, rollAngle: 270 }, T)).toEqual({ radius: 2, angle: 270, straight: 0, rolled: true, outer: false });
    expect(hemShape({ kind: "rolled" }, { length: 8, gap: 0, radius: 2, rollAngle: 180 }, T)).toMatch(/more than 180°/);
    // The roll's outside at angle a is (r + T)(1 − cos a) above the bottom: it reaches the top face T at cos a = r / (r + T).
    const most = mostRoll(2, T);
    expect(most).toBeCloseTo(360 - (Math.acos((2 - 0.01) / 4) * 180) / Math.PI, 9);
    expect(most).toBeGreaterThan(299);
    expect(hemShape({ kind: "rolled" }, { length: 8, gap: 0, radius: 2, rollAngle: 330 }, T)).toMatch(/runs back into the sheet.*Use 299° or less/);
  });

  it("shows the boxes each type uses", () => {
    const keys = (d: Parameters<typeof hemParamKeys>[0]) => [...visibleParamKeys({ type: "hem", hemDef: d } as never)].sort();
    expect(keys(undefined)).toEqual(["gap", "inset", "length"]);
    expect(keys({ kind: "straight", flattened: true })).toEqual(["gap", "inset", "length"]);
    expect(keys({ kind: "straight" })).toEqual(["inset", "length", "radius"]);
    expect(keys({ kind: "rolled" })).toEqual(["inset", "radius", "rollAngle"]);
  });
});

describe("hems in the sheet", () => {
  it("adds the bend allowance and the flat part to the flat pattern (K-factor)", () => {
    const h = hemShape({ kind: "straight" }, { length: 8, gap: 0, radius: 1 }, T) as HemShape;
    const f = foldSheet(spec([hemOn(h)]));
    expect(f.errors).toEqual({});
    expect(f.bends).toHaveLength(1);
    expect(f.bends[0].angle).toBe(180);
    const allowance = Math.PI * (1 + K * T);
    expect(f.bends[0].allowance).toBeCloseTo(allowance, 9);
    const flat = flatPattern(f);
    expect(maxX(flat.outline)).toBeCloseTo(100 + allowance + 5, 9);
    expect(hemFlatLength(h, T, K)).toBeCloseTo(allowance + 5, 9);
    expect(flat.bends.map((b) => [b.angle, b.radius, b.up])).toEqual([[180, 1, true]]);
    // Folded back over the sheet, its end 8 mm in from the fold's outside (x = 100 + 1 + 2).
    const leg = f.walls[1];
    expect(wallPoint(leg.frame, [0, 5])[0]).toBeCloseTo(100 - 5, 9);
    expect(wallPoint(leg.frame, [0, 0])[2]).toBeCloseTo(2 * (1 + T), 9);
  });

  it("cuts the wall back for an outer hem, so the fold's outside is where the edge was", () => {
    const h = hemShape({ kind: "straight", alignment: "outer" }, { length: 8, gap: 0, radius: 1 }, T) as HemShape;
    const f = foldSheet(spec([hemOn(h)]));
    expect(f.errors).toEqual({});
    expect(f.trims).toHaveLength(1);
    const b = f.bends[0];
    expect(b.start[0] + (1 + T)).toBeCloseTo(100, 9);
    const flat = flatPattern(f);
    expect(maxX(flat.outline)).toBeCloseTo(100 + hemFlatLength(h, T, K), 9);
    expect(maxX(flat.outline)).toBeCloseTo(97 + Math.PI * (1 + K * T) + 5, 9);
  });

  it("rolls an edge with no wall after it; the flat pattern has just the bend's strip", () => {
    const h = hemShape({ kind: "rolled" }, { length: 0, gap: 0, radius: 2, rollAngle: 270 }, T) as HemShape;
    const f = foldSheet(spec([hemOn(h)]));
    expect(f.errors).toEqual({});
    expect(f.walls).toHaveLength(1);
    expect(f.bends).toHaveLength(1);
    const allowance = 1.5 * Math.PI * (2 + K * T);
    const flat = flatPattern(f);
    expect(maxX(flat.outline)).toBeCloseTo(100 + allowance, 9);
    // The plate's corners and the strip's two far corners (the hem's edge carries straight on).
    expect(flat.outline).toHaveLength(6);
    expect(hemFlatLength(h, T, K)).toBeCloseTo(allowance, 9);
    // Shortened at each end, it still goes round its notches.
    const inset = foldSheet(spec([hemOn(h, { inset: 5 })]));
    expect(inset.errors).toEqual({});
    expect(flatPattern(inset).outline.length).toBeGreaterThan(8);
  });

  it("won't hem an edge that's already bent", () => {
    const flange: FlangeSpec = { id: "f", wall: "base", edge: 1, length: 20, angle: 90, down: false };
    const h = hemShape({ kind: "straight", flattened: true }, { length: 8, gap: 0 }, T) as HemShape;
    expect(foldSheet(spec([flange, hemOn(h)])).errors.h).toMatch(/already has a flange/);
  });
});

describe("tabs", () => {
  it("must touch the wall they're joined to", () => {
    const wall = rect(0, 0, 100, 50);
    expect(outlinesTouch(wall, rect(90, 10, 120, 40))).toBe(true);
    expect(outlinesTouch(wall, rect(100, 10, 120, 40))).toBe(true);
    expect(outlinesTouch(wall, rect(10, 10, 20, 20))).toBe(true);
    expect(outlinesTouch(wall, rect(100.5, 10, 120, 40))).toBe(false);
    // Crossing it without a corner inside the other.
    expect(outlinesTouch(wall, rect(40, -10, 60, 60))).toBe(true);
  });

  it("joins a tab onto the wall it touches, or says it doesn't", () => {
    const ok = foldSheet(spec([], { tabs: [{ id: "t", wall: "base", outline: rect(100, 10, 120, 40), holes: [], subtract: true }] }));
    expect(ok.errors).toEqual({});
    expect(ok.walls[0].tabs?.map((t) => t.subtract)).toEqual([true]);
    const away = foldSheet(spec([], { tabs: [{ id: "t", wall: "base", outline: rect(101, 10, 120, 40), holes: [] }] }));
    expect(away.errors.t).toMatch(/doesn't touch the wall/);
    expect(away.walls[0].tabs).toBeUndefined();
  });
});

describe("saving hems and tabs", () => {
  it("starts new hems as Onshape's (straight, folded flat) and keeps their type and the tab's choice in the file", () => {
    let doc = emptyDocument();
    const h = { ...createFeature(doc, "hem"), id: "h" };
    expect(h.hemDef).toEqual({ kind: "straight", flattened: true });
    const rolled = { ...createFeature(doc, "hem"), id: "r", hemDef: { kind: "rolled" as const, alignment: "outer" as const } };
    const t = { ...createFeature(doc, "tab"), id: "t", tabSubtract: true };
    doc = [h, rolled, t].reduce(addFeature, doc);
    const back = parseDocument(JSON.parse(JSON.stringify(doc)))!;
    expect(back.features.map((f) => f.hemDef)).toEqual([{ kind: "straight", flattened: true }, { kind: "rolled", alignment: "outer" }, undefined]);
    expect(back.features[2].tabSubtract).toBe(true);
    // A hem saved before the types: none given, so it builds as it always did.
    const old = parseDocument(JSON.parse(JSON.stringify({ ...doc, features: [{ id: "o", name: "Hem 1", type: "hem", operation: "add", suppressed: false, params: { length: "8", gap: "0", inset: "0" }, picks: [] }] })))!;
    expect(old.features[0].hemDef).toBeUndefined();
    expect(old.features[0].tabSubtract).toBeUndefined();
  });
});
