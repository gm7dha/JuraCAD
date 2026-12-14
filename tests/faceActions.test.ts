/**
 * Pure tests for the face actions (audit 3): Extrude of a part's flat face (picks, direction, the arrow, dependents, files),
 * Draft starting from a face, plain words for engine failures, Ctrl/⌘ + A, and the 3D view's right-click menus.
 */
import { describe, expect, it } from "vitest";
import type { FaceRef, TopoPick } from "../src/geometry/topoRef";
import { findDependents, withoutGone } from "../src/model/dependents";
import { parseDocument, emptyDocument } from "../src/model/document";
import { missingPick } from "../src/model/draftReady";
import { draftStart } from "../src/model/draftStart";
import { extrudeFaces, faceExtrudeArrow, faceExtrudeDir, faceExtrudeProblem, isFaceExtrude, startingFaces, toggleExtrudeFace, withoutExtrudeFaces } from "../src/model/faceExtrude";
import { manipulatorsFor } from "../src/model/manipulators";
import type { Feature } from "../src/model/types";
import { hintFor, isInternalText, plainEngineMessage } from "../src/kernel/errorWords";
import { addLine, addRectangle, addPoint } from "../src/sketch/ops";
import { emptySketch } from "../src/sketch/types";
import { allSketchItems } from "../src/viewport/boxSelect";
import { faceMenuItems, selectAllParts, spaceMenuItems } from "../src/viewport/viewMenu";

const face = (center: [number, number, number], normal: [number, number, number], surface = "PLANE"): FaceRef => ({ kind: "face", surface, center, normal });
const top: TopoPick = { partId: "e1", ref: face([10, 5, 10], [0, 0, 1]) };
const side: TopoPick = { partId: "e1", ref: face([0, 5, 5], [-1, 0, 0]) };
const round: TopoPick = { partId: "e1", ref: face([0, 0, 5], [0, 0, 0], "CYLINDRE") };

const extrude = (extra: Partial<Feature> = {}): Feature => ({ id: "x1", name: "Extrude 2", type: "extrude", operation: "add", suppressed: false, params: { depth: "5" }, extrude: { end: "blind", flip: false, faces: [top] }, ...extra });

