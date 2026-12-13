import { describe, expect, it } from "vitest";

import {
  applyDisplayState,
  assemblyKeys,
  coloursNow,
  displayStatesOf,
  nextStateName,
  parseDisplayStates,
  removeDisplayState,
  removeDisplayStatesOf,
  renameDisplayState,
  saveDisplayState,
  stateNameProblem,
  updateDisplayState,
  type DisplayState,
} from "../src/model/displayStates";
import { emptyDocument, parseDocument } from "../src/model/document";
import { readDocumentFile, serializeDocument } from "../src/model/fileFormat";
import type { Assembly, Feature, Instance, JuraCADDocument } from "../src/model/types";

const feat = (id: string): Feature => ({ id, name: id, type: "box", operation: "new", suppressed: false, params: {} });
const inst = (id: string, partId: string, extra: Partial<Instance> = {}): Instance => ({ id, partId, name: id, placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, fixed: false, ...extra });
const base = (): JuraCADDocument => ({ ...emptyDocument(), features: [feat("f_base"), feat("f_lid")] });

describe("display states", () => {
  it("saves under a name, per Part Studio or assembly, a used name replaced", () => {
    let doc = saveDisplayState(base(), "main", "", { hidden: ["f_lid"], seeThrough: [] }, "d1");
    expect(displayStatesOf(doc, "main").map((v) => v.name)).toEqual(["Display state 1"]);
    expect(nextStateName(doc, "main")).toBe("Display state 2");
    doc = saveDisplayState(doc, "a1", "Lid off", { hidden: ["i2"], seeThrough: ["i1"], explode: 1.5 }, "d2");
    doc = saveDisplayState(doc, "a1", "  lid   OFF ", { hidden: [], seeThrough: [], explode: null }, "d3");
    const a = displayStatesOf(doc, "a1");
    expect(a).toHaveLength(1);
    expect(a[0]).toEqual({ id: "d2", name: "lid OFF", owner: "a1", hidden: [], seeThrough: [], explode: null });
  });

  it("updates, renames and deletes", () => {
    let doc = saveDisplayState(base(), "main", "Inside", { hidden: [], seeThrough: ["f_base"] }, "d1");
    doc = saveDisplayState(doc, "main", "All", { hidden: [], seeThrough: [] }, "d2");
    const same = updateDisplayState(doc, "d1", { hidden: [], seeThrough: ["f_base"] });
    expect(same).toBe(doc);
    doc = updateDisplayState(doc, "d1", { hidden: ["f_lid"], seeThrough: [] });
    expect(doc.displayStates![0]).toMatchObject({ name: "Inside", hidden: ["f_lid"], seeThrough: [] });
    expect(stateNameProblem(doc, "d1", "all")).toMatch(/already/);
    expect(stateNameProblem(doc, "d1", "  ")).toMatch(/name/);
    expect(renameDisplayState(doc, "d1", "all")).toBe(doc);
    doc = renameDisplayState(doc, "d1", "Inside view");
    expect(doc.displayStates![0].name).toBe("Inside view");
    doc = removeDisplayState(doc, "d1");
    expect(doc.displayStates!.map((v) => v.id)).toEqual(["d2"]);
    expect("displayStates" in removeDisplayState(doc, "d2")).toBe(false);
    expect("displayStates" in removeDisplayStatesOf(doc, "main")).toBe(false);
    expect(removeDisplayStatesOf(doc, "a9")).toBe(doc);
  });

  it("applies: only keys there now, other tabs' entries kept, colours and explode as saved", () => {
    let doc: JuraCADDocument = { ...base(), appearance: { f_base: "#ff0000" }, partSpools: { f_base: "10200" } };
    doc = { ...doc, assemblies: [{ id: "a1", name: "A", instances: [inst("i1", "f_base"), inst("i2", "f_lid")] }] };
    const state: DisplayState = { id: "d", name: "Lid off", owner: "a1", hidden: ["i2", "gone"], seeThrough: ["i1"], colours: { f_base: "", f_lid: "#00ff00", f_gone: "#123456" }, explode: 2 };
    const r = applyDisplayState(doc, state, { keys: ["i1", "i2"], hidden: ["i1", "other/tab"], seeThrough: [] }, "a1");
    expect(r.hidden).toEqual(["other/tab", "i2"]);
    expect(r.seeThrough).toEqual(["i1"]);
    expect(r.doc.appearance).toEqual({ f_lid: "#00ff00" });
    expect(r.doc.partSpools).toBeUndefined();
    expect(r.doc.assemblies![0].explode).toBe(2);
    // Nothing to change in the design: the same document back.
    const again = applyDisplayState(r.doc, state, { keys: ["i1", "i2"], hidden: [], seeThrough: [] }, "a1");
    expect(again.doc).toBe(r.doc);
    const together = applyDisplayState(r.doc, { ...state, explode: null }, { keys: [], hidden: [], seeThrough: [] }, "a1");
    expect("explode" in together.doc.assemblies![0]).toBe(false);
    // No explode saved (a Part Studio's): left alone.
    expect(applyDisplayState(r.doc, { ...state, explode: undefined, colours: undefined }, { keys: [], hidden: [], seeThrough: [] }, "a1").doc).toBe(r.doc);
  });

  it("lists an assembly's copies, through sub-assemblies, without suppressed ones", () => {
    const sub: Assembly = { id: "a2", name: "Sub", instances: [inst("j1", "f_lid"), inst("j2", "f_base", { suppressed: true })] };
    const top: Assembly = { id: "a1", name: "Top", instances: [inst("i1", "f_base"), inst("s1", "", { subAssembly: "a2" })] };
    expect(assemblyKeys(top, [top, sub])).toEqual({ keys: ["i1", "s1", "s1/j1"], partIds: ["f_base", "f_lid"] });
    expect(coloursNow({ ...base(), appearance: { f_lid: "#abcdef" } }, ["f_base", "f_lid"])).toEqual({ f_base: "", f_lid: "#abcdef" });
  });

  it("reads files carefully and keeps old files unchanged", () => {
    const raw = [
      { id: "d1", name: " Lid  off ", owner: "a1", hidden: ["i2", 3, "i2", ""], seeThrough: [], colours: { f_base: "#F00", f_lid: "", bad: "red" }, explode: 30 },
      { id: "d1", name: "Twice", owner: "a1", hidden: [], seeThrough: [] },
      { id: "d2", name: "", owner: "a1", hidden: [], seeThrough: [] },
      { id: "d3", name: "No lists", owner: "a1" },
      { id: "d4", name: "Bad explode", owner: "main", hidden: [], seeThrough: ["x"], explode: -1 },
      null,
    ];
    expect(parseDisplayStates(raw)).toEqual([
      { id: "d1", name: "Lid off", owner: "a1", hidden: ["i2"], seeThrough: [], colours: { f_base: "#ff0000", f_lid: "" }, explode: 10 },
      { id: "d4", name: "Bad explode", owner: "main", hidden: [], seeThrough: ["x"] },
    ]);
    expect(parseDisplayStates("nope")).toEqual([]);
    const plain = base();
    expect(serializeDocument(plain)).not.toContain("displayStates");
    expect("displayStates" in (parseDocument(JSON.parse(JSON.stringify(plain))) ?? {})).toBe(false);
    const doc = saveDisplayState(plain, "main", "Inside", { hidden: ["f_lid"], seeThrough: ["f_base"], colours: { f_base: "" } }, "d1");
    const back = readDocumentFile(serializeDocument(doc));
    if (!back.ok) throw new Error(back.error);
    expect(back.doc.displayStates).toEqual(doc.displayStates);
  });
});
