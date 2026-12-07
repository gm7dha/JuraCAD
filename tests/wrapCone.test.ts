/** Wrap onto cones: the maths (src/model/wrap.ts), pure. */
import { describe, expect, it } from "vitest";
import {
  applyAffine,
  CONE_FIT,
  coneUV,
  conePieces,
  coneWrapVolume,
  developedInverseRho,
  pieceAt,
  startingWrapPicks,
  wrapConePlacement,
  wrapConeProblem,
  wrapPlacement,
  wrapRegions,
  wrappedPoint,
  type BezierPiece,
  type Vec3,
} from "../src/model/wrap";
import type { TopoPick } from "../src/geometry/topoRef";
import type { Pt, Segment } from "../src/sketch/regions";

// A cone standing on its wide end: tip at z = 80, widening downwards, radius 30 at z = 0.
const ANGLE = Math.atan(30 / 80);
const CONE = { apex: [0, 0, 80] as Vec3, axis: [0, 0, -1] as Vec3, angle: ANGLE };
const FRONT = { origin: [0, -50, 0] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 0, 1] as Vec3, n: [0, -1, 0] as Vec3 };
const L = (a: Pt, b: Pt): Segment => ({ kind: "line", from: a, to: b });
const rect = (x0: number, y0: number, x1: number, y1: number): Segment[] => [L([x0, y0], [x1, y0]), L([x1, y0], [x1, y1]), L([x1, y1], [x0, y1]), L([x0, y1], [x0, y0])];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** A point's place on a cone: how far it is off it, square to it (outward +). */
const offCone = (p: Vec3) => Math.hypot(p[0], p[1]) * Math.cos(ANGLE) - (80 - p[2]) * Math.sin(ANGLE);

/** A cubic B-spline with every inner knot of multiplicity 3 (cone pieces): its point at parameter x. */
function splineAt(c: ReturnType<typeof conePieces>, x: number): Pt {
  let i = c.knots.findIndex((_, j) => j + 1 < c.knots.length && x <= c.knots[j + 1]);
  if (i < 0) i = c.knots.length - 2;
  const f = (x - c.knots[i]) / (c.knots[i + 1] - c.knots[i]);
  const g = 1 - f;
  const p = c.poles.slice(3 * i, 3 * i + 4);
  return [0, 1].map((j) => g * g * g * p[0][j] + 3 * g * g * f * p[1][j] + 3 * g * f * f * p[2][j] + f * f * f * p[3][j]) as Pt;
}

