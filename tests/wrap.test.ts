/** Wrap's maths (src/model/wrap.ts), pure. */
import { describe, expect, it } from "vitest";
import { applyAffine, loopPoints, parseWrapDef, pieceAt, segmentPieces, signedArea, startingWrapPicks, toggleWrapFace, wrapLoop, wrapMakes, wrapPlacement, wrapProblem, wrapRegions, wrapVolume, wrappedPoint, type Vec3 } from "../src/model/wrap";
import { parsePick, type TopoPick } from "../src/geometry/topoRef";
import type { Segment } from "../src/sketch/regions";

const FRONT = { origin: [0, 0, 0] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 0, 1] as Vec3, n: [0, -1, 0] as Vec3 };
const CYL = { origin: [0, 0, 0] as Vec3, axis: [0, 0, 1] as Vec3, radius: 20 };
const L = (a: [number, number], b: [number, number]): Segment => ({ kind: "line", from: a, to: b });
const square: Segment[] = [L([0, 0], [10, 0]), L([10, 0], [10, 10]), L([10, 10], [0, 10]), L([0, 10], [0, 0])];

describe("wrap placement", () => {
  it("lays a Front sketch on the front of an upright rod, reading the right way from outside", () => {
    const pl = wrapPlacement(FRONT, CYL, true, [0, -1, 0], { x: 0, y: 0, angle: 0 });
    expect(pl.radial).toEqual([0, -1, 0]);
    expect(pl.round[0]).toBeCloseTo(1);
    // Sketch x runs round the surface (to +X seen from the front), y up the axis.
    expect(applyAffine(pl.affine, [3, 4])).toEqual([3, 4]);
    const p = wrappedPoint(pl, 0, 5, 1);
    expect(p[1]).toBeCloseTo(-21);
    expect(p[2]).toBeCloseTo(5);
    // A quarter of the way round, measured along the surface.
    const q = wrappedPoint(pl, (Math.PI * 20) / 2, 0);
    expect(q[0]).toBeCloseTo(20);
    expect(q[1]).toBeCloseTo(0);
  });

  it("puts shapes drawn over the rod where they're drawn (a sketch plane along the axis)", () => {
    // Front through the axis, its origin 50 to the side: the axis lies at sketch x = −50, landing on the face's front.
    const through = wrapPlacement({ ...FRONT, origin: [50, 0, 7] }, CYL, true, [0, -1, 0], { x: 0, y: 0, angle: 0 });
    expect(through.radial).toEqual([0, -1, 0]);
    expect(through.base).toEqual([0, 0, 7]);
    const at = applyAffine(through.affine, [-50, 3]);
    expect(at[0]).toBeCloseTo(0);
    expect(at[1]).toBeCloseTo(3);
    // A Front plane 50 in front of the axis: the side it's on.
    const front = wrapPlacement({ ...FRONT, origin: [30, -50, 0] }, CYL, true, [1, 0, 0], { x: 0, y: 0, angle: 0 });
    expect(front.radial).toEqual([0, -1, 0]);
    expect(applyAffine(front.affine, [-30, 0])[0]).toBeCloseTo(0);
    // Behind the axis (seen from behind): +Y, still where it's drawn.
    const back = wrapPlacement({ ...FRONT, origin: [30, 50, 0] }, CYL, true, [1, 0, 0], { x: 0, y: 0, angle: 0 });
    expect(back.radial).toEqual([0, 1, 0]);
    expect(applyAffine(back.affine, [-30, 0])[0]).toBeCloseTo(0);
  });

  it("starts where the rod is nearest the origin of a sketch across the axis", () => {
    const top = { origin: [50, 0, 7] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 1, 0] as Vec3, n: [0, 0, 1] as Vec3 };
    const pl = wrapPlacement(top, CYL, true, [0, -1, 0], { x: 0, y: 0, angle: 0 });
    expect(pl.radial).toEqual([1, 0, 0]);
    expect(pl.base).toEqual([0, 0, 7]);
    expect(applyAffine(pl.affine, [0, 0])).toEqual([0, 0]);
  });

  it("reads correctly from outside when the sketch faces the other way, and the boxes move, turn and flip", () => {
    const behind = wrapPlacement({ ...FRONT, origin: [0, 50, 0] }, CYL, true, [0, -1, 0], { x: 0, y: 0, angle: 0 });
    // Out is +Y there, so going round is −X: the sketch's x (+X) is mirrored to read from the back.
    expect(behind.round[0]).toBeCloseTo(-1);
    expect(applyAffine(behind.affine, [1, 0])[0]).toBeCloseTo(1);
    const moved = wrapPlacement(FRONT, CYL, true, [0, -1, 0], { x: 5, y: 2, angle: 90, flip: true });
    const p = applyAffine(moved.affine, [1, 0]);
    expect(p[0]).toBeCloseTo(5);
    expect(p[1]).toBeCloseTo(1);
    // Flipped: turned over before turning.
    const f = applyAffine(wrapPlacement(FRONT, CYL, true, [0, -1, 0], { x: 0, y: 0, angle: 0, flip: true }).affine, [1, 0]);
    expect(f[0]).toBeCloseTo(-1);
  });
});

