/**
 * Bug hunt 3 (sketching), through the sketch tools (the controller) as the view drives them.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { emptyDocument, historyOf } from "../src/model/document";
import { useStore } from "../src/model/store";
import { SketchController, type SketchPointer } from "../src/sketch/controller";
import { addLine, curvePoints, pointPos } from "../src/sketch/ops";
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
