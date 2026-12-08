/**
 * Bug hunt 3 (sketching), through the sketch tools (the controller) as the view drives them.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { emptyDocument, historyOf } from "../src/model/document";
import { useStore } from "../src/model/store";
import { SketchController, type SketchPointer } from "../src/sketch/controller";
import { addLine, curvePoints, pointPos, setDimensionValue } from "../src/sketch/ops";
import { intersections } from "../src/sketch/tools";
import type { SketchData } from "../src/sketch/types";

const s = () => useStore.getState();
const d = (): SketchData => s().editing!.draft.sketch!.data;
// 0.1 mm a pixel: a point is picked within 0.9 mm, a curve within 0.6 mm.
const m = (x: number, y: number, shift = false): SketchPointer => ({ x, y, mmPerPx: 0.1, shift, ctrl: false });
const click = (c: SketchController, x: number, y: number) => {
  c.pointerMove(m(x, y), false);
  c.pointerDown(m(x, y));
  c.pointerUp();
};
const ends = (id: string) => curvePoints(d().curves.find((k) => k.id === id)!).map((p) => pointPos(d(), p));
const put = (data: SketchData) => s().updateSketch(data, { record: true });
const empty = (): SketchData => ({ points: [], curves: [], constraints: [] });

beforeEach(() => {
  useStore.setState({ history: historyOf(emptyDocument()), editing: null, sketch: null, selection: [], selectedPlane: null, selectedFeatureId: null });
  s().startSketch({ kind: "default", name: "Top" });
});

describe("tools that work on curves find the curve right by its end", () => {
  // A wall (x = 0) and a slanted line (20, 30) → (40, 50) whose lower-left end, carried on, meets it at (0, 10).
  const wallAndLine = () => {
    const a = addLine(empty(), { x: 0, y: 0 }, { x: 0, y: 60 });
    const b = addLine(a.sketch, { x: 20, y: 30 }, { x: 40, y: 50 });
    put(b.sketch);
    return b.lineId;
  };

  it("Extend: a click just by the end to lengthen (inside the end point's pick distance) extends the line", () => {
    const id = wallAndLine();
    s().setSketchTool("extend");
    const c = new SketchController();
    click(c, 20.4, 30.4); // 0.57 mm from the end point: within its 0.9 mm, and on the line
    const [a, b] = ends(id);
    expect(a[0]).toBeCloseTo(0, 6);
    expect(a[1]).toBeCloseTo(10, 6);
    expect(b).toEqual([40, 50]);
  });

  it("Split: a click by a line's end still splits the line there", () => {
    put(addLine(empty(), { x: 0, y: 0 }, { x: 20, y: 0 }).sketch);
    s().setSketchTool("split");
    const c = new SketchController();
    click(c, 19.3, 0); // 0.7 mm from the end: within its point's pick distance
    expect(d().curves.filter((k) => k.type === "line")).toHaveLength(2);
  });

  it("Trim: a click on a dangling end, by its end point, trims that piece away", () => {
    // A cross: the horizontal line's right-hand stub (30 → 31) is clicked right by its end.
    const a = addLine(empty(), { x: 0, y: 0 }, { x: 31, y: 0 });
    const b = addLine(a.sketch, { x: 30, y: -10 }, { x: 30, y: 10 });
    put(b.sketch);
    s().setSketchTool("trim");
    const c = new SketchController();
    click(c, 30.8, 0);
    const [p, q] = ends(a.lineId);
    expect(Math.max(p[0], q[0])).toBeCloseTo(30, 6);
  });

  it("Offset: a click by a line's end makes the copy", () => {
    put(addLine(empty(), { x: 0, y: 0 }, { x: 60, y: 0 }).sketch);
    s().setSketchTool("offset");
    const c = new SketchController();
    click(c, 0.5, 0.3);
    expect(d().curves.filter((k) => k.type === "line")).toHaveLength(2);
  });
});

describe("Trim a circle between lines that touch it", () => {
  // Two circles joined by lines touching both (the line tool's tangent lines), as for a link or a slot: trimming
  // each circle between the lines leaves the outline. The lines only touch the circles, so they never cross them.
  const link = (c: SketchController) => {
    s().setSketchTool("circle");
    click(c, 0, 0);
    click(c, 15, 0);
    s().discardOfferedDimensions();
    click(c, 60, 0);
    click(c, 70, 0);
    s().discardOfferedDimensions();
    s().setSketchTool("line");
    for (const y of [1, -1]) {
      click(c, 0, 15 * y);
      c.pointerMove(m(30, 13 * y), false);
      click(c, 60, 10 * y);
      s().discardOfferedDimensions();
      c.cancel();
    }
    expect(d().curves.map((k) => k.type).sort()).toEqual(["circle", "circle", "line", "line"]);
    expect(d().constraints.filter((k) => k.type === "tangent")).toHaveLength(4);
  };

  it("keeps the arc on the far side of each circle, cut where the lines touch", () => {
    const c = new SketchController();
    link(c);
    s().setSketchTool("trim");
    click(c, 15, 0);
    click(c, 50, 0);
    const arcs = d().curves.filter((k) => k.type === "arc");
    expect(arcs).toHaveLength(2);
    expect(d().curves.filter((k) => k.type === "line")).toHaveLength(2);
    // The left arc goes round the left (through (-15, 0)), the right one round the right.
    for (const a of arcs) {
      if (a.type !== "arc") continue;
      const [cx, cy] = pointPos(d(), a.center);
      const [sx, sy] = pointPos(d(), a.start);
      const [ex, ey] = pointPos(d(), a.end);
      // Its ends are the lines' ends (where they touch), one above and one below.
      const lineEnds = d().curves.flatMap((k) => (k.type === "line" ? [k.p1, k.p2] : []));
      expect(lineEnds).toContain(a.start);
      expect(lineEnds).toContain(a.end);
      expect(Math.sign(sy) * Math.sign(ey)).toBe(-1);
      // Its middle (anticlockwise from start to end) is on the far side of the circle from the other one.
      const a0 = Math.atan2(sy - cy, sx - cx);
      let sweep = Math.atan2(ey - cy, ex - cx) - a0;
      if (sweep < 0) sweep += 2 * Math.PI;
      const midX = Math.cos(a0 + sweep / 2);
      expect(cx < 30 ? midX < -0.9 : midX > 0.9).toBe(true);
    }
    // The lines stay touching their arcs.
    expect(d().constraints.filter((k) => k.type === "tangent")).toHaveLength(4);
  });
});

describe("where curves that touch meet (a hair apart either way, as the solver leaves them)", () => {
  const circles = (bx: number, rb: number): SketchData => ({
    points: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: bx, y: 0 },
    ],
    curves: [
      { id: "A", type: "circle", center: "a", radius: 10, construction: false },
      { id: "B", type: "circle", center: "b", radius: rb, construction: false },
    ],
    constraints: [],
  });
  const meet = (sk: SketchData) => intersections(sk, sk.curves[0], sk.curves[1]);

  it("circles touching outside meet once, where they touch", () => {
    for (const hair of [-3e-10, 0, 3e-10]) {
      const at = meet(circles(25 + hair, 15));
      expect(at).toHaveLength(1);
      expect(at[0][0]).toBeCloseTo(10, 6);
      expect(at[0][1]).toBeCloseTo(0, 6);
    }
  });

  it("a circle touching inside another meets it once, on the far side", () => {
    for (const hair of [-3e-10, 3e-10]) {
      const at = meet(circles(-6 + hair, 16)); // B round A, touching at (10, 0)
      expect(at).toHaveLength(1);
      expect(at[0][0]).toBeCloseTo(10, 6);
      const back = intersections(circles(-6 + hair, 16), circles(-6 + hair, 16).curves[1], circles(-6 + hair, 16).curves[0]);
      expect(back).toHaveLength(1);
      expect(back[0][0]).toBeCloseTo(10, 6);
    }
  });

  it("circles that really cross still meet twice, and ones a little apart not at all", () => {
    expect(meet(circles(24, 15))).toHaveLength(2);
    expect(meet(circles(25.001, 15))).toHaveLength(0);
  });

  it("a line just touching a circle by its end meets it there", () => {
    for (const hair of [-4e-10, 4e-10]) {
      const sk: SketchData = {
        points: [
          { id: "c", x: 0, y: 0 },
          { id: "p", x: 0, y: 10 + hair },
          { id: "q", x: 30, y: 10 + hair },
        ],
        curves: [
          { id: "K", type: "circle", center: "c", radius: 10, construction: false },
          { id: "L", type: "line", p1: "p", p2: "q", construction: false },
        ],
        constraints: [],
      };
      const at = intersections(sk, sk.curves[0], sk.curves[1]);
      expect(at).toHaveLength(1);
      expect(at[0]).toEqual([0, 10 + hair]);
    }
  });
});

describe("Slot: its centre line is kept level or upright when drawn nearly so (as a line is)", () => {
  const slot = (c: SketchController, b: [number, number], shift = false) => {
    s().setSketchTool("slot");
    click(c, 10, 20);
    c.pointerMove(m(b[0], b[1], shift), false);
    c.pointerDown(m(b[0], b[1], shift));
    c.pointerUp();
    click(c, b[0], b[1] + 5);
    s().discardOfferedDimensions();
    const axis = d().curves.find((k) => k.type === "line" && k.construction)!;
    return { axis, types: d().constraints.filter((k) => k.refs.includes(axis.id)).map((k) => k.type) };
  };

  it("a slot drawn just off level is held horizontal", () => {
    const c = new SketchController();
    expect(c.current.inference).toBeNull();
    s().setSketchTool("slot");
    click(c, 10, 20);
    c.pointerMove(m(50, 20.6), false);
    expect(c.current.inference?.text).toBe("H");
    c.cancel();
    const { axis, types } = slot(c, [50, 20.6]);
    expect(types).toContain("horizontal");
    const [a, b] = ends(axis.id);
    expect(b[1]).toBeCloseTo(a[1], 9);
  });

  it("a slot drawn just off upright is held vertical", () => {
    const { types } = slot(new SketchController(), [10.7, 60]);
    expect(types).toContain("vertical");
  });

  it("a slanted slot, or one drawn with Shift held, is left as drawn", () => {
    expect(slot(new SketchController(), [50, 40]).types).toEqual([]);
    useStore.setState({ history: historyOf(emptyDocument()), editing: null, sketch: null });
    s().startSketch({ kind: "default", name: "Top" });
    expect(slot(new SketchController(), [50, 20.6], true).types).toEqual([]);
  });
});

describe("a line chain carries on from where a typed length moved its end", () => {
  it("the next line starts at the moved end and lines up with it there (not where it was clicked)", () => {
    s().setSketchTool("line");
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 40, 10);
    // The length offered for the first line, typed as 50 (as the box does): its end moves out along the line.
    const first = d().curves.find((k) => k.type === "line")!;
    const offered = d().constraints.find((k) => k.type === "length" && k.refs[0] === first.id)!;
    const r = setDimensionValue(d(), offered.id, "50");
    expect(r.error).toBeUndefined();
    s().updateSketch(r.sketch, { record: true });
    s().keepOfferedDimension(offered.id);
    const [, moved] = ends(first.id);
    expect(Math.hypot(moved[0], moved[1])).toBeCloseTo(50, 6);
    // Straight up from the end as it is now (x ≈ 48.5), not from the click at x = 40.
    c.pointerMove(m(moved[0] + 0.3, 40), false);
    expect(c.current.inference?.text).toBe("V");
    const preview = c.current.preview.find((p) => p.kind === "line");
    expect(preview && "a" in preview ? preview.a[0] : NaN).toBeCloseTo(moved[0], 6);
    click(c, moved[0] + 0.3, 40);
    s().discardOfferedDimensions();
    // The first line is still 50 long, where it was (to the size offered for the new line, rounded to 0.01 mm); the
    // second is upright from its end.
    const [a, b] = ends(first.id);
    expect(a[0]).toBeCloseTo(0, 6);
    expect(b[0]).toBeCloseTo(moved[0], 2);
    expect(b[1]).toBeCloseTo(moved[1], 2);
    const second = d().curves.filter((k) => k.type === "line")[1];
    const [p, q] = ends(second.id);
    expect(p).toEqual(b);
    expect(q[0]).toBeCloseTo(p[0], 9);
  });

  it("typing the second line's length moves its own end, not the first line round", () => {
    s().setSketchTool("line");
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 40, 10);
    s().discardOfferedDimensions();
    click(c, 60, 40);
    const [l1, l2] = d().curves.filter((k) => k.type === "line");
    const before = ends(l1.id);
    const offered = d().constraints.find((k) => k.type === "length" && k.refs[0] === l2.id)!;
    const r = setDimensionValue(d(), offered.id, "20");
    expect(r.error).toBeUndefined();
    s().updateSketch(r.sketch, { record: true });
    expect(ends(l1.id)).toEqual(before);
    const [p, q] = ends(l2.id);
    expect(p).toEqual(before[1]);
    expect(Math.hypot(q[0] - p[0], q[1] - p[1])).toBeCloseTo(20, 9);
  });

  it("a rectangle's typed width still grows it evenly about its middle (both its sides are joined)", () => {
    s().setSketchTool("rectangle");
    const c = new SketchController();
    click(c, 10, 10);
    click(c, 50, 30);
    const bottom = d().curves.find((k) => k.type === "line")!;
    const offered = d().constraints.find((k) => k.type === "length" && k.refs[0] === bottom.id)!;
    s().updateSketch(setDimensionValue(d(), offered.id, "60").sketch, { record: true });
    const xs = d().points.map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(0, 6);
    expect(Math.max(...xs)).toBeCloseTo(60, 6);
  });
});

describe("Tangent arcs offer their radius, as the other arc tools do", () => {
  it("the Tangent arc tool offers the radius; typed, the next arc carries on from the arc's new end", () => {
    put(addLine(empty(), { x: 0, y: 0 }, { x: 40, y: 0 }).sketch);
    s().setSketchTool("tangentArc");
    const c = new SketchController();
    click(c, 40, 0);
    click(c, 60, 20);
    const arc = d().curves.find((k) => k.type === "arc")!;
    const offered = s().sketch!.provisional.map((id) => d().constraints.find((k) => k.id === id)!);
    expect(offered.map((k) => [k.type, k.refs[0]])).toEqual([["radius", arc.id]]);
    expect(Number(offered[0].value)).toBeCloseTo(20, 6);
    s().updateSketch(setDimensionValue(d(), offered[0].id, "15").sketch, { record: true });
    s().keepOfferedDimension(offered[0].id);
    if (arc.type !== "arc") throw new Error("not an arc");
    const [cx, cy] = pointPos(d(), arc.center);
    const end = pointPos(d(), arc.end);
    expect(Math.hypot(end[0] - cx, end[1] - cy)).toBeCloseTo(15, 6);
    // The next arc is shown from the end as it is now.
    c.pointerMove(m(70, 40), false);
    const shown = c.current.preview.find((p) => p.kind === "arc");
    if (shown?.kind !== "arc") throw new Error("no arc shown");
    const tips = [shown.a0, shown.a1].map((a) => Math.hypot(shown.c[0] + shown.r * Math.cos(a) - end[0], shown.c[1] + shown.r * Math.sin(a) - end[1]));
    expect(Math.min(...tips)).toBeLessThan(1e-6);
  });

  it("Shift+A's arc in a line chain offers its radius too", () => {
    s().setSketchTool("line");
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 40, 0);
    s().discardOfferedDimensions();
    expect(c.toggleLineArc()).toBe(true);
    click(c, 60, 20);
    const arc = d().curves.find((k) => k.type === "arc")!;
    const offered = s().sketch!.provisional.map((id) => d().constraints.find((k) => k.id === id)!);
    expect(offered.map((k) => [k.type, k.refs[0]])).toEqual([["radius", arc.id]]);
  });
});