describe("extruding a part's flat face", () => {
  it("goes out of the part for New/Add, into it for Remove/Intersect, the other way when flipped", () => {
    expect(faceExtrudeDir([0, 0, 1], "add", false)).toEqual([0, 0, 1]);
    expect(faceExtrudeDir([0, 0, 1], "new", true)).toEqual([-0, -0, -1]);
    expect(faceExtrudeDir([0, 0, 1], "remove", false)).toEqual([-0, -0, -1]);
    expect(faceExtrudeDir([0, 0, 1], "intersect", true)).toEqual([0, 0, 1]);
  });

  it("takes flat faces only, toggles them in and out, and lets the sketch go while faces are used", () => {
    expect(faceExtrudeProblem(round)).toMatch(/flat faces/);
    expect(faceExtrudeProblem(top)).toBeNull();
    const draft: Pick<Feature, "extrude" | "sketchRef" | "areas"> = { sketchRef: "s1", areas: [[1, 2]], extrude: { end: "blind", flip: false } };
    const on = toggleExtrudeFace(draft, top);
    if (typeof on === "string") throw new Error(on);
    expect(on.extrude?.faces).toEqual([top]);
    expect("sketchRef" in on && on.sketchRef).toBeFalsy();
    const two = toggleExtrudeFace({ ...draft, ...on }, side);
    if (typeof two === "string") throw new Error(two);
    expect(two.extrude?.faces).toHaveLength(2);
    // The same face again (as clicked a hair away): taken out.
    const off = toggleExtrudeFace({ ...draft, ...two }, { ...top, ref: face([10, 5, 10], [0, 0, 1]) });
    if (typeof off === "string") throw new Error(off);
    expect(off.extrude?.faces).toEqual([side]);
    expect(toggleExtrudeFace(draft, round)).toMatch(/flat faces/);
    // All gone: no `faces` left at all (saved as an ordinary extrude).
    const none = toggleExtrudeFace({ extrude: { end: "blind", flip: false, faces: [top] } }, top);
    if (typeof none === "string") throw new Error(none);
    expect(none.extrude && "faces" in none.extrude).toBe(false);
  });

  it("knows faces from sketches", () => {
    expect(isFaceExtrude(extrude())).toBe(true);
    expect(isFaceExtrude({ type: "extrude", extrude: { end: "blind", flip: false } })).toBe(false);
    expect(extrudeFaces({ type: "revolve", extrude: { end: "blind", flip: false, faces: [top] } })).toEqual([]);
    expect(withoutExtrudeFaces(extrude())).toEqual({ end: "blind", flip: false });
    expect(startingFaces([top, side])).toHaveLength(2);
    expect(startingFaces([top, round])).toEqual([]);
  });

  it("is ready to accept with faces and no sketch", () => {
    expect(missingPick(extrude())).toBeNull();
    expect(missingPick(extrude({ extrude: { end: "blind", flip: false } }))).toMatch(/flat face of a part/);
  });

  it("puts its depth arrow on the face, the way it goes", () => {
    expect(faceExtrudeArrow(extrude())).toEqual({ origin: [10, 5, 10], dir: [0, 0, 1] });
    expect(faceExtrudeArrow(extrude({ operation: "remove" }))!.dir[2]).toBe(-1);
    const arrows = manipulatorsFor(extrude(), { sketch: null, parts: [] });
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({ key: "depth", origin: [10, 5, 10], dir: [0, 0, 1], value: 5 });
    expect(manipulatorsFor(extrude({ extrude: { end: "symmetric", flip: false, faces: [top] } }), { sketch: null, parts: [] })).toHaveLength(2);
  });

  it("goes with the part its faces are on (Delete with dependents), and loses just one of several", () => {
    const box: Feature = { id: "e1", name: "Extrude 1", type: "extrude", operation: "new", suppressed: false, params: { depth: "10" }, sketchRef: "s1", extrude: { end: "blind", flip: false } };
    const other: Feature = { ...box, id: "e9", name: "Extrude 9" };
    const fx = extrude({ extrude: { end: "blind", flip: false, faces: [top, { ...side, partId: "e9" }] } });
    expect(findDependents([box, other, fx], ["e1"]).partial).toHaveLength(1);
    expect(findDependents([box, other, fx], ["e1"]).dependents).toEqual([]);
    expect(findDependents([box, fx], ["e1"]).dependents).toEqual(["x1"]);

    expect(withoutGone(fx, new Set(["e9"])).extrude?.faces).toEqual([top]);
  });

  it("is saved and read back; an old extrude reads exactly as before", () => {
    const doc = { ...emptyDocument(), features: [extrude()] };
    const back = parseDocument(JSON.parse(JSON.stringify(doc)))!;
    expect(back.features[0].extrude?.faces).toEqual([top]);
    const old = { ...emptyDocument(), features: [extrude({ extrude: { end: "blind", flip: false } })] };
    const read = parseDocument(JSON.parse(JSON.stringify(old)))!;
    expect(read.features[0].extrude).toEqual({ end: "blind", flip: false });
    // Junk faces are dropped.
    const junk = parseDocument(JSON.parse(JSON.stringify({ ...doc, features: [{ ...extrude(), extrude: { end: "blind", flip: false, faces: [{ nonsense: 1 }] } }] })))!;
    expect(junk.features[0].extrude && "faces" in junk.features[0].extrude).toBe(false);
  });
});

