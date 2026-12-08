/**
 * Closed loops of mates (Onshape's loop closing): four-bar linkages, a slider-crank, loops that
 * can't close, limits inside a loop, sub-assemblies in a loop — all against the sums done by hand.
 */
import { describe, expect, it } from "vitest";

import { settleSolved } from "../src/assembly/assembly";
import { dragTargetOf, planDrag, withDragChange, type DragChange } from "../src/assembly/drag";
import type { Frame } from "../src/assembly/connectors";
import { applyPlacement, IDENTITY, type Placement, type Vec3 } from "../src/assembly/math";
import { solveAssembly, solveWithParts, type SolveResult } from "../src/assembly/mates";
import { emptyDocument } from "../src/model/document";
import { getCurrentScope, setCurrentScope } from "../src/model/expr";
import type { PartMesh } from "../src/kernel/protocol";
import type { Assembly, Instance, Mate, MateType } from "../src/model/types";

const DEG = Math.PI / 180;
const inst = (id: string, fixed = false, placement: Placement = IDENTITY): Instance => ({ id, partId: `p_${id}`, name: id, placement, fixed });
const pick = { partId: "p", ref: { kind: "face" as const, surface: "PLANE", center: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 } };
function mate(id: string, type: MateType, a: string, b: string, values: Record<string, string> = {}, extra: Partial<Mate> = {}): Mate {
  return { id, name: id, type, a: { instanceId: a, pick }, b: { instanceId: b, pick }, flip: true, values, ...extra };
}
/** A connector at (x, y, 0) with Z up and X along +X. */
const at = (x: number, y = 0, z: Vec3 = [0, 0, 1], xAxis: Vec3 = [1, 0, 0]): Frame => ({ origin: [x, y, 0], z, x: xAxis });
const lookup = (frames: Record<string, [Frame, Frame]>) => (m: Mate, side: "a" | "b") => frames[m.id]?.[side === "a" ? 0 : 1] ?? null;
const dist = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const fmt = (v: number) => String(Math.round(v * 1e9) / 1e9);

// ---------------------------------------------------------------------------
// Four-bar linkage: ground pivots O2 = (0, 0) and O4 = (d, 0); crank a, coupler b, rocker c.

const A = 40;
const B = 120;
const C = 80;
const D = 100;

/** Where the coupler meets the rocker for crank angle θ2: the circles about the crank's pin (b) and O4 (c); `upper` picks the branch. */
function rockerPin(theta2: number, upper: boolean, a = A, b = B, c = C, d = D): Vec3 | null {
  const p: Vec3 = [a * Math.cos(theta2 * DEG), a * Math.sin(theta2 * DEG), 0];
  const q: Vec3 = [d, 0, 0];
  const s = dist(p, q);
  const along = (b * b - c * c + s * s) / (2 * s);
  const h2 = b * b - along * along;
  if (h2 < 0) return null;
  const h = Math.sqrt(h2);
  const ux = (q[0] - p[0]) / s;
  const uy = (q[1] - p[1]) / s;
  const mx = p[0] + along * ux;
  const my = p[1] + along * uy;
  // Left of p→q is "upper" here (p→q runs roughly +x).
  return upper ? [mx - h * uy, my + h * ux, 0] : [mx + h * uy, my - h * ux, 0];
}

const frames4 = (a = A, b = B, c = C, d = D) => ({
  m1: [at(0), at(0)] as [Frame, Frame],
  m2: [at(a), at(0)] as [Frame, Frame],
  m3: [at(d), at(0)] as [Frame, Frame],
  m4: [at(b), at(c)] as [Frame, Frame],
});