describe("outline pieces", () => {
  it("keeps arcs, circles and ellipses exact", () => {
    for (const p of segmentPieces({ kind: "circle", center: [1, 2], radius: 3 })) {
      for (let i = 0; i <= 10; i++) {
        const q = pieceAt(p, i / 10);
        expect(Math.hypot(q[0] - 1, q[1] - 2)).toBeCloseTo(3, 12);
      }
    }
    const arc = segmentPieces({ kind: "arc", from: [5, 0], mid: [0, 5], to: [-5, 0] });
    expect(arc).toHaveLength(2);
    for (const p of arc) for (let i = 0; i <= 10; i++) expect(Math.hypot(...pieceAt(p, i / 10))).toBeCloseTo(5, 12);
    const el = segmentPieces({ kind: "ellipse", center: [0, 0], rx: 4, ry: 2, angle: 0.3 });
    for (const p of el) {
      const [x, y] = pieceAt(p, 0.37);
      const c = Math.cos(-0.3);
      const s = Math.sin(-0.3);
      const [a, b] = [x * c - y * s, x * s + y * c];
      expect((a / 4) ** 2 + (b / 2) ** 2).toBeCloseTo(1, 12);
    }
  });

  it("puts a loop's pieces in order and turns it the asked way round", () => {
    const shuffled: Segment[] = [square[2], { kind: "line", from: [10, 0], to: [0, 0] }, square[3], square[1]];
    const ccw = wrapLoop(shuffled, [1, 0, 0, 1, 0, 0], true);
    expect(signedArea(loopPoints(ccw))).toBeCloseTo(100);
    for (let i = 0; i < ccw.length; i++) expect(ccw[i].poles[ccw[i].poles.length - 1]).toEqual(ccw[(i + 1) % ccw.length].poles[0]);
    expect(signedArea(loopPoints(wrapLoop(square, [1, 0, 0, 1, 0, 0], false)))).toBeCloseTo(-100);
  });
});

describe("checks and sizes", () => {
  it("refuses shapes wider than the way round, and a depth to the axis", () => {
    const wide = wrapRegions([{ outer: [L([0, 0], [130, 0]), L([130, 0], [130, 1]), L([130, 1], [0, 1]), L([0, 1], [0, 0])], holes: [] }], [1, 0, 0, 1, 0, 0]);
    expect(wrapProblem(wide, 20, { makes: "emboss", convex: true, depth: 1 })).toMatch(/too wide/);
    const ok = wrapRegions([{ outer: square, holes: [] }], [1, 0, 0, 1, 0, 0]);
    expect(wrapProblem(ok, 20, { makes: "emboss", convex: true, depth: 1 })).toBeNull();
    expect(wrapProblem(ok, 20, { makes: "deboss", convex: true, depth: 20 })).toMatch(/middle/);
    expect(wrapProblem(ok, 20, { makes: "emboss", convex: false, depth: 25 })).toMatch(/middle/);
    expect(wrapProblem(ok, 20, { makes: "deboss", convex: false, depth: 25 })).toBeNull();
    expect(wrapProblem([], 20, { makes: "surface", convex: true })).toMatch(/no closed shapes/);
  });

  it("works out the exact volume", () => {
    // A whole ring: area 2πR × h, 1 mm out = π((R+1)² − R²) × h.
    expect(wrapVolume(2 * Math.PI * 20 * 10, 20, 1, true)).toBeCloseTo(Math.PI * (21 * 21 - 400) * 10, 9);
    expect(wrapVolume(2 * Math.PI * 20 * 10, 20, 1, false)).toBeCloseTo(Math.PI * (400 - 19 * 19) * 10, 9);
  });

  it("says what it makes, reads its options and sorts the faces it starts with", () => {
    expect(wrapMakes({ operation: "add" })).toBe("emboss");
    expect(wrapMakes({ operation: "remove", wrap: {} })).toBe("deboss");
    expect(wrapMakes({ operation: "add", wrap: { mode: "surface" } })).toBe("surface");
    const round: TopoPick = { partId: "a", ref: { kind: "face", surface: "CYLINDRE", center: [0, 0, 0], normal: [0, 0, 0] } };
    const flat: TopoPick = { partId: "b", ref: { kind: "face", surface: "PLANE", center: [0, 0, 1], normal: [0, 0, 1] } };
    expect(startingWrapPicks([flat, round])).toEqual({ picks: [round], wrap: { faces: [flat] } });
    expect(startingWrapPicks([])).toEqual({ picks: [], wrap: {} });
    const same = (x: TopoPick, y: TopoPick) => x.partId === y.partId;
    expect(toggleWrapFace({}, flat, same)).toEqual({ faces: [flat] });
    expect(toggleWrapFace({ faces: [flat] }, flat, same)).toEqual({ faces: [] });
    expect(parseWrapDef({ mode: "imprint", flip: true, faces: [flat, "junk"], odd: 3 }, parsePick)).toEqual({ mode: "imprint", flip: true, faces: [flat] });
    expect(parseWrapDef({ mode: "bad" }, parsePick)).toEqual({});
    expect(parseWrapDef(null, parsePick)).toBeUndefined();
  });
});
