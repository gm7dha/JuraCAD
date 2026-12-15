/** Draft's further choices, pure: reading and changing them, the note, defaults for new drafts, Accept and Delete with dependents. */
import { describe, expect, it } from "vitest";
import { draftNote, isPartingDraft, NEW_DRAFT, parseDraftDef, withDraftDef } from "../src/model/draftDef";
import { createFeature, emptyDocument, parseDocument } from "../src/model/document";
import { missingPick } from "../src/model/draftReady";
import { findDependents } from "../src/model/dependents";
import type { Feature } from "../src/model/types";

describe("draftDef", () => {
  it("is read carefully, odd values dropped", () => {
    expect(parseDraftDef(null)).toBeNull();
    expect(parseDraftDef("x")).toBeNull();
    expect(parseDraftDef({ type: "parting", tangent: true, allSides: true, part: "f1" })).toEqual({ type: "parting", tangent: true, allSides: true, part: "f1" });
    expect(parseDraftDef({ type: "weird", tangent: "yes", part: "f1" })).toEqual({});
  });

  it("changes keep it small", () => {
    expect(withDraftDef({ type: "parting", tangent: true }, { type: "neutral" })).toEqual({ tangent: true });
    expect(withDraftDef({ allSides: true, part: "p" }, { allSides: false })).toEqual({});
    expect(isPartingDraft({ draftDef: { type: "parting" } })).toBe(true);
    expect(isPartingDraft({})).toBe(false);
  });

  it("new drafts get tangent propagation; old files open unchanged", () => {
    const doc = emptyDocument();
    expect(createFeature(doc, "draft").draftDef).toEqual(NEW_DRAFT);
    const old = { ...createFeature(doc, "draft"), picks: [] } as Feature;
    delete old.draftDef;
    const read = parseDocument({ ...doc, format: "partsmith", version: 1, features: [old] })!;
    expect(read.features[0].draftDef).toBeUndefined();
    const withDef = parseDocument({ ...doc, format: "partsmith", version: 1, features: [{ ...old, draftDef: { type: "parting", tangent: false } }] })!;
    expect(withDef.features[0].draftDef).toEqual({ type: "parting", tangent: false });
  });

  it("Accept waits for faces unless every side face is ticked", () => {
    const d = { ...createFeature(emptyDocument(), "draft"), picks: [] } as Feature;
    expect(missingPick(d)).toMatch(/faces/);
    expect(missingPick({ ...d, draftDef: { allSides: true, part: "p1" } })).toBeNull();
  });

  it("every side face needs its part", () => {
    const box = { ...createFeature(emptyDocument(), "box"), id: "p1" } as Feature;
    const d = { ...createFeature(emptyDocument(), "draft"), id: "d1", picks: [], draftDef: { allSides: true, part: "p1" } } as Feature;
    expect(findDependents([box, d], ["p1"]).dependents).toContain("d1");
  });

  it("says what was tapered", () => {
    expect(draftNote({ picked: 1, tangent: 0, sides: 0 })).toBeNull();
    expect(draftNote({ picked: 1, tangent: 7, sides: 0 })).toBe("7 faces running smoothly on from it were tapered too (Tangent propagation).");
    expect(draftNote({ picked: 0, tangent: 0, sides: 4, above: 4, below: 4 })).toMatch(/^Tapered 4 faces above the parting line and 4 faces below it\. 4 faces running along the pull/);
  });
});

describe("draftNote, a parting line beside the part", () => {
  it("says the plane doesn't run through the faces", () => {
    expect(draftNote({ picked: 0, tangent: 0, sides: 4, above: 4, below: 0 })).toMatch(/^Tapered 4 faces, all above the parting line \(it doesn't run through them/);
  });
});