/** A four-bar put together at crank angle θ2 (upper branch), mate amounts consistent. */
function fourBar(theta2: number, a = A, b = B, c = C, d = D): Assembly {
  const pin = rockerPin(theta2, true, a, b, c, d)!;
  const crankPin: Vec3 = [a * Math.cos(theta2 * DEG), a * Math.sin(theta2 * DEG), 0];
  const t3 = Math.atan2(pin[1] - crankPin[1], pin[0] - crankPin[0]) / DEG;
  const t4 = Math.atan2(pin[1], pin[0] - d) / DEG;
  return {
    id: "fb",
    name: "Four-bar",
    instances: [inst("ground", true), inst("crank"), inst("coupler"), inst("rocker")],
    mates: [
      mate("m1", "revolute", "ground", "crank", { angle: fmt(theta2) }),
      mate("m2", "revolute", "crank", "coupler", { angle: fmt(t3 - theta2) }),
      mate("m3", "revolute", "ground", "rocker", { angle: fmt(t4) }),
      mate("m4", "revolute", "coupler", "rocker", { angle: fmt(t4 - t3) }),
    ],
  };
}

const withAngle = (asm: Assembly, id: string, key: string, value: number): Assembly => ({
  ...asm,
  mates: asm.mates!.map((m) => (m.id === id ? { ...m, values: { ...m.values, [key]: fmt(value) } } : m)),
});

/** The assembly with the solve stored back (as the app does after a drag), so the next solve starts from there. */
function settle(asm: Assembly, r: SolveResult): Assembly {
  const doc = settleSolved({ ...emptyDocument(), assemblies: [asm] }, asm.id, r);
  return doc.assemblies![0];
}

function expectClosed(r: SolveResult, theta2: number, upper: boolean) {
  expect(r.mateErrors).toEqual({});
  const want = rockerPin(theta2, upper)!;
  const fromRocker = applyPlacement(r.placements.rocker, [C, 0, 0]);
  const fromCoupler = applyPlacement(r.placements.coupler, [B, 0, 0]);
  expect(dist(fromRocker, want)).toBeLessThan(1e-4);
  expect(dist(fromCoupler, want)).toBeLessThan(1e-4);
  // The crank stays at the angle it was driven to.
  const crankPin = applyPlacement(r.placements.crank, [A, 0, 0]);
  expect(dist(crankPin, [A * Math.cos(theta2 * DEG), A * Math.sin(theta2 * DEG), 0])).toBeLessThan(1e-6);
}