describe("wrap onto a cone", () => {
  it("anchors a Front sketch on the cone level with its origin, the drawing upright", () => {
    const pl = wrapConePlacement(FRONT, CONE, true, [0, -15, 40], [0, -1, 0], { x: 0, y: 0, angle: 0 });
    expect(pl.cone!.slant).toBeCloseTo(80 / Math.cos(ANGLE), 9);
    expect(pl.radius).toBeCloseTo(30, 9);
    expect(pl.radial).toEqual([0, -1, 0]);
    // Up the drawing runs up the slant towards the tip (t is away from the tip, so it's turned round).
    const up = applyAffine(pl.affine, [0, 10]);
    expect(up[1]).toBeCloseTo(-10);
    const p = wrappedPoint(pl, ...up);
    expect(p[2]).toBeCloseTo(10 * Math.cos(ANGLE), 9);
    expect(p[1]).toBeLessThan(0);
    // Across the drawing runs to +X seen from the front.
    expect(wrappedPoint(pl, ...applyAffine(pl.affine, [5, 0]))[0]).toBeGreaterThan(0);
  });

  it("moves round the cone at the same height, measured at the anchor's ring", () => {
    const pl = wrapConePlacement(FRONT, CONE, true, [0, -15, 40], [0, -1, 0], { x: 0, y: 0, angle: 0 });
    for (const x of [15, 47, -60, 188.5 + 20]) {
      const moved = wrapConePlacement(FRONT, CONE, true, [0, -15, 40], [0, -1, 0], { x, y: 0, angle: 0 });
      const a = wrappedPoint(pl, ...applyAffine(pl.affine, [0, 10]));
      const b = wrappedPoint(moved, ...applyAffine(moved.affine, [0, 10]));
      expect(b[2]).toBeCloseTo(a[2], 9);
      const r = Math.hypot(a[0], a[1]);
      // (Round runs to −X here: the cone narrows upwards, so the drawing is turned round on it.)
      const turned = Math.atan2(-b[0], -b[1]) - Math.atan2(-a[0], -a[1]);
      const round = 2 * Math.PI * 30;
      // x mm round the bottom ring (radius 30) = x / 30 radians, whole turns aside.
      const want = ((((x / 30) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      expect(turned).toBeCloseTo(want, 9);
      expect(r).toBeGreaterThan(0);
      expect(round).toBeGreaterThan(x - 30);
    }
  });

  it("unrolls exactly: every point on the cone, distances along the surface kept", () => {
    const pl = wrapConePlacement(FRONT, CONE, true, [0, -15, 40], [0, -1, 0], { x: 0, y: 0, angle: 0 });
    for (const [s, t] of [[0, 0], [20, -30], [-50, -10], [5, 40]] as Pt[]) {
      expect(Math.abs(offCone(wrappedPoint(pl, s, t)))).toBeLessThan(1e-9);
      expect(offCone(wrappedPoint(pl, s, t, 2))).toBeCloseTo(2, 9);
      // A tiny step in the flat is the same length on the cone (an isometry).
      const h = 1e-4;
      for (const d of [[h, 0], [0, h], [h, h]] as Pt[]) {
        const a = wrappedPoint(pl, s, t);
        const b = wrappedPoint(pl, s + d[0], t + d[1]);
        expect(dist(a, b) / Math.hypot(d[0], d[1])).toBeCloseTo(1, 6);
      }
    }
    // The way round at the anchor's ring is 2π·30: a full turn of the sector is 2π·slant·sin α.
    const [u] = coneUV(ANGLE, pl.cone!.slant, 1e-6, 0);
    expect(u * 30).toBeCloseTo(1e-6, 12);
  });

  it("fits each piece within the tolerance in the cone's own (u, v)", () => {
    const slant = 80 / Math.cos(ANGLE);
    const pieces: BezierPiece[] = [
      { poles: [[-40, -20], [40, -60]] },
      { poles: [[0, -5], [30, -5], [30, -40], [0, -45]] },
      // A quarter circle (rational).
      { poles: [[10, -30], [10, -20], [0, -20]], weights: [1, Math.SQRT1_2, 1] },
    ];
    for (const p of pieces) {
      const c = conePieces(p, ANGLE, slant);
      expect(c.poles.length).toBe(3 * (c.knots.length - 1) + 1);
      expect(c.knots[0]).toBe(0);
      expect(c.knots[c.knots.length - 1]).toBe(1);
      for (let i = 0; i <= 400; i++) {
        const x = i / 400;
        const got = splineAt(c, x);
        const want = (([s, t]) => coneUV(ANGLE, slant, s, t))(pieceAt(p, x));
        const rho = want[1] + slant;
        // Measured on the surface: round at the radius there, and along the slant.
        expect(Math.hypot((got[0] - want[0]) * rho * Math.sin(ANGLE), got[1] - want[1])).toBeLessThan(CONE_FIT * 1.01);
      }
    }
  });

  it("works out ∬ dA/ρ exactly and the exact volume", () => {
    const slant = 85;
    const poly: Pt[] = [[-10, -20], [10, -20], [10, -10], [-10, -10]];
    // Gauss–Legendre over the rectangle.
    const g = [-0.9324695142, -0.6612093865, -0.2386191861, 0.2386191861, 0.6612093865, 0.9324695142];
    const w = [0.1713244924, 0.3607615730, 0.4679139346, 0.4679139346, 0.3607615730, 0.1713244924];
    let sum = 0;
    g.forEach((a, i) => g.forEach((b, j) => (sum += w[i] * w[j] * 50 / Math.hypot(10 * a, slant - 15 + 5 * b))));
    expect(developedInverseRho(poly, slant)).toBeCloseTo(sum, 6);
    // Clockwise = minus.
    expect(developedInverseRho([...poly].reverse(), slant)).toBeCloseTo(-sum, 9);
    // Nearly flat (a tiny angle, far from the tip): ≈ a cylinder's ((R + h)² − R²)/2R × A.
    expect(coneWrapVolume(200, 200 / 1000, 1e-3, 1, true)).toBeCloseTo(200 + 0.5 * (200 / 1000) / Math.tan(1e-3), 6);
  });

  it("refuses shapes past the tip, more than once round, or too deep", () => {
    const pl = wrapConePlacement(FRONT, CONE, true, [0, -15, 40], [0, -1, 0], { x: 0, y: 0, angle: 0 });
    const cone = pl.cone!;
    const ok = wrapRegions([{ outer: rect(-10, 10, 10, 20), holes: [] }], pl.affine);
    expect(wrapConeProblem(ok, cone, { depth: 1, makes: "emboss", convex: true })).toBeNull();
    const pastTip = wrapRegions([{ outer: rect(-10, 70, 10, 90), holes: [] }], pl.affine);
    expect(wrapConeProblem(pastTip, cone, { makes: "emboss", convex: true })).toMatch(/tip/);
    const wide = wrapRegions([{ outer: rect(-300, 2, 300, 4), holes: [] }], pl.affine);
    expect(wrapConeProblem(wide, cone, { makes: "emboss", convex: true })).toMatch(/too wide/);
    // Engraved into the cone (or raised inside a cone-shaped hole) past where it meets the axis.
    expect(wrapConeProblem(ok, cone, { depth: 30, makes: "deboss", convex: true })).toMatch(/middle/);
    expect(wrapConeProblem(ok, cone, { depth: 30, makes: "emboss", convex: true })).toBeNull();
    expect(wrapConeProblem(ok, cone, { depth: 30, makes: "emboss", convex: false })).toMatch(/middle/);
  });

  it("starts a new Wrap on a clicked cone, and leaves cylinders' placement as it was", () => {
    const cone: TopoPick = { partId: "p", ref: { kind: "face", surface: "CONE", center: [0, 0, 0], normal: [0, 0, 0], area: 1, rel: [0, 0, 0] } as unknown as TopoPick["ref"] };
    expect(startingWrapPicks([cone]).picks).toEqual([cone]);
    const cyl = wrapPlacement(FRONT, { origin: [0, 0, 0], axis: [0, 0, 1], radius: 20 }, true, [0, -1, 0], { x: 0, y: 0, angle: 0 });
    expect("cone" in cyl).toBe(false);
  });
});
