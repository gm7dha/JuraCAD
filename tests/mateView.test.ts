import { beforeEach, describe, expect, it } from "vitest";

import { connectorFrameFor, solveWithParts } from "../src/assembly/mates";
import { applyPlacement, IDENTITY, quatFromAxisAngle, rotate, type Placement } from "../src/assembly/math";
import { draftAfterPick, fastenedPlacement, forPreview, isMated, mateIconPlaces, mateKeys, previewDraft, snapMate, snapTurn, spreadIcons, type MateInProgress } from "../src/assembly/mateView";
import { emptyDocument, historyOf } from "../src/model/document";
import { useStore } from "../src/model/store";
import type { Assembly, Instance, Mate, MateConnector } from "../src/model/types";
import { boxFace, boxMesh } from "./support/boxMesh";

const close = (a: readonly number[], b: readonly number[], digits = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));
const base = boxMesh("p_base", [0, 0, 0], [40, 30, 10]);
const lid = boxMesh("p_lid", [0, 0, 0], [20, 20, 5]);
const parts = [base, lid];
const inst = (id: string, partId: string, fixed: boolean, placement: Placement = IDENTITY): Instance => ({ id, partId, name: id, placement, fixed });
const away: Placement = { position: [100, 0, 0], rotation: quatFromAxisAngle([0, 0, 1], 0.3) };
const asm = (mates: Mate[] = []): Assembly => ({ id: "a1", name: "Assembly 1", instances: [inst("i_base", "p_base", true), inst("i_lid", "p_lid", false, away)], mates });
const top = (): MateConnector => ({ instanceId: "i_base", pick: boxFace(base, [0, 0, 1]) });
const under = (): MateConnector => ({ instanceId: "i_lid", pick: boxFace(lid, [0, 0, -1]), point: [10, 10, 0] });
const fasten = (extra: Partial<Mate> = {}): Mate => ({ id: "m1", name: "Fasten 1", type: "fastened", a: top(), b: under(), flip: false, values: { gap: "0", angle: "0", dx: "0", dy: "0" }, ...extra });