describe("four-bar linkage", () => {
  it("is already closed as put together: nothing moves", () => {
    const asm = fourBar(60);
    const r = solveAssembly(asm, lookup(frames4()));
    expectClosed(r, 60, true);
    expect(r.adjusted).toEqual({});
  });

  it("turning the crank (its hinge's amount) moves the coupler and rocker to where the sums say", () => {
    const asm = withAngle(fourBar(60), "m1", "angle", 90);
    const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
    expectClosed(r, 90, true);
    // Rocker angle by hand.
    const pin = rockerPin(90, true)!;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    expect(((r.adjusted!.m3.angle - t4 + 540) % 360) - 180).toBeCloseTo(0, 4);
  });

  it("a crank angle set by a variable drives the linkage (and is never changed to close it)", () => {
    const before = getCurrentScope();
    try {
      setCurrentScope({ ...before, crank: 100 });
      const asm: Assembly = { ...fourBar(60), mates: fourBar(60).mates!.map((m) => (m.id === "m1" ? { ...m, values: { angle: "crank" } } : m)) };
      // No hold given: only the other hinges move.
      const r = solveAssembly(asm, lookup(frames4()));
      expectClosed(r, 100, true);
      expect(r.adjusted!.m1).toBeUndefined();
    } finally {
      setCurrentScope(before);
    }
  });

  it("goes all the way round in small steps, staying on the same branch", () => {
    let asm = fourBar(0);
    for (let theta = 10; theta <= 720; theta += 10) {
      asm = withAngle(asm, "m1", "angle", theta);
      const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
      expectClosed(r, theta, true);
      asm = settle(asm, r);
    }
  });

  it("keeps the other branch when it was put together that way", () => {
    // The crossed (lower) branch at 60°.
    const pin = rockerPin(60, false)!;
    const crankPin: Vec3 = [A * Math.cos(60 * DEG), A * Math.sin(60 * DEG), 0];
    const t3 = Math.atan2(pin[1] - crankPin[1], pin[0] - crankPin[0]) / DEG;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    let asm = fourBar(60);
    asm = withAngle(withAngle(withAngle(asm, "m2", "angle", t3 - 60), "m3", "angle", t4), "m4", "angle", t4 - t3);
    for (let theta = 70; theta <= 400; theta += 15) {
      asm = withAngle(asm, "m1", "angle", theta);
      const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
      expectClosed(r, theta, false);
      asm = settle(asm, r);
    }
  });

  it("dragging the rocker (its hinge held) turns the crank to match", () => {
    const pin = rockerPin(60, true)!;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    const asm = withAngle(fourBar(60), "m3", "angle", t4 + 4);
    const r = solveAssembly(asm, lookup(frames4()), { hold: ["m3"] });
    expect(r.mateErrors).toEqual({});
    const rocker = applyPlacement(r.placements.rocker, [C, 0, 0]);
    const coupler = applyPlacement(r.placements.coupler, [B, 0, 0]);
    expect(dist(rocker, coupler)).toBeLessThan(1e-4);
    // The rocker sits where it was dragged to.
    const want: Vec3 = [D + C * Math.cos((t4 + 4) * DEG), C * Math.sin((t4 + 4) * DEG), 0];
    expect(dist(rocker, want)).toBeLessThan(1e-6);
    // Every link keeps its length.
    const crankPin = applyPlacement(r.placements.crank, [A, 0, 0]);
    expect(dist(crankPin, [0, 0, 0])).toBeCloseTo(A, 6);
    expect(dist(crankPin, coupler)).toBeCloseTo(B, 6);
  });

  it("a parallel clamp (a parallelogram) keeps its top level as it swings", () => {
    // Two equal arms of 50 on pivots 80 apart, a bar across their tops.
    const frames = { m1: [at(0), at(0)], m2: [at(50), at(0)], m3: [at(80), at(0)], m4: [at(80), at(50)] } as Record<string, [Frame, Frame]>;
    const asm: Assembly = {
      id: "pc",
      name: "Clamp",
      instances: [inst("ground", true), inst("crank"), inst("coupler"), inst("rocker")],
      mates: [
        mate("m1", "revolute", "ground", "crank", { angle: "120" }),
        mate("m2", "revolute", "crank", "coupler", { angle: "-90" }),
        mate("m3", "revolute", "ground", "rocker", { angle: "90" }),
        mate("m4", "revolute", "coupler", "rocker", { angle: "90" }),
      ],
    };
    const r = solveAssembly(asm, lookup(frames), { hold: ["m1"] });
    expect(r.mateErrors).toEqual({});
    const left = applyPlacement(r.placements.coupler, [0, 0, 0]);
    const right = applyPlacement(r.placements.coupler, [80, 0, 0]);
    expect(left[1]).toBeCloseTo(right[1], 6);
    expect(right[0] - left[0]).toBeCloseTo(80, 6);
    expect(left[0]).toBeCloseTo(50 * Math.cos(120 * DEG), 6);
  });
});

// ---------------------------------------------------------------------------
// Slider-crank: crank r about the origin, rod L, slider sliding along X.