describe("Draft started from a face", () => {
  it("takes a lone face flat to Top as the neutral plane, and side faces as the faces to taper", () => {
    const flat = draftStart([top], "Part 1");
    expect(flat.picks).toEqual([]);
    expect(flat.neutral?.kind).toBe("face");
    expect(flat.neutral?.kind === "face" ? flat.neutral.label : "").toMatch(/Part 1/);
    expect(draftStart([side]).picks).toEqual([side]);
    expect(draftStart([side]).neutral).toBeUndefined();
    expect(draftStart([top, side]).picks).toEqual([top, side]);
  });
});

describe("plain words for engine failures", () => {
  it("never passes OpenCascade's own names on", () => {
    expect(isInternalText("Standard_ConstructionError")).toBe(true);
    expect(isInternalText("BRepAlgoAPI_Cut failed")).toBe(true);
    expect(isInternalText("TypeError: x is not a function")).toBe(true);
    expect(isInternalText("The draft angle must be less than 45°.")).toBe(false);
    expect(plainEngineMessage("The draft angle must be less than 45°.", "Couldn't apply this draft.")).toBe("The draft angle must be less than 45°.");
    const said = plainEngineMessage(null, "Couldn't apply this draft.", "Standard_ConstructionError");
    expect(said).toMatch(/^Couldn't apply this draft\. /);
    expect(said).not.toMatch(/Standard_|\(/);
    expect(plainEngineMessage("BRepOffsetAPI_MakeThickSolid: not done", "Couldn't make this shell.")).toBe("Couldn't make this shell.");
    expect(hintFor("Standard_OutOfMemory")).toMatch(/memory/);
    expect(hintFor("whatever")).toBeNull();
  });
});

describe("Ctrl/⌘ + A", () => {
  it("in a sketch picks every shape and lone point, not hidden ones or the origin", () => {
    let s = addRectangle(emptySketch(), { x: 0, y: 0 }, { x: 10, y: 5 }).sketch;
    s = addLine(s, { x: 20, y: 0 }, { x: 30, y: 10 }).sketch;
    const p = addPoint(s, { x: -5, y: -5 });
    s = p.sketch;
    const all = allSketchItems(s);
    expect(all).toHaveLength(6);
    expect(all).not.toContain("origin");
    const line = s.curves[s.curves.length - 1].id;
    expect(allSketchItems(s, new Set([line]))).toHaveLength(5);
    expect(allSketchItems(s, new Set(), (id) => id === line)).not.toContain(line);
  });

  it("in a Part Studio picks the parts on show", () => {
    expect(selectAllParts([{ id: "a" }, { id: "b" }, { id: "c" }], ["b"])).toEqual(["a", "c"]);
  });
});

describe("the 3D view's right-click menus", () => {
  it("on a flat face: a sketch on it, extrude it, look at it, hide or isolate the part, fit", () => {
    const ids = faceMenuItems({ flat: true, part: "Part 1", someHidden: false, busy: false }).map((i) => i.id);
    expect(ids).toEqual(["sketchOnFace", "extrudeFace", "viewNormal", "hidePart", "isolatePart", "fit"]);
    // A curved face: nothing that needs a flat one; with a dialog open, no new features.
    expect(faceMenuItems({ flat: false, part: "Part 1", someHidden: true, busy: false }).map((i) => i.id)).toEqual(["hidePart", "isolatePart", "showAllParts", "fit"]);
    expect(faceMenuItems({ flat: true, part: "Part 1", someHidden: false, busy: true }).map((i) => i.id)).not.toContain("sketchOnFace");
    expect(faceMenuItems({ flat: true, part: "Lid", someHidden: false, busy: false }).find((i) => i.id === "hidePart")?.label).toBe("Hide Lid");
  });

  it("on empty space: fit, show all, planes and views", () => {
    const ids = spaceMenuItems({ someHidden: true, planesShown: true }).map((i) => i.id);
    expect(ids).toEqual(["fit", "showAllParts", "hidePlanes", "view:front", "view:top", "view:right", "view:iso"]);
    expect(spaceMenuItems({ someHidden: false, planesShown: false }).map((i) => i.id)).toContain("showPlanes");
  });
});