describe("mate icons in the view", () => {
  it("sit at the first connector where the solve puts it, with the parts they join", () => {
    const a = asm([fasten()]);
    const solved = solveWithParts(a, parts);
    const [icon] = mateIconPlaces(a, parts, solved.placements);
    // The base's top face's middle.
    close(icon.at, [20, 15, 10]);
    expect(icon).toMatchObject({ id: "m1", type: "fastened", keys: ["i_base", "i_lid"], inactive: false });
    // The lid's bottom (its connector) lands on the same place.
    const lidAt = applyPlacement(solved.placements.i_lid, connectorFrameFor(a, parts, under())!.origin);
    close(lidAt, [20, 15, 10]);
  });

  it("go on the other part for a mate to the origin, and are faint when suppressed", () => {
    const a = asm([fasten({ a: { instanceId: "@origin", pick: { partId: "", ref: { kind: "face", surface: "PLANE", center: [0, 0, 0], normal: [0, 0, 1] } } }, suppressed: true })]);
    const [icon] = mateIconPlaces(a, parts, { i_base: IDENTITY, i_lid: away });
    expect(icon.keys).toEqual(["i_lid"]);
    expect(icon.inactive).toBe(true);
    close(icon.at, applyPlacement(away, [10, 10, 0]));
    expect(mateKeys({ a: { instanceId: "s1", path: ["inner"], pick: top().pick }, b: under() })).toEqual(["s1/inner", "i_lid"]);
  });

  it("on top of each other on screen are put side by side", () => {
    const shift = spreadIcons([{ x: 100, y: 100 }, { x: 103, y: 101 }, { x: 300, y: 50 }], 24);
    expect(shift[2]).toEqual({ dx: 0, dy: 0 });
    const a = { x: 100 + shift[0].dx, y: 100 + shift[0].dy };
    const b = { x: 103 + shift[1].dx, y: 101 + shift[1].dy };
    expect(Math.abs(a.x - b.x)).toBeCloseTo(24, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
    expect((a.x + b.x) / 2).toBeCloseTo(101.5, 6);
  });
});

describe("the mate dialog's live preview", () => {
  const draft = (): MateInProgress => ({ id: "m1", name: "Fasten 1", type: "fastened", flip: false, values: { gap: "0", angle: "0", dx: "0", dy: "0" } });

  it("only while the first connector is picked and the second isn't, and never on the same part", () => {
    expect(previewDraft(draft(), under())).toBeNull();
    const first = draftAfterPick(draft(), top(), true);
    expect(previewDraft(first, null)).toBeNull();
    expect(previewDraft(first, { ...top(), pick: boxFace(base, [1, 0, 0]) })).toBeNull();
    expect(previewDraft({ ...first, type: "width" }, under())).toBeNull();
    const done = previewDraft(first, under())!;
    expect(done.a?.instanceId).toBe("i_base");
    expect(done.b?.instanceId).toBe("i_lid");
    expect(previewDraft(done, under())).toBeNull();
    // The face under the pointer keeps where it's touched only when that matters.
    expect(forPreview(under()).point).toBeUndefined();
    expect(forPreview({ ...under(), spot: "clicked" }).point).toEqual([10, 10, 0]);
  });
});

describe("Snap mode", () => {
  it("turns the dragged part the least, face to face", () => {
    const fa = connectorFrameFor(asm(), parts, top())!;
    const fb = connectorFrameFor(asm(), parts, under())!;
    // Turned 80° about Z now: the nearest quarter turn is 90°.
    const pb: Placement = { position: [0, 0, 0], rotation: quatFromAxisAngle([0, 0, 1], (80 * Math.PI) / 180) };
    const { angle, placement } = snapTurn(fa, IDENTITY, fb, pb);
    const turned = rotate(placement.rotation, [1, 0, 0]);
    // Whichever quarter turn won, the part's X ends up within 45° of where it was pointing.
    expect(turned[0] * Math.cos((80 * Math.PI) / 180) + turned[1] * Math.sin((80 * Math.PI) / 180)).toBeGreaterThan(Math.SQRT1_2);
    expect([0, 90, 180, 270]).toContain(angle);
    // Face to face: the lid's bottom faces down, onto the base's top.
    close(rotate(placement.rotation, [0, 0, -1]), [0, 0, -1]);
    close(fastenedPlacement(fa, IDENTITY, fb, angle).position, placement.position);
  });

  it("fastens the part where it was dragged by, onto where it was let go", () => {
    const a = asm();
    const target: MateConnector = { ...top(), point: [30, 5, 10] };
    const grab: MateConnector = { ...under(), point: [5, 5, 0] };
    const mate = snapMate(a, parts, target, grab, {}, { id: "m9", name: "Fasten 1" })!;
    expect(mate).toMatchObject({ type: "fastened", flip: false, a: { spot: "clicked" }, b: { spot: "clicked" } });
    const solved = solveWithParts({ ...a, mates: [mate] }, parts);
    expect(solved.mateErrors).toEqual({});
    close(applyPlacement(solved.placements.i_lid, [5, 5, 0]), [30, 5, 10]);
    // The lid sits on the base, its bottom on the top.
    close(rotate(solved.placements.i_lid.rotation, [0, 0, 1]), [0, 0, 1]);
    expect(snapMate(a, parts, grab, { ...grab }, {}, { id: "x", name: "x" })).toBeNull();
    expect(isMated({ ...a, mates: [mate] }, "i_lid")).toBe(true);
    expect(isMated(a, "i_lid")).toBe(false);
  });
});

describe("mating in the app", () => {
  const s = () => useStore.getState();
  beforeEach(() => {
    const doc = { ...emptyDocument(), assemblies: [asm()] };
    useStore.setState({ history: historyOf(doc), activeTab: "a1", parts, mateDraft: null, editing: null, sketch: null, versionView: null, hiddenInstances: [], transparentInstances: [] });
  });

  it("the preview puts the part exactly where Accept does", () => {
    s().startMate("fastened");
    s().pickMateConnector(top());
    const preview = previewDraft(s().mateDraft!.mate, forPreview(under()))!;
    const shown = solveWithParts({ ...asm(), mates: [{ ...preview, a: preview.a!, b: preview.b! }] }, parts, { hold: [preview.id] });
    s().pickMateConnector(under());
    expect(s().commitMateDraft()).toBe(true);
    const stored = s().history.present.assemblies![0].instances.find((i) => i.id === "i_lid")!.placement;
    close(stored.position, shown.placements.i_lid.position);
    close(stored.rotation, shown.placements.i_lid.rotation);
    expect(s().mateDraft).toBeNull();
  });

  it("after Accept the mate tool stays ready for another of the same kind, until Esc", () => {
    s().startMate("revolute");
    s().pickMateConnector(top());
    s().pickMateConnector(under());
    const steps = s().history.past.length;
    expect(s().commitMateDraft(true)).toBe(true);
    expect(s().history.past.length).toBe(steps + 1);
    const next = s().mateDraft!;
    expect(next.mode).toBe("create");
    expect(next.mate.type).toBe("revolute");
    expect(next.mate.name).toBe("Hinge 2");
    expect(next.mate.a).toBeUndefined();
    s().cancelMateDraft();
    expect(s().mateDraft).toBeNull();
    expect(s().history.present.assemblies![0].mates).toHaveLength(1);
  });

  it("editing a mate and accepting closes the dialog", () => {
    s().addMate(fasten());
    s().editMate("m1");
    s().commitMateDraft(true);
    expect(s().mateDraft).toBeNull();
  });

  it("a Snap mate is one undo step and settles the part", () => {
    const steps = s().history.past.length;
    const mate = snapMate(asm(), parts, { ...top(), point: [30, 5, 10] }, { ...under(), point: [5, 5, 0] }, {}, { id: "m9", name: "Fasten 1" })!;
    s().addMate(mate);
    expect(s().history.past.length).toBe(steps + 1);
    const lidAt = s().history.present.assemblies![0].instances.find((i) => i.id === "i_lid")!.placement;
    close(applyPlacement(lidAt, [5, 5, 0]), [30, 5, 10]);
  });
});