describe("slider-crank", () => {
  const R = 30;
  const L = 100;
  const sliderX = (theta: number) => R * Math.cos(theta * DEG) + Math.sqrt(L * L - (R * Math.sin(theta * DEG)) ** 2);
  const frames = {
    m1: [at(0), at(0)],
    m2: [at(R), at(0)],
    // The slider slides along the ground's +X (a connector whose Z points along X).
    m3: [at(0, 0, [1, 0, 0], [0, 1, 0]), at(0, 0, [1, 0, 0], [0, 1, 0])],
    m4: [at(L), at(0)],
  } as Record<string, [Frame, Frame]>;
  const build = (theta: number): Assembly => {
    const x = sliderX(theta);
    const pin: Vec3 = [R * Math.cos(theta * DEG), R * Math.sin(theta * DEG), 0];
    const rod = Math.atan2(-pin[1], x - pin[0]) / DEG;
    return {
      id: "sc",
      name: "Slider-crank",
      instances: [inst("ground", true), inst("crank"), inst("rod"), inst("slider")],
      mates: [
        mate("m1", "revolute", "ground", "crank", { angle: fmt(theta) }),
        mate("m2", "revolute", "crank", "rod", { angle: fmt(rod - theta) }),
        mate("m3", "slider", "ground", "slider", { distance: fmt(x) }),
        mate("m4", "revolute", "rod", "slider", { angle: fmt(-rod) }),
      ],
    };
  };

  it("puts the slider where the sums say as the crank turns", () => {
    let asm = build(20);
    for (let theta = 30; theta <= 380; theta += 25) {
      asm = withAngle(asm, "m1", "angle", theta);
      const r = solveAssembly(asm, lookup(frames), { hold: ["m1"] });
      expect(r.mateErrors).toEqual({});
      expect(r.placements.slider.position[0]).toBeCloseTo(sliderX(theta), 4);
      expect(Math.abs(r.placements.slider.position[1])).toBeLessThan(1e-6);
      expect(dist(applyPlacement(r.placements.rod, [L, 0, 0]), r.placements.slider.position)).toBeLessThan(1e-4);
      asm = settle(asm, r);
    }
  });

  it("dragging the slider (its distance held) turns the crank", () => {
    const asm = withAngle(build(60), "m3", "distance", sliderX(60) - 5);
    const r = solveAssembly(asm, lookup(frames), { hold: ["m3"] });
    expect(r.mateErrors).toEqual({});
    expect(r.placements.slider.position[0]).toBeCloseTo(sliderX(60) - 5, 6);
    const pin = applyPlacement(r.placements.crank, [R, 0, 0]);
    expect(dist(pin, [0, 0, 0])).toBeCloseTo(R, 6);
    expect(dist(pin, r.placements.slider.position)).toBeCloseTo(L, 5);
  });

  it("a slider dragged past where the rod reaches stops there (as a drag stops at a dead point)", () => {
    const asm = withAngle(build(0), "m3", "distance", R + L + 20);
    const r = solveAssembly(asm, lookup(frames), { hold: ["m3"] });
    expect(r.mateErrors).toEqual({});
    // As far out as the crank and rod reach, all in a line.
    expect(r.placements.slider.position[0]).toBeGreaterThan(R + L - 0.5);
    expect(r.placements.slider.position[0]).toBeLessThanOrEqual(R + L + 1e-6);
    expect(r.loops).toHaveLength(1);
    expect(r.loops![0].closed).toBe(true);
    expect([...r.loops![0].mates].sort()).toEqual(["m1", "m2", "m3", "m4"]);
  });
});

// ---------------------------------------------------------------------------

