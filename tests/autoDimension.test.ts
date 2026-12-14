import { describe, expect, it } from "vitest";

import { autoDimensions, autoDimensionSheet, centredLeader, chainFits, rowSide, clearAngle, LEADER_APART, ORDINATE_PITCH, outlinePoints, spreadLabels } from "../src/drawing/autoDimension";
import { measureDim, resolveDim } from "../src/drawing/dimensions";
import type { ViewProjection } from "../src/kernel/protocol";

/** A view with these outline corners (as edges round the outline) and circles. */
function view(kind: string, corners: [number, number][], circles: ViewProjection["circles"] = []): ViewProjection {
  const points: number[] = [];
  const visible: number[][] = [];
  corners.forEach(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % corners.length];
    points.push(x, y, nx, ny);
    visible.push([x, y, nx, ny]);
  });
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    kind,
    visible,
    hidden: [],
    circles,
    points,
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
}

let n = 0;
const id = () => `d${n++}`;
const sizes = (dims: ReturnType<typeof autoDimensions>, projections: Record<string, ViewProjection>) =>
  dims.map((d) => `${d.view} ${d.type} ${Math.round(measureDim(d, resolveDim(d, projections[d.view])) * 1000) / 1000}`).sort();

describe("auto dimension", () => {
  // An L-shaped bracket: 40 wide, 30 deep, 20 high with a 10 high step at x = 15; a Ø6 hole at (30, 15) seen from the top.
  const front = view("front", [
    [0, 0],
    [40, 0],
    [40, 10],
    [15, 10],
    [15, 20],
    [0, 20],
  ]);
  const top = view(
    "top",
    [
      [0, 0],
      [40, 0],
      [40, 30],
      [0, 30],
    ],
    [{ cx: 30, cy: 15, r: 3, hidden: false, full: true }],
  );
  const right = view("right", [
    [0, 0],
    [30, 0],
    [30, 20],
    [0, 20],
  ]);
  const projections = { front, top, right };

  it("dimensions each direction once, the step, the hole's size and where it is", () => {
    const dims = autoDimensions(projections, ["front", "top", "right", "iso"], [], 1, id);
    expect(sizes(dims, projections)).toEqual([
      "front horizontal 15", // the step
      "front horizontal 40", // overall width
      "front vertical 10",
      "front vertical 20", // overall height
      "top diameter 6",
      "top horizontal 30", // the hole's centre from the left, where it shows as a circle
      "top vertical 15", // and from the front edge
      "top vertical 30", // overall depth
    ]);
    // The right view repeats nothing.
    expect(dims.some((d) => d.view === "right")).toBe(false);
  });

  it("stacks the rows outwards, shortest nearest the view", () => {
    const dims = autoDimensions(projections, ["front", "top"], [], 2, id).filter((d) => d.view === "front" && d.type === "horizontal");
    const offsets = dims.map((d) => d.offset);
    // Above the front view (the top view sits below it): the step's row first, then the overall width.
    expect(offsets).toEqual([(20 - 20) * 2 + 10, (20 - 10) * 2 + 17]);
  });

  it("doesn't repeat what's already there", () => {
    const first = autoDimensions(projections, ["front", "top"], [], 1, id);
    const again = autoDimensions(projections, ["front", "top"], first, 1, id);
    expect(again).toEqual([]);
  });

  it("puts hole positions in the top view when there's no front view", () => {
    const dims = autoDimensions(projections, ["top", "right"], [], 1, id);
    expect(sizes(dims, projections)).toEqual(["right vertical 20", "top diameter 6", "top horizontal 30", "top horizontal 40", "top vertical 15", "top vertical 30"]);
  });

  it("leaves out hidden edges", () => {
    const withHole = { ...front, points: [...front.points, 27, 0, 27, 10, 33, 0, 33, 10], hidden: [[27, 0, 27, 10], [33, 0, 33, 10]] };
    const dims = autoDimensions({ front: withHole }, ["front"], [], 1, id);
    expect(dims.filter((d) => d.type === "horizontal").length).toBe(2);
  });

  it("gives rounded corners a radius, and leaves their ends out of the outline", () => {
    // A 20 × 10 plate with its top-right corner rounded R3.
    const plate = view(
      "front",
      [
        [0, 0],
        [20, 0],
        [20, 7],
        [17, 10],
        [0, 10],
      ],
      [{ cx: 17, cy: 7, r: 3, hidden: false, full: false }],
    );
    expect(outlinePoints(plate).length).toBe(3);
    const dims = autoDimensions({ front: plate }, ["front"], [], 1, id);
    expect(sizes(dims, { front: plate })).toEqual(["front horizontal 20", "front radius 3", "front vertical 10"]);
  });

  it("chains evenly spaced holes, with the overall size outside", () => {
    // A 50 × 10 strip with four Ø4 holes 10 apart, starting 10 from the left.
    const strip = view(
      "top",
      [
        [0, 0],
        [50, 0],
        [50, 10],
        [0, 10],
      ],
      [10, 20, 30, 40].map((cx) => ({ cx, cy: 5, r: 2, hidden: false, full: true })),
    );
    const dims = autoDimensions({ top: strip }, ["top"], [], 1, id).filter((d) => d.type === "horizontal");
    expect(sizes(dims, { top: strip })).toEqual(["top horizontal 10", "top horizontal 10", "top horizontal 10", "top horizontal 10", "top horizontal 50"]);
    // The chain shares one row; the overall size sits further out.
    const overall = dims.find((d) => Math.abs(measureDim(d, resolveDim(d, strip)) - 50) < 1e-6)!;
    const chain = dims.filter((d) => d !== overall);
    // (Below the top view, each line sits `offset` below the lower of its two points.)
    const lineY = (d: (typeof dims)[number]) => Math.min(d.a.at[1], d.b!.at[1]) + d.offset;
    expect(new Set(chain.map(lineY)).size).toBe(1);
    expect(lineY(overall)).toBeLessThan(lineY(chain[0]));
  });

  it("uses ordinates instead of a chain whose numbers wouldn't fit in their links (a nut's corners on a small sheet)", () => {
    const strip = view(
      "top",
      [
        [0, 0],
        [50, 0],
        [50, 10],
        [0, 10],
      ],
      [10, 20, 30, 40].map((cx) => ({ cx, cy: 5, r: 2, hidden: false, full: true })),
    );
    // At 1:2.5 the 10 mm links are 4 mm on paper: "10" (≈ 6 mm with room) doesn't fit.
    const dims = autoDimensions({ top: strip }, ["top"], [], 0.4, id).filter((d) => d.type !== "diameter" && (d.axis ?? "h") === "h" && d.type !== "vertical");
    expect(dims.every((d) => d.type === "ordinate")).toBe(true);
    expect(dims.length).toBe(6);
    expect(chainFits([10, 20, 30, 50], 1)).toBe(true);
    expect(chainFits([10, 20, 30, 50], 0.4)).toBe(false);
  });

  it("leans a centred hole's callout away from the rows of sizes (up and left on a first-angle top view)", () => {
    const shown = ["front", "top", "right", "iso"];
    expect(rowSide("top", "v", false, shown)).toBe("right");
    expect(rowSide("top", "h", false, shown)).toBe("below");
    expect(centredLeader("top", false, shown)).toBe(135);
    // A washer seen from the top: its hole's size points up-left, clear of the sizes to the right and below.
    const washer = view("top", [[-8, -8], [8, -8], [8, 8], [-8, 8]], [{ cx: 0, cy: 0, r: 4, hidden: false, full: true }]);
    const size = autoDimensions({ top: washer }, ["top"], [], 1, id).find((d) => d.type === "diameter")!;
    expect(size.angle).toBe(centredLeader("top", false, ["top"]));
  });

  it("uses ordinate dimensions when there are many uneven positions", () => {
    const plate = view(
      "top",
      [
        [0, 0],
        [60, 0],
        [60, 10],
        [0, 10],
      ],
      [7, 15, 26, 41].map((cx) => ({ cx, cy: 5, r: 1, hidden: false, full: true })),
    );
    const dims = autoDimensions({ top: plate }, ["top"], [], 1, id).filter((d) => d.type === "ordinate");
    expect(sizes(dims, { top: plate })).toEqual(["top ordinate 0", "top ordinate 15", "top ordinate 26", "top ordinate 41", "top ordinate 60", "top ordinate 7"]);
    // Running it again adds nothing.
    const all = autoDimensions({ top: plate }, ["top"], [], 1, id);
    expect(autoDimensions({ top: plate }, ["top"], all, 1, id)).toEqual([]);
  });

  it("spreads ordinate numbers that would be printed on top of each other", () => {
    // Holes at 7, 15, 26, 28 and 30 on a 60 mm plate at 1:1: 26, 28 and 30 are closer than their numbers are tall.
    const plate = view(
      "top",
      [
        [0, 0],
        [60, 0],
        [60, 10],
        [0, 10],
      ],
      [7, 15, 26, 28, 30].map((cx) => ({ cx, cy: 5, r: 1, hidden: false, full: true })),
    );
    const dims = autoDimensions({ top: plate }, ["top"], [], 1, id).filter((d) => d.type === "ordinate");
    expect(sizes(dims, { top: plate })).toEqual(["top ordinate 0", "top ordinate 15", "top ordinate 26", "top ordinate 28", "top ordinate 30", "top ordinate 60", "top ordinate 7"]);
    const label = (d: (typeof dims)[number]) => d.b!.at[0] + (d.textAlong ?? 0);
    const spots = dims.map(label).sort((a, b) => a - b);
    for (let k = 1; k < spots.length; k++) expect(spots[k] - spots[k - 1]).toBeGreaterThanOrEqual(ORDINATE_PITCH - 1e-6);
    // Those with room stay put; the crowded three are spread evenly round the middle one.
    expect(dims.filter((d) => d.textAlong).map((d) => d.b!.at[0]).sort((a, b) => a - b)).toEqual([26, 30]);
    expect(label(dims.find((d) => d.b!.at[0] === 26)!)).toBeCloseTo(28 - ORDINATE_PITCH, 6);
  });

  it("spreads labels only as far as they must go", () => {
    expect(spreadLabels([0, 10, 20], 4)).toEqual([0, 10, 20]);
    expect(spreadLabels([5, 4], 4)).toEqual([6.5, 2.5]);
    // Spreading one group can push it into the next: both become one, spread round their middle.
    const out = spreadLabels([0, 1, 2, 7], 4);
    expect(out.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([-3.5, 0.5, 4.5, 8.5]);
  });

  it("dimensions a threaded rod by its size, not each turn of the thread", () => {
    // A rod 10 wide, 40 long (side view), its thread modelled as a zigzag of short straight edges up both sides.
    const zig = (x0: number, dx: number): [number, number][] => Array.from({ length: 17 }, (_, k): [number, number] => [x0 + (k % 2 ? dx : 0), 4 + k * 2]);
    const corners: [number, number][] = [[0, 0], [10, 0], ...zig(10, -0.8), [10, 40], [0, 40], ...zig(0, 0.8).reverse()];
    const front: ViewProjection = { ...view("front", corners), threadMarks: [{ line: [0.8, 4, 0.8, 36], hidden: false }, { line: [9.2, 4, 9.2, 36], hidden: false }] };
    const dims = autoDimensions({ front }, ["front"], [], 1, id);
    // Width, length, and where the thread starts and ends — no dimension to each crest.
    expect(sizes(dims, { front })).toEqual(["front horizontal 10", "front vertical 36", "front vertical 4", "front vertical 40"]);
  });

  it("dimensions a coil (only curves) by its overall size", () => {
    // A helix seen from the side: long curved polylines and no straight edges.
    const wave = (x: number) => Array.from({ length: 41 }, (_, k) => [x + 2 * Math.sin(k / 3), k / 2]).flat();
    const v: ViewProjection = { kind: "front", visible: [wave(5), wave(15)], hidden: [], circles: [], points: [5, 0, 5 + 2 * Math.sin(40 / 3), 20, 15, 0, 15 + 2 * Math.sin(40 / 3), 20, 7, 7, 13, 13], bounds: [3, 0, 17, 20] };
    expect(autoDimensions({ front: v }, ["front"], [], 1, id).length).toBeLessThanOrEqual(4);
  });

  it("gives a plate rounded at every corner its overall sizes (it has no corners to measure from)", () => {
    // The top view of a 60 × 40 plate with R4 corners and two holes, at (±15, ±8): straight edges end where the
    // rounded corners start. Its depth (40) used to be left out, the holes only measured from each other.
    const arc = (cx: number, cy: number, a0: number): number[] => [0, 1, 2, 3, 4].flatMap((k) => [cx + 4 * Math.cos(a0 + (k * Math.PI) / 8), cy + 4 * Math.sin(a0 + (k * Math.PI) / 8)]);
    const straight = [
      [-26, -20, 26, -20],
      [30, -16, 30, 16],
      [26, 20, -26, 20],
      [-30, 16, -30, -16],
    ];
    const corners = [arc(26, -16, -Math.PI / 2), arc(26, 16, 0), arc(-26, 16, Math.PI / 2), arc(-26, -16, Math.PI)];
    const top: ViewProjection = {
      kind: "top",
      visible: [...straight, ...corners],
      hidden: [],
      circles: [
        ...[[26, -16], [26, 16], [-26, 16], [-26, -16]].map(([cx, cy]) => ({ cx, cy, r: 4, hidden: false, full: false })),
        { cx: 15, cy: 8, r: 1.7, hidden: false, full: true },
        { cx: -15, cy: -8, r: 1.7, hidden: false, full: true },
      ],
      points: straight.flat(),
      bounds: [-30, -20, 30, 20],
    };
    const front = view("front", [
      [-30, 0],
      [30, 0],
      [30, 10],
      [-30, 10],
    ]);
    const projections = { front, top };
    const dims = sizes(autoDimensions(projections, ["front", "top"], [], 1, id), projections);
    expect(dims).toContain("top vertical 40");
    expect(dims).toContain("top vertical 12"); // the nearer hole from the front edge
    expect(dims).toContain("top horizontal 15"); // the left hole from the left edge
    expect(dims).toContain("front horizontal 60");
  });

  it("doesn't take where a rounded corner meets a flat side for a corner (its side view)", () => {
    // A 60 × 5 plate with R4 upright corners, seen from the front: the rounded corners' top and bottom edges are seen
    // edge-on, carrying straight on into the flat side's edges at x = 4 and 56, where tangent edges run up.
    const edges = [
      [0, 0, 0, 5],
      [60, 0, 60, 5],
      [0, 5, 2, 5, 4, 5],
      [4, 5, 56, 5],
      [60, 5, 58, 5, 56, 5],
      [0, 0, 2, 0, 4, 0],
      [4, 0, 56, 0],
      [60, 0, 58, 0, 56, 0],
    ];
    const tangent = [
      [4, 0, 4, 5],
      [56, 0, 56, 5],
    ];
    const visible = [...edges, ...tangent];
    const front: ViewProjection = {
      kind: "front",
      visible,
      tangent: tangent.map((l) => l.slice()),
      hidden: [],
      circles: [],
      points: visible.flatMap((l) => [l[0], l[1], l[l.length - 2], l[l.length - 1]]),
      bounds: [0, 0, 60, 5],
    };
    expect(outlinePoints(front).map((q) => q[0]).sort((a, b) => a - b)).toEqual([0, 0, 60, 60]);
    const projections = { front };
    const dims = sizes(autoDimensions(projections, ["front"], [], 1, id), projections);
    expect(dims).toEqual(["front horizontal 60", "front vertical 5"]);
  });

  it("doesn't dimension where a rounded top edge, seen end-on, runs smoothly into the sides (no '1' or '39')", () => {
    // A 40 × 20 block, its top edges rounded R1, from the front: each round's end is an arc (drawn as chords, twice —
    // the front and back edges of the round lie on top of each other) arriving tangentially at a side and the top.
    const arc = (cx: number, cy: number, from: number, to: number) => {
      const pts: number[] = [];
      for (let k = 0; k <= 8; k++) {
        const a = from + ((to - from) * k) / 8;
        pts.push(cx + Math.cos(a), cy + Math.sin(a));
      }
      return pts;
    };
    const visible = [
      [0, 0, 40, 0],
      [0, 0, 0, 19],
      [40, 0, 40, 19],
      [1, 20, 39, 20],
      arc(1, 19, Math.PI, Math.PI / 2),
      arc(1, 19, Math.PI, Math.PI / 2),
      arc(39, 19, 0, Math.PI / 2),
    ];
    const front: ViewProjection = { kind: "front", visible, hidden: [], circles: [], points: visible.flatMap((l) => [l[0], l[1], l[l.length - 2], l[l.length - 1]]), bounds: [0, 0, 40, 20] };
    expect(outlinePoints(front)).toEqual([
      [0, 0],
      [40, 0],
    ]);
    const projections = { front };
    expect(sizes(autoDimensions(projections, ["front"], [], 1, id), projections)).toEqual(["front horizontal 40", "front vertical 20"]);
  });

  it("turns a second size's leader away from the first at the same centre, so their words don't meet", () => {
    // A hole with a rounded rim from above: R5 (the hole) and R6 (where the round meets the top) share a centre.
    const top = view("top", [[0, 0], [40, 0], [40, 30], [0, 30]], [
      { cx: 0, cy: 15, r: 5, hidden: false, full: false },
      { cx: 0, cy: 15, r: 5, hidden: false, full: false },
      { cx: 0, cy: 15, r: 6, hidden: false, full: false },
    ]);
    const dims = autoDimensions({ top }, ["top"], [], 1, id).filter((d) => d.type === "radius");
    expect(dims.map((d) => d.r)).toEqual([5, 6]);
    const gap = Math.abs((((dims[0].angle! - dims[1].angle!) % 360) + 540) % 360 - 180);
    expect(gap).toBeGreaterThanOrEqual(LEADER_APART);
    expect(clearAngle(45, [])).toBe(45);
    expect(clearAngle(180, [180])).toBe(-145);
    expect(clearAngle(0, [0, 35])).toBe(-35);
  });
  it("gives an assembly drawing only its overall sizes, one per direction", () => {
    const views = ["front", "top", "right", "iso"].map((kind) => ({ id: `v-${kind}`, kind: kind as "front" }));
    const asm = autoDimensionSheet(projections, { views, source: { kind: "assembly", id: "a1" } }, [], 1, id);
    expect(sizes(asm, projections)).toEqual(["front horizontal 40", "front vertical 20", "top vertical 30"]);
    // The same views of a part keep every step and hole.
    const part = autoDimensionSheet(projections, { views, source: { kind: "part", id: "p1" } }, [], 1, id);
    expect(part.length).toBe(8);
  });
});
