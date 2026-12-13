import { beforeEach, describe, expect, it } from "vitest";

import { displayStatesOf } from "../src/model/displayStates";
import { emptyDocument, historyOf } from "../src/model/document";
import { useStore, viewOwner } from "../src/model/store";
import type { PartMesh } from "../src/kernel/protocol";
import type { Feature, Instance } from "../src/model/types";

const s = () => useStore.getState();
const feat = (id: string): Feature => ({ id, name: id, type: "box", operation: "new", suppressed: false, params: {} });
const inst = (id: string, partId: string): Instance => ({ id, partId, name: id, placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, fixed: false });
const part = (id: string) => ({ id, name: id, studioId: "main" }) as unknown as PartMesh;

beforeEach(() => {
  const doc = { ...emptyDocument(), features: [feat("f_base"), feat("f_lid")], assemblies: [{ id: "a1", name: "Assembly 1", instances: [inst("i1", "f_base"), inst("i2", "f_lid")] }] };
  useStore.setState({ history: historyOf(doc), editing: null, sketch: null, activeTab: null, rollbackTo: null, parts: [part("f_base"), part("f_lid")], hiddenParts: [], transparentParts: [], hiddenInstances: [], transparentInstances: [], versionView: null });
});

describe("display states in the app", () => {
  it("assembly: saves what's shown, then puts it back; colours and explode are one undo step", () => {
    useStore.setState({ activeTab: "a1" });
    s().toggleInstanceHidden("i2");
    s().toggleInstanceSeeThrough("i1");
    s().setExplode(1);
    s().setPartColour("f_base", "#ff0000");
    s().saveDisplayState("Lid off");
    const [st] = displayStatesOf(s().history.present, viewOwner(s()));
    expect(st).toMatchObject({ owner: "a1", name: "Lid off", hidden: ["i2"], seeThrough: ["i1"], explode: 1, colours: { f_base: "#ff0000", f_lid: "" } });
    s().saveDisplayState("Everything");
    s().toggleInstanceHidden("i2");
    s().toggleInstanceSeeThrough("i1");
    s().setExplode(null);
    s().setPartColour("f_base", null);
    s().updateDisplayState(displayStatesOf(s().history.present, "a1")[1].id);
    const steps = s().history.past.length;
    s().applyDisplayState(st.id);
    expect(s().hiddenInstances).toEqual(["i2"]);
    expect(s().transparentInstances).toEqual(["i1"]);
    expect(s().history.present.assemblies![0].explode).toBe(1);
    expect(s().history.present.appearance).toEqual({ f_base: "#ff0000" });
    expect(s().history.past.length).toBe(steps + 1);
    // Showing the same again changes nothing in the design.
    s().applyDisplayState(st.id);
    expect(s().history.past.length).toBe(steps + 1);
    s().undo();
    expect(s().history.present.assemblies![0].explode).toBeUndefined();
  });

  it("Part Studio: hidden and see-through parts, other studios untouched; deleting an assembly forgets its states", () => {
    s().setPartsHidden(["f_lid"], true);
    s().setPartsTransparent(["f_base"], true);
    s().saveDisplayState();
    const [st] = displayStatesOf(s().history.present, viewOwner(s()));
    expect(st).toMatchObject({ name: "Display state 1", hidden: ["f_lid"], seeThrough: ["f_base"] });
    expect("explode" in st).toBe(false);
    useStore.setState({ hiddenParts: ["other_part"], transparentParts: [] });
    s().applyDisplayState(st.id);
    expect(s().hiddenParts).toEqual(["other_part", "f_lid"]);
    expect(s().transparentParts).toEqual(["f_base"]);
    s().renameDisplayState(st.id, "Inside");
    expect(displayStatesOf(s().history.present, viewOwner(s()))[0].name).toBe("Inside");
    useStore.setState({ activeTab: "a1" });
    s().saveDisplayState("Asm");
    // A state of another tab isn't applied here.
    useStore.setState({ hiddenInstances: [] });
    s().applyDisplayState(st.id);
    expect(s().hiddenInstances).toEqual([]);
    s().removeAssembly("a1");
    expect(displayStatesOf(s().history.present, "a1")).toEqual([]);
    s().deleteDisplayState(st.id);
    expect(s().history.present.displayStates).toBeUndefined();
  });
});
