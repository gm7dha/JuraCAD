/**
 * Bug hunt 4 (3D features): what a new Sweep picks as its path, and Accept waiting for what Enclose, Offset surface,
 * Boundary surface, Curve pattern and Sweep need. Pure, plus the store.
 */
import { describe, expect, it } from "vitest";
import { emptyDocument, historyOf } from "../src/model/document";
import { missingPick } from "../src/model/draftReady";
import { useStore } from "../src/model/store";
import type { Feature, JuraCADDocument } from "../src/model/types";
import { sweepPathFor } from "../src/sketch/areaClicks";
import { addCircle, addLine, addRectangle } from "../src/sketch/ops";
import { emptySketch, type SketchData } from "../src/sketch/types";

const feat = (id: string, type: Feature["type"], extra: Partial<Feature> = {}): Feature => ({ id, name: id, type, operation: "new", suppressed: false, params: {}, ...extra });
const sketch = (id: string, data: SketchData): Feature => feat(id, "sketch", { sketch: { plane: { kind: "default", name: "Top" }, data } });
const circle = () => addCircle(emptySketch(), { x: 0, y: 0 }, 5).sketch;
const lines = () => addLine(emptySketch(), { x: 0, y: 0 }, { x: 0, y: 30 }).sketch;
const rect = () => addRectangle(emptySketch(), { x: 0, y: 0 }, { x: 20, y: 10 }).sketch;
const face = { partId: "p", ref: { kind: "face" as const, surface: "PLANE", center: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] } };

describe("a new Sweep's path", () => {
  it("is the last sketch with open lines, not a later sketch of closed shapes", () => {
    const features = [sketch("path", lines()), sketch("prof", circle()), sketch("other", rect()), sketch("prof2", circle())];
    expect(sweepPathFor(features, "prof2", (f) => f.sketch?.data)).toBe("path");
  });
  it("is the last other sketch when none has open lines (a closed loop can be a path)", () => {
    const features = [sketch("loop", rect()), sketch("prof", circle())];
    expect(sweepPathFor(features, "prof", (f) => f.sketch?.data)).toBe("loop");
    expect(sweepPathFor([sketch("prof", circle())], "prof", (f) => f.sketch?.data)).toBeUndefined();
  });
  it("is chosen so when the dialog opens", () => {
    const doc: JuraCADDocument = { ...emptyDocument("T"), features: [sketch("path", lines()), sketch("prof", circle()), sketch("other", rect())] };
    useStore.setState({ history: historyOf(doc), editing: null, sketch: null, parts: [], selection: [], selectedParts: [], selectedPlane: null, selectedFeatureId: null, rollbackTo: null, areaSelection: null, sketchLinks: {} });
    useStore.getState().startCreate("sweep");
    expect(useStore.getState().editing!.draft.sketchRef).toBe("other");
    expect(useStore.getState().editing!.draft.pathRef).toBe("path");
    useStore.getState().cancelDraft();
  });
});

describe("Accept waits for", () => {
  it("a Sweep's path", () => {
    expect(missingPick(feat("w", "sweep", { sketchRef: "s" }))).toMatch(/path to follow/);
    expect(missingPick(feat("w", "sweep", { sketchRef: "s", pathRef: "p" }))).toBeNull();
    expect(missingPick(feat("w", "sweep", { sketchRef: "s", pathEdges: [{ ...face, ref: { kind: "edge", curve: "LINE", a: [0, 0, 0], b: [1, 0, 0], mid: [0.5, 0, 0] } }] }))).toBeNull();
  });
  it("a Curve pattern's path", () => {
    expect(missingPick(feat("c", "curvePattern", { pattern: { sources: ["x"], axis: "x", flip: false } }))).toMatch(/path to follow/);
    expect(missingPick(feat("c", "curvePattern", { pattern: { sources: ["x"], axis: "x", flip: false }, pathRef: "p" }))).toBeNull();
  });
  it("Enclose's and Offset surface's faces", () => {
    expect(missingPick(feat("e", "enclose"))).toMatch(/each surface/);
    expect(missingPick(feat("e", "enclose", { picks: [face] }))).toBeNull();
    expect(missingPick(feat("o", "offsetSurface"))).toMatch(/surface to offset/);
    expect(missingPick(feat("o", "offsetSurface", { picks: [face] }))).toBeNull();
  });
  it("two boundary curves", () => {
    expect(missingPick(feat("b", "boundary", { boundary: { u: [], v: [] } }))).toMatch(/two boundary curves/);
    expect(missingPick(feat("b", "boundary", { boundary: { u: [{ sketch: "a" }, { sketch: "b" }], v: [] } as never }))).toBeNull();
  });
});

describe("Claude: a sketch plane's offset", () => {
  it("is refused when it names a variable (it would be worked out once and never follow)", async () => {
    const { namedPlane } = await import("../src/mcp/featureSpec");
    expect(() => namedPlane("Top", "h", { scope: { h: 30 } })).toThrow(/wouldn't follow when h changes.*Plane feature/);
    expect(namedPlane("Top", "10 + 20", { scope: { h: 30 } })).toMatchObject({ kind: "face", origin: [0, 0, 30] });
    expect(namedPlane("Top", 30, { scope: {} })).toMatchObject({ origin: [0, 0, 30] });
  });
});