describe("loops that can't close", () => {
  it("a four-bar whose links are too short to reach names the mates", () => {
    // Crank 40 + coupler 30 + rocker 20 can't span pivots 100 apart.
    const asm = fourBar(60);
    const r = solveAssembly(asm, lookup(frames4(A, 30, 20, D)));
    const bad = Object.keys(r.mateErrors);
    expect(bad.length).toBeGreaterThan(0);
    expect(r.mateErrors[bad[0]]).toMatch(/loop/);
    expect(r.mateErrors[bad[0]]).toMatch(/m\d/);
    expect(r.adjusted).toEqual({});
    // The parts that could be placed are where their mates put them, not thrown far away.
    for (const id of ["crank", "coupler", "rocker"]) expect(Math.hypot(...r.placements[id].position)).toBeLessThan(300);
  });

  it("a part fastened to two fixed parts that agree is fine; that disagree, is said", () => {
    const two = (gap: string): Assembly => ({
      id: "t",
      name: "T",
      instances: [inst("left", true), inst("right", true, { position: [100, 0, 0], rotation: [0, 0, 0, 1] }), inst("bar")],
      mates: [mate("m1", "fastened", "left", "bar"), mate("m2", "fastened", "right", "bar", { gap })],
    });
    const frames = { m1: [at(0), at(0)], m2: [at(0), at(100)] } as Record<string, [Frame, Frame]>;
    expect(solveAssembly(two("0"), lookup(frames)).mateErrors).toEqual({});
    expect(solveAssembly(two("3"), lookup(frames)).mateErrors.m2).toMatch(/can't be met/);
  });
});

describe("limits inside a loop", () => {
  it("a loop is closed within the limits when it can be", () => {
    const pin = rockerPin(90, true)!;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    const base = fourBar(60);
    const asm: Assembly = {
      ...withAngle(base, "m1", "angle", 90),
      mates: withAngle(base, "m1", "angle", 90).mates!.map((m) => (m.id === "m3" ? { ...m, limits: { angle: { min: "0", max: String(Math.ceil(t4) + 1) } } } : m)),
    };
    const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
    expectClosed(r, 90, true);
    expect(r.adjusted!.m3.angle).toBeLessThanOrEqual(Math.ceil(t4) + 1);
  });

  it("driving the crank past where a limit lets the rocker go stops the crank there", () => {
    const pin = rockerPin(90, true)!;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    const max = Math.floor(t4) - 5;
    const base = withAngle(fourBar(60), "m1", "angle", 90);
    const asm: Assembly = { ...base, mates: base.mates!.map((m) => (m.id === "m3" ? { ...m, limits: { angle: { min: "0", max: String(max) } } } : m)) };
    const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
    expect(r.mateErrors).toEqual({});
    expect(r.adjusted!.m3.angle).toBeCloseTo(max, 6);
    expect(r.adjusted!.m1.angle).toBeLessThan(90);
  });

  it("a limit that stops a loop closing at all is named", () => {
    // Every hinge limited so the crank can't move from 90° and the rocker can't reach.
    const pin = rockerPin(90, true)!;
    const t4 = Math.atan2(pin[1], pin[0] - D) / DEG;
    const base = withAngle(fourBar(60), "m1", "angle", 90);
    const asm: Assembly = {
      ...base,
      mates: base.mates!.map((m) =>
        m.id === "m1" ? { ...m, limits: { angle: { min: "90", max: "90" } } } : m.id === "m3" ? { ...m, limits: { angle: { min: "0", max: String(Math.floor(t4) - 10) } } } : m,
      ),
    };
    const r = solveAssembly(asm, lookup(frames4()), { hold: ["m1"] });
    expect(Object.values(r.mateErrors).join(" ")).toMatch(/m[13] \(Angle\).* reached/);
    expect(r.adjusted).toEqual({});
    expect(r.loops![0].closed).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Sub-assemblies inside a loop, on parts with their own mate connectors (PartMesh.connectors).

describe("a rigid sub-assembly in a loop", () => {
  const conn = (id: string, x: number): PartMesh["connectors"] extends (infer T)[] | undefined ? T : never => ({ id, name: id, origin: [x, 0, 0], x: [1, 0, 0], z: [0, 0, 1] });
  const parts = [
    { id: "groundP", connectors: [conn("o2", 0), conn("o4", D)] },
    { id: "crankP", connectors: [conn("pivot", 0), conn("pin", A)] },
    { id: "barP", connectors: [conn("start", 0), conn("end", 60)] },
    { id: "rockerP", connectors: [conn("pivot", 0), conn("pin", C)] },
  ] as unknown as PartMesh[];
  const end = (instanceId: string, partId: string, c: string, path?: string[]) => ({
    instanceId,
    ...(path ? { path } : {}),
    pick: { partId, ref: { kind: "face" as const, surface: "PLANE", center: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 } },
    connector: c,
  });
  // The coupler (120 long) is a sub-assembly: two 60 mm bars fastened end to end.
  const coupler: Assembly = {
    id: "cp",
    name: "Coupler",
    instances: [
      { id: "b1", partId: "barP", name: "Bar <1>", placement: IDENTITY, fixed: true },
      { id: "b2", partId: "barP", name: "Bar <2>", placement: IDENTITY, fixed: false },
    ],
    mates: [{ id: "f", name: "Fasten", type: "fastened", a: end("b1", "barP", "end"), b: end("b2", "barP", "start"), flip: true, values: {} }],
  };
  const top = (theta2: number): Assembly => {
    const fb = fourBar(theta2);
    const ids: Record<string, [ReturnType<typeof end>, ReturnType<typeof end>]> = {
      m1: [end("ground", "groundP", "o2"), end("crank", "crankP", "pivot")],
      m2: [end("crank", "crankP", "pin"), end("coupler", "", "start", ["b1"])],
      m3: [end("ground", "groundP", "o4"), end("rocker", "rockerP", "pivot")],
      m4: [end("coupler", "", "end", ["b2"]), end("rocker", "rockerP", "pin")],
    };
    return {
      ...fb,
      instances: [
        { id: "ground", partId: "groundP", name: "Ground", placement: IDENTITY, fixed: true },
        { id: "crank", partId: "crankP", name: "Crank", placement: IDENTITY, fixed: false },
        { id: "coupler", partId: "", subAssembly: "cp", name: "Coupler <1>", placement: IDENTITY, fixed: false },
        { id: "rocker", partId: "rockerP", name: "Rocker", placement: IDENTITY, fixed: false },
      ],
      mates: fb.mates!.map((m) => {
        const [a, b] = ids[m.id];
        const fixedPart = (c: ReturnType<typeof end>) => (c.path ? { ...c, pick: { ...c.pick, partId: "barP" } } : c);
        return { ...m, a: fixedPart(a), b: fixedPart(b) };
      }),
    };
  };

  it("closes through the sub-assembly as the crank turns", () => {
    let asm = top(30);
    for (let theta = 40; theta <= 200; theta += 20) {
      asm = withAngle(asm, "m1", "angle", theta);
      const r = solveWithParts(asm, parts, { hold: ["m1"], assemblies: [asm, coupler] });
      expect(r.mateErrors).toEqual({});
      const want = rockerPin(theta, true)!;
      expect(dist(applyPlacement(r.placements.rocker, [C, 0, 0]), want)).toBeLessThan(1e-4);
      // The coupler's far end (the second bar's end, 120 from its start) is on the rocker's pin.
      expect(dist(applyPlacement(r.placements.coupler, [B, 0, 0]), want)).toBeLessThan(1e-4);
      asm = settle(asm, r);
    }
  });
});

describe("assemblies with no loops", () => {
  it("are placed exactly as before (nothing adjusted)", () => {
    const asm: Assembly = {
      id: "n",
      name: "N",
      instances: [inst("ground", true), inst("crank"), inst("coupler")],
      mates: [mate("m1", "revolute", "ground", "crank", { angle: "33" }), mate("m2", "revolute", "crank", "coupler", { angle: "-12" })],
    };
    const r = solveAssembly(asm, lookup({ m1: [at(0), at(0)], m2: [at(A), at(0)] }));
    expect(r.mateErrors).toEqual({});
    expect(r.adjusted).toEqual({});
    expect(applyPlacement(r.placements.coupler, [0, 0, 0])[0]).toBeCloseTo(A * Math.cos(33 * DEG), 12);
  });
});

describe("performance", () => {
  it("fifty parts in a chain of four-bars solves quickly", () => {
    // 12 four-bars side by side (48 parts + ground), each with its own loop.
    const instances: Instance[] = [inst("ground", true)];
    const mates: Mate[] = [];
    const frames: Record<string, [Frame, Frame]> = {};
    const one = fourBar(60);
    for (let k = 0; k < 12; k++) {
      const shift = 300 * k;
      for (const id of ["crank", "coupler", "rocker"]) instances.push(inst(`${id}${k}`));
      for (const m of one.mates!) {
        const rename = (x: string) => (x === "ground" ? x : `${x}${k}`);
        mates.push({ ...m, id: `${m.id}_${k}`, name: `${m.id}_${k}`, a: { ...m.a, instanceId: rename(m.a.instanceId) }, b: { ...m.b, instanceId: rename(m.b.instanceId) } });
        const f = frames4()[m.id as keyof ReturnType<typeof frames4>];
        frames[`${m.id}_${k}`] = m.a.instanceId === "ground" ? [at(f[0].origin[0] + shift), f[1]] : f;
      }
    }
    let asm: Assembly = { id: "big", name: "Big", instances, mates };
    for (let k = 0; k < 12; k++) asm = withAngle(asm, `m1_${k}`, "angle", 75);
    const t0 = Date.now();
    const r = solveAssembly(asm, lookup(frames), { hold: Array.from({ length: 12 }, (_, k) => `m1_${k}`) });
    const took = Date.now() - t0;
    expect(r.mateErrors).toEqual({});
    for (let k = 0; k < 12; k++) {
      const want = rockerPin(75, true)!;
      expect(dist(applyPlacement(r.placements[`rocker${k}`], [C, 0, 0]), [want[0] + 300 * k, want[1], 0])).toBeLessThan(1e-4);
    }
    // Generous: CI machines are busy.
    expect(took).toBeLessThan(20000);
    // Dragging one coupler 20 mm moves only its own linkage, and quickly enough to follow a pointer.
    const settled = settle(asm, r);
    const grab = applyPlacement(r.placements.coupler5, [B / 2, 0, 0]);
    const t1 = Date.now();
    const dragged = solveAssembly(settled, lookup(frames), { dragTarget: { instance: "coupler5", local: [B / 2, 0, 0], point: [grab[0] + 20, grab[1], 0] } });
    const tookDrag = Date.now() - t1;
    expect(dragged.mateErrors).toEqual({});
    expect(dragged.loops!.every((l) => l.closed)).toBe(true);
    // (The others only settle the thousandths their stored amounts were rounded to.)
    for (let k = 0; k < 12; k++) {
      const moved = dist(dragged.placements[`coupler${k}`].position, r.placements[`coupler${k}`].position);
      if (k === 5) expect(moved).toBeGreaterThan(5);
      else expect(moved).toBeLessThan(0.01);
    }
    expect(tookDrag).toBeLessThan(20000);
    console.log(`(50 parts: solve ${took} ms, a drag ${tookDrag} ms)`);
  });
});

describe("dragging a part in a loop by a point", () => {
  it("the coupler follows the pointer along the path the linkage allows, every loop kept closed", () => {
    const asm = fourBar(60);
    const solved = solveAssembly(asm, lookup(frames4()));
    // Grab the coupler halfway along and pull it 15 mm up.
    const grab = applyPlacement(solved.placements.coupler, [B / 2, 0, 0]);
    const plan = planDrag(asm, solved, lookup(frames4()), "coupler", grab, [0, 0, 1]);
    expect("plan" in plan).toBe(true);
    const change = (plan as { plan: { update: (r: { origin: Vec3; dir: Vec3 }) => DragChange | null } }).plan.update({ origin: [grab[0], grab[1] + 15, 100], dir: [0, 0, -1] });
    expect(change?.kind).toBe("target");
    const r = solveAssembly(withDragChange(asm, change), lookup(frames4()), { dragTarget: dragTargetOf(change)! });
    expect(r.mateErrors).toEqual({});
    expect(r.loops?.map((l) => l.closed)).toEqual([true]);
    // The links keep their lengths: crank pin 40 from O2, rocker pin 80 from O4, 120 apart.
    const crankPin = applyPlacement(r.placements.crank, [A, 0, 0]);
    const rockerAt = applyPlacement(r.placements.rocker, [C, 0, 0]);
    expect(dist(crankPin, [0, 0, 0])).toBeCloseTo(A, 6);
    expect(dist(rockerAt, [D, 0, 0])).toBeCloseTo(C, 6);
    expect(dist(applyPlacement(r.placements.coupler, [0, 0, 0]), crankPin)).toBeLessThan(1e-6);
    expect(dist(applyPlacement(r.placements.coupler, [B, 0, 0]), rockerAt)).toBeLessThan(1e-4);
    // It moved towards the pointer (up), and nearer to it than it started.
    const now = applyPlacement(r.placements.coupler, [B / 2, 0, 0]);
    const want: Vec3 = [grab[0], grab[1] + 15, 0];
    expect(dist(now, want)).toBeLessThan(dist(grab, want) - 1);
    // …as near as the linkage lets it get (the coupler's midpoint, round the crank angles near where it was).
    let best = Infinity;
    for (let t = 20; t <= 100; t += 0.02) {
      const cp: Vec3 = [A * Math.cos(t * DEG), A * Math.sin(t * DEG), 0];
      const rp = rockerPin(t, true)!;
      best = Math.min(best, dist([(cp[0] + rp[0]) / 2, (cp[1] + rp[1]) / 2, 0], want));
    }
    expect(dist(now, want)).toBeLessThan(best + 0.01);
    // Stored as the app stores a drag: the next solve, with no drag, leaves it there.
    const again = solveAssembly(settle(asm, r), lookup(frames4()));
    expect(dist(applyPlacement(again.placements.coupler, [B / 2, 0, 0]), now)).toBeLessThan(1e-3);
  });

  it("the rocker dragged right round keeps the linkage on its branch", () => {
    let asm = fourBar(60);
    for (let k = 0; k < 6; k++) {
      const solved = solveAssembly(asm, lookup(frames4()));
      const grab = applyPlacement(solved.placements.crank, [A, 0, 0]);
      const plan = planDrag(asm, solved, lookup(frames4()), "crank", grab, [0, 0, 1]);
      // Pull the crank's pin a quarter turn on round its pivot.
      const turn = Math.atan2(grab[1], grab[0]) + Math.PI / 4;
      const change = (plan as { plan: { update: (r: { origin: Vec3; dir: Vec3 }) => DragChange | null } }).plan.update({ origin: [A * Math.cos(turn), A * Math.sin(turn), 50], dir: [0, 0, -1] });
      const r = solveAssembly(asm, lookup(frames4()), { dragTarget: dragTargetOf(change)! });
      expect(r.mateErrors).toEqual({});
      const pin = applyPlacement(r.placements.crank, [A, 0, 0]);
      expect(Math.hypot(pin[0] - A * Math.cos(turn), pin[1] - A * Math.sin(turn))).toBeLessThan(1e-3);
      const theta = Math.atan2(pin[1], pin[0]) / DEG;
      expect(dist(applyPlacement(r.placements.rocker, [C, 0, 0]), rockerPin(theta, true)!)).toBeLessThan(1e-3);
      asm = settle(asm, r);
    }
  });

  it("parts not in a loop are dragged the old way (by their mate's amount)", () => {
    const asm: Assembly = { id: "n", name: "N", instances: [inst("ground", true), inst("crank")], mates: [mate("m1", "revolute", "ground", "crank", { angle: "0" })] };
    const solved = solveAssembly(asm, lookup({ m1: [at(0), at(0)] }));
    const plan = planDrag(asm, solved, lookup({ m1: [at(0), at(0)] }), "crank", [A, 0, 0], [0, 0, 1]);
    const change = (plan as { plan: { update: (r: { origin: Vec3; dir: Vec3 }) => DragChange | null } }).plan.update({ origin: [0, A, 50], dir: [0, 0, -1] });
    expect(change?.kind).toBe("mate");
  });
});

describe("describe_assembly's loops", () => {
  it("says a closed loop closes (not a problem), and an open one points at the mate's problem", async () => {
    const { loopsText } = await import("../src/mcp/assemblyTools");
    const asm = fourBar(60);
    const ok = loopsText(asm, solveAssembly(asm, lookup(frames4())))!;
    expect(ok).toMatch(/Loops of mates/);
    expect(ok).toMatch(/m4 → .*: closes/);
    expect(ok).not.toMatch(/PROBLEM/);
    const bad = loopsText(asm, solveAssembly(asm, lookup(frames4(A, 30, 20, D))))!;
    expect(bad).toMatch(/doesn't close/);
    expect(loopsText(asm, { placements: {}, mateErrors: {}, drivenBy: {} })).toBeNull();
  });
});
