/**
 * The Bézier curve tool through the sketch controller (as the view drives it): clicks place control points,
 * clicking the last one again, Enter or Esc finish, a tap on the last point finishes on a touch screen.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { emptyDocument, historyOf } from "../src/model/document";
import { useStore } from "../src/model/store";
import { SketchController, type SketchPointer } from "../src/sketch/controller";
import type { SketchData, SketchSpline } from "../src/sketch/types";

const s = () => useStore.getState();
const d = (): SketchData => s().editing!.draft.sketch!.data;
const m = (x: number, y: number): SketchPointer => ({ x, y, mmPerPx: 0.1, shift: false, ctrl: false });
const click = (c: SketchController, x: number, y: number) => {
  c.pointerMove(m(x, y), false);
  c.pointerDown(m(x, y));
  c.pointerUp();
};
const beziers = () => d().curves.filter((k): k is SketchSpline => k.type === "spline" && !!k.bezier);
const polygon = () => d().curves.filter((k) => k.type === "line" && k.construction);

beforeEach(() => {
  useStore.setState({ history: historyOf(emptyDocument()), editing: null, sketch: null, selection: [], selectedPlane: null, selectedFeatureId: null });
  s().startSketch({ kind: "default", name: "Top" });
  s().setSketchTool("bezier");
});

describe("the Bézier curve tool", () => {
  it("clicks place control points; clicking the last one again finishes", () => {
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 10, 30);
    c.pointerMove(m(20, 30), false);
    // The curve and its control polygon are previewed while clicking.
    expect(c.current.preview.some((p) => p.kind === "guide")).toBe(true);
    click(c, 20, 30);
    click(c, 30, 0);
    expect(beziers()).toHaveLength(0);
    click(c, 30, 0);
    expect(beziers()).toHaveLength(1);
    expect(beziers()[0].points).toHaveLength(4);
    expect(polygon()).toHaveLength(3);
    // The tool stays on for the next one.
    click(c, 50, 0);
    click(c, 60, 10);
    click(c, 70, 0);
    expect(c.finishCurve()).toBe(true);
    expect(beziers()).toHaveLength(2);
    expect(beziers()[1].points).toHaveLength(3);
  });

  it("Esc finishes with enough points, and with fewer drops them", () => {
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 10, 10);
    click(c, 20, 0);
    expect(c.cancel()).toBe(true);
    expect(beziers()).toHaveLength(1);
    click(c, 40, 0);
    click(c, 50, 10);
    expect(c.finishCurve()).toBe(false);
    expect(c.cancel()).toBe(true);
    expect(beziers()).toHaveLength(1);
    expect(c.busy()).toBe(false);
  });

  it("a control point clicked on an existing point uses it (snapping)", () => {
    const c = new SketchController();
    click(c, 0, 0);
    click(c, 10, 10);
    click(c, 20, 0);
    c.cancel();
    const end = beziers()[0].points[2];
    click(c, 20, 0);
    click(c, 30, 10);
    click(c, 40, 0);
    c.cancel();
    expect(beziers()[1].points[0]).toBe(end);
  });
});
