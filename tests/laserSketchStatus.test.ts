import { describe, expect, it } from "vitest";
import { emptyDocument } from "../src/model/document";
import { MAIN_STUDIO } from "../src/model/studios";
import { defaultValues, findDesign, insertDesign, laserDefaultsFor, laserSketchStatus, LASER_SKETCH_NOTE } from "../src/library/insert";

describe("library sketches meant for the laser", () => {
  it("say they're for Export for laser instead of under-defined / no closed shapes", () => {
    expect(laserSketchStatus(401, 0)).toEqual({ definition: `${LASER_SKETCH_NOTE} — its lines are left free on purpose, so nothing is wrong.`, shapes: "" });
    expect(laserSketchStatus(0, 0)).toEqual({ definition: null, shapes: `${LASER_SKETCH_NOTE}.` });
    expect(laserSketchStatus(0, 3)).toEqual({ definition: null, shapes: null });
    expect(laserSketchStatus(5, 3).shapes).toBeNull();
  });
  it("the jigsaw's puzzle sketch is one of them, its board sketch isn't", () => {
    const d = findDesign("jigsaw")!;
    const doc = insertDesign(emptyDocument(), d, defaultValues(d), { into: MAIN_STUDIO }).doc;
    const sketches = doc.features.filter((f) => f.type === "sketch");
    const laser = sketches.filter((f) => laserDefaultsFor(doc, f.id) !== null).map((f) => f.name);
    expect(laser.length).toBe(1);
    expect(laser[0]).toMatch(/Puzzle sketch/);
    expect(sketches.length).toBeGreaterThan(1);
  });
});
