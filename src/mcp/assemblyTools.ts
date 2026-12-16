/**
 * Claude's assembly tools: make an assembly, put copies of parts (or other
 * assemblies) in it, fix them, join them with mates, list the parts, check
 * for clashes, explode it, and look at it. Built on the same pure document
 * edits as the app (src/assembly), so everything stays editable there.
 *
 * Faces and edges on a copy are chosen as on a part (picks.ts: "top", "F3",
 * "E5", {"near": [x, y, z]}) — but as the copy sits in the assembly: "top" is
 * the copy's face facing +Z now, and positions are assembly positions.
 */
import { addAssembly, billOfMaterials, insertInstance, placedBox, putMate, removeInstances, removeMate, renameAssembly, setExplode, settleSolved, spotBeside, updateAssembly, updateInstance, type Box3 } from "../assembly/assembly";
import { setFlexible } from "../assembly/flexible";
import { DEFAULT_CLASH_OPTIONS, assemblyReport, judgeContacts, type ClashOptions } from "../assembly/assemblyCheck";
import { defaultFitRange, FIT_KIND_LABELS, fitFor, fitRangeFor, judgeFits, matePair, MAX_FIT, printFitsFrom, putFit, removeFit } from "../assembly/fits";
import { DEFAULT_FITS, type PrintFits } from "../model/printSettings";
import { findMesh, meshIdOf } from "../assembly/configured";
import { applyPlacement, compose, eulerDegFromQuat, IDENTITY, quatFromEulerDeg, rotate, type Placement, type Vec3 } from "../assembly/math";
import { settleCutCopies } from "../assembly/cutSettle";
import { MATE_ORDER, MATE_TYPES, nextMateName, rememberCutMeshes, rememberedCutMeshes, solveWithParts, type CutMeshes, type SolveResult } from "../assembly/mates";
import { isOrigin, originConnector, ORIGIN_PLANES, type OriginPlane } from "../assembly/origin";
import { cutMeshesFrom, cutsInsideSubAssemblies, explodeAssembly, FLAT_STEP_NOTE, hasAssemblyFeatures, instancesForKernel, partBox, storedCutInputs } from "../assembly/placed";
import { stepPartOffsets } from "../assembly/explode";
import { ownConnectorPick, vertexConnectorPick } from "../assembly/connectors";
import { cornersOf, type VertexRef } from "../geometry/vertexRef";
import { stepTree } from "../assembly/stepTree";
import { insertProblem, insertSubAssembly, leavesOf, ownBox, type Leaf } from "../assembly/subassembly";
import { RELATION_KINDS } from "../assembly/relations";
import { mateInactive } from "../assembly/suppress";
import type { EdgeRef, FaceRef, TopoPick } from "../geometry/topoRef";
import type { InstanceInput, PartMesh } from "../kernel/protocol";
import { assemblyFeaturesText, modifiedCopies } from "../assembly/assemblyFeatures";
import { newId } from "../model/document";
import type { Assembly, ConnectorSpot, Instance, JuraCADDocument, Mate, MateConnector, MateType } from "../model/types";
import { amount, bool, InputError, list, noExtras, object, oneOf, text, xyz, type Obj } from "./args";
import { pickEdges, pickFaces, PICK_HELP } from "./picks";
import { renderViews, type RenderPart, type RenderView } from "./render";
import type { Session } from "./session";
import { byName, r2, say, type ToolDef, type ToolResult } from "./toolKit";
import { faceColoursForExport } from "../model/faceColours";
import { exportColours } from "../model/finishes";

// ---------------------------------------------------------------------------
// Finding things

export const assembliesOf = (doc: JuraCADDocument) => doc.assemblies ?? [];
export const MAKE_ONE = 'make one with create_assembly, then insert parts with insert_into_assembly.';

/** The assembly named (or the only one, when there's just one). */
export function findAssembly(s: Session, ref: unknown, where = "assembly"): Assembly {
  const all = assembliesOf(s.doc);
  if ((ref === undefined || ref === null || ref === "") && all.length === 1) return all[0];
  if ((ref === undefined || ref === null || ref === "") && all.length > 1) throw new InputError(`${where}: say which assembly — ${all.map((a) => `"${a.name}"`).join(", ")}.`);
  return byName(all, ref, where, "assembly", MAKE_ONE);
}

/** Every part of every Part Studio as built now (with parts made in other configurations, for assemblies that show them). */
export function builtParts(s: Session): PartMesh[] {
  return s.buildAll().parts;
}

/** The parts Claude can insert: every Part Studio's parts in the configuration on show. */
function insertableParts(s: Session): PartMesh[] {
  return builtParts(s).filter((p) => !p.configuration);
}

export function solve(s: Session, asm: Assembly, hold: string[] = [], doc = s.doc): SolveResult {
  const stored = assembliesOf(doc);
  // A mate on a face made by assembly features (a drilled hole) is found on the cut copies — cut where the document
  // has the parts, as the app does, so the answer depends on the design alone (one solve, never flipping). Drilled
  // copies a Part Studio change moved are first taken where the solve now puts them (settleCutCopies, as the app does
  // after each rebuild), so the solver's copies are cut where they're shown; tools that commit store them there.
  const first = solverCuts(s, stored);
  const assemblies = first ? settleCutCopies(stored, builtParts(s), first) : stored;
  const cutMeshes = assemblies === stored ? first : solverCuts(s, assemblies);
  return solveWithParts(withSettled(asm, stored, assemblies), builtParts(s), { assemblies, hold, ...(cutMeshes ? { cutMeshes } : {}) });
}

/** `asm` (maybe a changed copy of one of `stored`) with the drilled copies `settled` moved. */
function withSettled(asm: Assembly, stored: readonly Assembly[], settled: readonly Assembly[]): Assembly {
  if (settled === stored) return asm;
  const was = stored.find((a) => a.id === asm.id);
  const now = settled.find((a) => a.id === asm.id);
  if (!was || !now || was === now) return asm;
  if (asm === was) return now;
  const moved = new Map(now.instances.filter((i, k) => i !== was.instances[k]).map((i) => [i.id, i.placement]));
  return moved.size ? { ...asm, instances: asm.instances.map((i) => (moved.has(i.id) && i.placement === was.instances.find((j) => j.id === i.id)?.placement ? { ...i, placement: moved.get(i.id)! } : i)) } : asm;
}

/** The mate solver's cut copies for these assemblies (see storedCutInputs), worked out once per design and build. */
export function solverCuts(s: Session, assemblies: readonly Assembly[]): CutMeshes | undefined {
  if (!assemblies.some((a) => a.features?.length)) return undefined;
  const parts = builtParts(s);
  const known = rememberedCutMeshes(assemblies, parts);
  if (known) return known;
  const inputs = storedCutInputs(assemblies, parts);
  const cuts = cutMeshesFrom(inputs.length ? s.withWholeEngine((e) => e.assemblyCuts(inputs)).meshes : []);
  rememberCutMeshes(assemblies, parts, cuts);
  return cuts;
}

/** The copies an assembly's features cut as shown (where the solve puts them), by key, in the part's own coordinates (undefined when none are). */
export function cutMeshesOf(s: Session, asm: Assembly, assemblies: readonly Assembly[] = assembliesOf(s.doc), solved?: SolveResult): Record<string, PartMesh> | undefined {
  if (!hasAssemblyFeatures(asm, assemblies)) return undefined;
  solverCuts(s, assemblies);
  const parts = builtParts(s);
  const r = s.withWholeEngine((e) => e.assemblyCuts(instancesForKernel(asm, parts, assemblies, solved ?? solveWithParts(asm, parts, { assemblies }))));
  return r.meshes.length ? Object.fromEntries(r.meshes.map((m) => [m.id, m])) : undefined;
}

const norm = (name: string) => name.toLowerCase().replace(/\s*\/\s*/g, " / ").replace(/\s+/g, " ").trim();

/** One part shown by the assembly, at any depth: a copy, or a part inside a sub-assembly copy ("Hinge <1> / Pin <1>"). */
export interface Target {
  leaf: Leaf;
  /** Where the part sits in the assembly now (its top-level copy's solved place, and its place inside that). */
  placement: Placement;
  mesh: PartMesh;
}

export function leafNames(leaves: Leaf[]): string {
  return leaves.map((l) => `"${l.name}"`).join(", ");
}

/** A part shown by the assembly, by its copy's name ("Bracket <1>"), or "Sub <1> / Part <1>" inside a sub-assembly. */
export function findTarget(s: Session, asm: Assembly, ref: unknown, where: string, solved = solve(s, asm)): Target {
  const parts = builtParts(s);
  const leaves = leavesOf(asm, parts, assembliesOf(s.doc));
  if (typeof ref !== "string" || !ref.trim()) throw new InputError(`${where}: give the name of a copy in ${asm.name}${leaves.length ? `, e.g. "${leaves[0].name}"` : ""}.`);
  const want = norm(ref);
  let leaf = leaves.find((l) => norm(l.name) === want || l.key.toLowerCase() === want);
  if (!leaf) {
    const top = asm.instances.find((i) => i.id.toLowerCase() === want || norm(i.name) === want);
    if (top?.subAssembly) {
      const inner = leaves.filter((l) => l.top === top.id);
      throw new InputError(`${where}: ${top.name} is a sub-assembly (it moves as one piece). Name a part inside it, e.g. ${leafNames(inner.slice(0, 4))}.`);
    }
    if (top?.suppressed) throw new InputError(`${where}: ${top.name} is suppressed (switched off). Switch it back on with place_instance {"suppressed": false} first.`);
    throw new InputError(`${where}: there's no copy called "${ref}" in ${asm.name}. ${leaves.length ? `Its parts are: ${leafNames(leaves)}.` : `It's empty: insert parts with insert_into_assembly.`}`);
  }
  const plain = findMesh(parts, meshIdOf(leaf.instance));
  if (!plain) throw new InputError(`${where}: ${leaf.name}'s part no longer exists in its Part Studio. Remove it (remove_from_assembly) or undo the change that removed the part.`);
  // A copy cut by the assembly's features: its faces as cut (a drilled hole's wall can be mated to), named by its part.
  const cut = cutMeshesOf(s, asm, assembliesOf(s.doc), solved)?.[leaf.key];
  const mesh = cut ? { ...plain, ...cut, id: plain.id, name: plain.name } : plain;
  const top = asm.instances.find((i) => i.id === leaf!.top)!;
  const at = solved.placements[top.id] ?? top.placement;
  return { leaf, placement: leaf.path.length ? compose(at, leaf.relative) : at, mesh };
}

const flipX = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

/**
 * A part's faces and edges as they sit in the assembly (moved, turned, and
 * flipped for a mirrored copy), numbered as on the part itself.
 */
export function placedFacesAndEdges(t: Target) {
  const mirrored = !!t.leaf.instance.mirrored;
  const point = (p: Vec3) => applyPlacement(t.placement, mirrored ? flipX(p) : p);
  const dir = (v: Vec3) => rotate(t.placement.rotation, mirrored ? flipX(v) : v);
  const faceRefs: FaceRef[] = t.mesh.faceRefs.map((f) => ({ ...f, center: point(f.center), normal: dir(f.normal) }));
  const edgeRefs: EdgeRef[] = t.mesh.edgeRefs.map((e) => ({ ...e, a: point(e.a), b: point(e.b), mid: point(e.mid) }));
  return { ...t.mesh, name: t.leaf.name, faceRefs, edgeRefs };
}

const fmtPoint = (p: Vec3) => `(${p.map(r2).join(", ")})`;

/** The copy's corner nearest a point given where the copy sits in the assembly (within 0.5 mm or 2 % of its size), in the part's own coordinates. */
function placedCorner(t: Target, at: Vec3, where: string): VertexRef {
  const mirrored = !!t.leaf.instance.mirrored;
  const point = (p: Vec3) => applyPlacement(t.placement, mirrored ? flipX(p) : p);
  const corners = cornersOf(t.mesh);
  if (!corners.length) throw new InputError(`${where}: ${t.leaf.name} has no corners (its edges are all closed loops, like a cylinder's). Give an edge or a face instead.`);
  const placed = corners.map((c) => point(c.p));
  const size = Math.hypot(...[0, 1, 2].map((k) => Math.max(...placed.map((p) => p[k])) - Math.min(...placed.map((p) => p[k]))));
  const gap = (p: Vec3) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
  const order = placed.map((_, i) => i).sort((a, b) => gap(placed[a]) - gap(placed[b]));
  if (gap(placed[order[0]]) > Math.max(0.5, 0.02 * size))
    throw new InputError(`${where}: ${t.leaf.name} has no corner at ${fmtPoint(at)} (as it sits in the assembly). The nearest corners are ${order.slice(0, 6).map((i) => fmtPoint(placed[i])).join(", ")}.`);
  return corners[order[0]];
}

/** For list_faces / list_edges with an instance: the copy's faces and edges as they sit in the assembly. */
export function instanceFaces(s: Session, assemblyRef: unknown, instanceRef: unknown) {
  const asm = findAssembly(s, assemblyRef);
  return placedFacesAndEdges(findTarget(s, asm, instanceRef, "instance"));
}

// ---------------------------------------------------------------------------
// Mates

const MATE_WORDS: Record<string, MateType> = {
  fasten: "fastened",
  fastened: "fastened",
  hinge: "revolute",
  revolute: "revolute",
  slider: "slider",
  cylindrical: "cylindrical",
  planar: "planar",
  pin_slot: "pinSlot",
  pinslot: "pinSlot",
  "pin slot": "pinSlot",
  parallel: "parallel",
  width: "width",
  tangent: "tangent",
  ball: "ball",
};

const MATE_HELP = MATE_ORDER.map((t) => `${t === "fastened" ? "fasten" : t === "revolute" ? "hinge (revolute)" : t === "pinSlot" ? "pin_slot" : t}: ${MATE_TYPES[t].description} Amounts: ${MATE_TYPES[t].values.map((v) => `${v.key} (${v.label}, ${v.unit})`).join(", ")}.`);

const CONNECTOR_HELP =
  `Each end is {"instance": "<copy name>", "face": …} or {"instance": …, "edge": …} (a round edge puts the connector at its centre, on its axis — the usual choice for hinges and pins in holes), optionally "at": "start" | "end" | "middle" on an edge; Width mates take "face" and "face2" (the two sides) on each end — on a sub-assembly copy, "instance2" may name another part of the same copy for "face2" (a slot made by two plates); {"origin": "Top" | "Front" | "Right"} is one of the assembly's own planes (it never moves); {"instance": …, "connector": "<name>"} is one of the part's own mate connectors (made in its Part Studio); {"instance": …, "vertex": [x, y, z]} is the copy's corner at that point (as it sits in the assembly now; list_edges with "corners": true lists a part's corners) — a connector there lined up with the part's own X, Y and Z (a Fasten between two corners keeps both parts the way up they're drawn). Faces and edges are chosen as on a part, but as the copy sits in the assembly now: ${PICK_HELP.faces} Edges: "E5" (list_edges with "assembly" and "instance" numbers them) or {"near": [x, y, z]}. A copy inside a sub-assembly is named "Sub <1> / Part <1>".`;

export function oneFaceOrEdge(placed: ReturnType<typeof placedFacesAndEdges>, original: PartMesh, o: Obj, key: "face" | "face2" | "edge", where: string): TopoPick {
  const sel = o[key];
  const picks = key === "edge" ? pickEdges(placed, [sel], `${where}.${key}`) : pickFaces(placed, [sel], `${where}.${key}`);
  if (picks.length !== 1) throw new InputError(`${where}.${key}: choose exactly one ${key === "edge" ? "edge" : "face"} (got ${picks.length}).`);
  const pick = picks[0];
  if (key === "edge" && pick.ref.kind !== "edge") throw new InputError(`${where}.edge: "${JSON.stringify(sel)}" is a face; give one edge, e.g. "E5" (list_edges shows them).`);
  // The part's own face or edge (the same number), as the app stores a click.
  const i = pick.ref.kind === "face" ? placed.faceRefs.indexOf(pick.ref) : placed.edgeRefs.indexOf(pick.ref as EdgeRef);
  const ref = pick.ref.kind === "face" ? original.faceRefs[i] : original.edgeRefs[i];
  return { partId: original.id, ref };
}

/** A described end of a mate, as a connector. */
function connector(s: Session, asm: Assembly, raw: unknown, where: string, width: boolean, solved: SolveResult): { c: MateConnector; label: string } {
  const o = object(raw, where);
  if (o.origin !== undefined) {
    noExtras(o, ["origin"], where);
    const plane = oneOf(o.origin, ORIGIN_PLANES, `${where}.origin`) as OriginPlane;
    return { c: originConnector(plane), label: `the assembly's ${plane} plane` };
  }
  noExtras(o, ["instance", "face", "face2", "instance2", "edge", "at", "connector", "vertex"], where);
  if (o.instance === undefined) throw new InputError(`${where}: give "instance" (a copy's name, e.g. "Bracket <1>") and a "face" or "edge" — or {"origin": "Top"}. ${CONNECTOR_HELP}`);
  const t = findTarget(s, asm, o.instance, `${where}.instance`, solved);
  // One of the part's own mate connectors (made in its Part Studio with add_feature "mate_connector").
  if (o.connector !== undefined) {
    if (o.face !== undefined || o.edge !== undefined || width) throw new InputError(`${where}: "connector" goes on its own (no face or edge), and not in a Width mate.`);
    const own = t.mesh.connectors ?? [];
    const want = typeof o.connector === "string" ? o.connector.trim().toLowerCase() : "";
    const mc = own.find((c) => c.id.toLowerCase() === want) ?? own.find((c) => c.name.toLowerCase() === want);
    if (!mc) throw new InputError(`${where}.connector: ${t.leaf.name} has ${own.length ? `these mate connectors: ${own.map((c) => c.name).join(", ")}` : "no mate connectors of its own (add one in its Part Studio with add_feature \"mate_connector\")"}.`);
    return { c: { instanceId: t.leaf.top, ...(t.leaf.path.length ? { path: t.leaf.path } : {}), ...ownConnectorPick(t.mesh.id, mc) }, label: `${t.leaf.name} (${mc.name})` };
  }
  // A corner of the copy (where it sits in the assembly now): a connector there, lined up with the part's X, Y and Z.
  if (o.vertex !== undefined) {
    if (o.face !== undefined || o.edge !== undefined || width) throw new InputError(`${where}: "vertex" goes on its own (no face or edge), and not in a Width mate.`);
    const corner = placedCorner(t, xyz(o.vertex, `${where}.vertex`, s.scope()).map((v) => v.value) as Vec3, `${where}.vertex`);
    return { c: { instanceId: t.leaf.top, ...(t.leaf.path.length ? { path: t.leaf.path } : {}), ...vertexConnectorPick(t.mesh.id, corner) }, label: `${t.leaf.name} (the corner at ${fmtPoint(corner.p)} on the part)` };
  }
  const placed = placedFacesAndEdges(t);
  if ((o.face === undefined) === (o.edge === undefined)) throw new InputError(`${where}: give either "face" or "edge" (one of them).`);
  if (o.face2 !== undefined && !width) throw new InputError(`${where}.face2 is only for Width mates (the second side).`);
  if (width && (o.face === undefined || o.face2 === undefined)) throw new InputError(`${where}: a Width mate needs "face" and "face2" — the two sides (of the slot on the first end, of the tab on the second).`);
  const pick = oneFaceOrEdge(placed, t.mesh, o, o.edge !== undefined ? "edge" : "face", where);
  // A Width mate's second side may be on another part of the same sub-assembly copy (a slot made by two plates).
  let t2 = t;
  if (o.instance2 !== undefined) {
    if (!width) throw new InputError(`${where}.instance2 is only for Width mates (the part the second side "face2" is on).`);
    t2 = findTarget(s, asm, o.instance2, `${where}.instance2`, solved);
    if (t2.leaf.top !== t.leaf.top || !t.leaf.path.length) {
      throw new InputError(`${where}.instance2: the second side can be on another part only inside the same sub-assembly copy as the first ("${t.leaf.name}"${t.leaf.path.length ? "" : " isn't in a sub-assembly"}). Otherwise give both sides on one part.`);
    }
  }
  const pick2 = width ? oneFaceOrEdge(t2 === t ? placed : placedFacesAndEdges(t2), t2.mesh, o, "face2", where) : undefined;
  if (pick2 && t2 === t && pick2.ref === pick.ref) throw new InputError(`${where}: "face" and "face2" are the same face; give the two different sides.`);
  const path2 = t2 !== t && t2.leaf.key !== t.leaf.key ? t2.leaf.path : undefined;
  let spot: ConnectorSpot | undefined;
  if (o.at !== undefined) {
    if (o.edge === undefined) throw new InputError(`${where}.at only goes with an edge.`);
    spot = oneOf(o.at, ["start", "end", "middle"] as const, `${where}.at`);
  }
  const c: MateConnector = {
    instanceId: t.leaf.top,
    ...(t.leaf.path.length ? { path: t.leaf.path } : {}),
    pick,
    ...(pick2 ? { pick2 } : {}),
    ...(path2 ? { path2 } : {}),
    ...(spot ? { spot } : {}),
  };
  const what = o.edge !== undefined ? `edge ${typeof o.edge === "string" ? o.edge : "near the point given"}` : `face ${typeof o.face === "string" ? o.face : "near the point given"}${pick2 ? ` and ${path2 ? `${t2.leaf.name}'s ` : ""}${typeof o.face2 === "string" ? o.face2 : "the face near the point given"}` : ""}`;
  return { c, label: `${t.leaf.name} (${what})` };
}

export function placementText(p: Placement): string {
  const turn = eulerDegFromQuat(p.rotation);
  return `at (${p.position.map(r2).join(", ")})${turn.some((v) => Math.abs(v) > 1e-6) ? `, turned ${turn.map(r2).join("°, ")}° about X, Y, Z` : ""}`;
}

function mateText(asm: Assembly, m: Mate, solved: SolveResult, assemblies: readonly Assembly[]): string {
  const end = (c: MateConnector) => {
    if (isOrigin(c)) return "the origin";
    const top = asm.instances.find((i) => i.id === c.instanceId);
    return top ? (c.path?.length ? `${top.name} / …` : top.name) : "(missing)";
  };
  const values = MATE_TYPES[m.type].values.map((v) => `${v.key} ${m.values[v.key] ?? "0"}${v.unit === "°" ? "°" : ""}`).join(", ");
  const off = mateInactive(asm, m, assemblies);
  const err = solved.mateErrors[m.id];
  const limits = Object.entries(m.limits ?? {})
    .map(([k, l]) => `${k} ${l.min?.trim() ? l.min : "…"} to ${l.max?.trim() ? l.max : "…"}`)
    .join(", ");
  return `- ${m.name} [${MATE_TYPES[m.type].label}] between ${end(m.a)} and ${end(m.b)}${m.flip ? ", flipped" : ""}; ${values}${limits ? `; limits: ${limits}` : ""}${m.suppressed ? " — suppressed (switched off)" : ""}${off ? ` — ${off}` : err ? ` — PROBLEM: ${err}` : ""}`;
}

// ---------------------------------------------------------------------------
// Reports and pictures

const AXIS_WORD = (axis: "x" | "y" | "z", flip?: boolean) => `${flip ? "−" : "+"}${axis.toUpperCase()}`;

/** Patterns, groups, relations, Replicates and exploded view steps, for describe_assembly. */
export function assemblyExtrasText(asm: Assembly, solved: SolveResult, leaves: Leaf[]): (string | null)[] {
  const name = (id: string) => asm.instances.find((i) => i.id === id)?.name ?? "(missing)";
  const mate = (id: string) => asm.mates?.find((m) => m.id === id)?.name ?? "(deleted mate)";
  const copies = (pred: (i: Instance) => boolean) => asm.instances.filter(pred).map((i) => i.name);
  const patterns = (asm.patterns ?? []).map((p) => {
    const what =
      p.kind === "linear"
        ? `linear, ${p.count} in a row along ${AXIS_WORD(p.axis, p.flip)}, ${p.amount} mm apart`
        : p.kind === "circular"
          ? `circular, ${p.count} round the ${p.axis.toUpperCase()} axis through (${(p.centre ?? [0, 0, 0]).map(r2).join(", ")}), spread over ${p.amount}°${p.flip ? " (the other way)" : ""}`
          : `mirror across ${p.plane ? `a face of ${name(p.plane.instanceId)}${p.plane.path?.length ? " / …" : ""}` : `the plane square to ${p.axis.toUpperCase()} through (${(p.centre ?? [0, 0, 0]).map(r2).join(", ")})`}${p.samePart ? ", symmetric parts shown as themselves" : ""}`;
    const err = solved.patternErrors?.[p.id];
    return `- ${p.name}: ${what}; of ${p.seeds.map(name).join(", ")}; copies ${copies((i) => i.copyOf?.pattern === p.id).join(", ") || "none"}${err ? ` — PROBLEM: ${err}` : ""}`;
  });
  const groups = (asm.groups ?? []).map((g) => `- ${g.name}: ${g.members.map(name).join(", ")} locked together${solved.groupErrors?.[g.id] ? ` — PROBLEM: ${solved.groupErrors[g.id]}` : ""}`);
  const relations = (asm.relations ?? []).map((r) => {
    const k = RELATION_KINDS[r.kind];
    return `- ${r.name} [${k.label}]: ${mate(r.driver)} drives ${mate(r.driven)}, ${k.ratioLabel.toLowerCase()} ${r.ratio}${k.ratioUnit === "×" ? "×" : ` ${k.ratioUnit}`}${r.reverse ? ", reversed" : ""}${solved.mateErrors[r.id] ? ` — PROBLEM: ${solved.mateErrors[r.id]}` : ""}`;
  });
  const reps = (asm.replicates ?? []).map((r) => `- ${r.name}: ${name(r.seed)} (held by ${mate(r.mate)}) copied into every matching hole: ${copies((i) => i.replicaOf?.replicate === r.id).join(", ") || "no copies"}`);
  const leafName = (top: string, path: string[]) => leaves.find((l) => l.top === top && l.path.join("/") === path.join("/"))?.name ?? `${name(top)} / (missing)`;
  const steps = (asm.explodeSteps ?? []).map((st, k) => `- Step ${k + 1}: ${[...st.instances.map(name), ...(st.parts ?? []).map((p) => leafName(p.instanceId, p.path))].join(", ")} moved ${st.distance} mm along ${AXIS_WORD(st.axis, st.flip)}`);
  return [
    patterns.length ? `Patterns:\n${patterns.join("\n")}` : null,
    groups.length ? `Groups:\n${groups.join("\n")}` : null,
    relations.length ? `Mate relations:\n${relations.join("\n")}` : null,
    reps.length ? `Replicates:\n${reps.join("\n")}` : null,
    steps.length ? `Exploded view steps (shown in get_views and exploded drawings):\n${steps.join("\n")}` : null,
  ];
}

/** Closed loops of mates (a linkage): which mates go round each, and whether it closes — a closed loop is fine. */
export function loopsText(asm: Assembly, solved: SolveResult): string | null {
  const loops = solved.loops ?? [];
  if (!loops.length) return null;
  const name = (id: string) => asm.mates?.find((m) => m.id === id)?.name ?? id;
  const lines = loops.map(
    (l) =>
      `- ${l.mates.map(name).join(" → ")}: ${l.closed ? "closes (the parts move together, like a linkage; dragging or setting one mate's amount moves the rest)" : "doesn't close (see the mate's PROBLEM above)"}`,
  );
  return `Loops of mates (parts reached two ways; the solver moves the mates' amounts so every loop closes):\n${lines.join("\n")}`;
}

function instancesText(asm: Assembly, solved: SolveResult): string[] {
  return asm.instances.map((i) => {
    const by = solved.drivenBy[i.id] ? asm.mates?.find((m) => m.id === solved.drivenBy[i.id])?.name : null;
    const kind = i.subAssembly ? " (sub-assembly)" : "";
    // Pattern and replicate copies follow their originals (they're no mate's, and not loose either).
    const follows = i.copyOf ? asm.patterns?.find((p) => p.id === i.copyOf!.pattern)?.name : i.replicaOf ? asm.replicates?.find((r) => r.id === i.replicaOf!.replicate)?.name : undefined;
    const state = i.suppressed ? "suppressed (switched off)" : i.fixed ? "fixed" : by ? `placed by ${by}` : follows ? `placed by ${follows} (follows its original)` : "free (not fixed or mated)";
    return `- ${i.name}${kind}: ${state}, ${placementText(solved.placements[i.id] ?? i.placement)}`;
  });
}

function partsListText(s: Session, asm: Assembly, structured: boolean): string {
  const parts = builtParts(s);
  const names = Object.fromEntries(parts.map((p) => [p.id, p.name]));
  const configs = Object.fromEntries((s.doc.configurations ?? []).map((c) => [c.id, c.name]));
  // Copies cut by the assembly's own features are lines of their own ("… (modified in assembly)").
  const modified = hasAssemblyFeatures(asm, assembliesOf(s.doc)) ? modifiedCopies(s.withWholeEngine((e) => e.assemblyCuts(instancesForKernel(asm, parts, assembliesOf(s.doc), solve(s, asm))))) : undefined;
  const rows = billOfMaterials(asm, names, configs, undefined, s.doc.partProperties, { assemblies: assembliesOf(s.doc), structured, ...(modified ? { modified } : {}) });
  if (!rows.length) return "Parts list: empty.";
  return `Parts list${structured ? " (structured)" : ""}:\n${rows
    .map((r, i) => `${"  ".repeat(r.level ?? 0)}${r.item ?? i + 1}. ${r.name} × ${r.quantity}${r.missing ? " (MISSING: its part no longer exists)" : ""}${r.properties?.number ? ` [${r.properties.number}]` : ""}`)
    .join("\n")}`;
}

/** The assembly's parts in their places (spread out if its exploded view is on), for pictures. */
export function assemblyInstances(s: Session, asm: Assembly, solved = solve(s, asm)): InstanceInput[] {
  const parts = builtParts(s);
  const assemblies = assembliesOf(s.doc);
  const tops = Object.fromEntries(asm.instances.map((i) => [i.id, solved.placements[i.id] ?? i.placement]));
  const exploded = asm.explode !== undefined || !!asm.explodeSteps?.length;
  if (!exploded) return instancesForKernel(asm, parts, assemblies, solved, tops);
  // As the app shows it: spread out, then the exploded view's steps (which can move parts inside sub-assemblies too).
  return instancesForKernel(asm, parts, assemblies, solved, explodeAssembly(asm, parts, tops, asm.explode ?? 0, assemblies), stepPartOffsets(asm.explodeSteps ?? []));
}

const COLOURS: [number, number, number][] = [[176, 196, 222], [222, 190, 150], [170, 210, 170], [215, 170, 200], [230, 220, 140], [160, 200, 215]];
const COLOUR_NAMES = ["blue", "tan", "green", "pink", "yellow", "teal"];

/** A picture of an assembly from some views (for get_views). */
export function assemblyViews(s: Session, asmRef: unknown, views: RenderView[], size: number): ToolResult {
  const asm = findAssembly(s, asmRef);
  const instances = assemblyInstances(s, asm);
  if (!instances.length) throw new InputError(`${asm.name} has nothing in it to look at yet. Insert parts with insert_into_assembly.`);
  const parts = builtParts(s);
  const render: RenderPart[] = [];
  const named: string[] = [];
  instances.forEach((inst, k) => {
    const mesh = findMesh(parts, inst.partId);
    if (!mesh) return;
    const place = (arr: ArrayLike<number>) => {
      const out = new Float32Array(arr.length);
      for (let i = 0; i + 2 < arr.length; i += 3) {
        const v: Vec3 = [arr[i], arr[i + 1], arr[i + 2]];
        const p = applyPlacement({ position: inst.position, rotation: inst.rotation }, inst.mirrored ? flipX(v) : v);
        out[i] = p[0];
        out[i + 1] = p[1];
        out[i + 2] = p[2];
      }
      return out;
    };
    render.push({ vertices: place(mesh.vertices), triangles: mesh.triangles, lines: place(mesh.lines), colour: COLOURS[k % COLOURS.length] });
    named.push(`${inst.name} ${COLOUR_NAMES[k % COLOURS.length]}`);
  });
  const img = renderViews(render, views, size);
  const exploded = asm.explode !== undefined || !!asm.explodeSteps?.length;
  return {
    content: [
      { type: "image", data: Buffer.from(img.png).toString("base64"), mimeType: "image/png" },
      { type: "text", text: `${asm.name}${exploded ? " (exploded view)" : ""}. Views: ${img.layout}. Colours: ${named.join(", ")}. describe_assembly gives exact positions.` },
    ],
  };
}

// ---------------------------------------------------------------------------
// Changes

/**
 * Make an assembly change: refused (nothing changed) if it makes a mate that
 * worked stop working; otherwise the parts are left where the mates put them
 * (as the app does) and it's committed.
 */
export async function tryAssemblyChange(s: Session, asmId: string, next: JuraCADDocument, verb: string, hold: string[] = []): Promise<{ asm: Assembly; solved: SolveResult }> {
  const before = assembliesOf(s.doc).find((a) => a.id === asmId);
  await s.buildAllAsync();
  const beforeProblems = before ? assemblyProblems(before, solve(s, before), assembliesOf(s.doc)) : {};
  await s.checkpoint();
  const asm = assembliesOf(next).find((a) => a.id === asmId)!;
  const solved = solve(s, asm, hold, next);
  // Anything that worked and doesn't now (a mate, a relation, a pattern, a group) — or something new that doesn't work.
  const fresh = Object.entries(assemblyProblems(asm, solved, assembliesOf(next))).filter(([id, p]) => beforeProblems[id]?.text !== p.text);
  if (fresh.length) {
    // (The advice about faces and flipping is for mates; a pattern, mirror or group that would break is changed or removed first.)
    const mates = new Set((asm.mates ?? []).map((m) => m.id));
    const others = fresh.filter(([id]) => !mates.has(id)).map(([, p]) => p.name);
    const advice = others.length === fresh.length ? `Change or remove ${others.join(" and ")} first (remove_assembly_item), then try again.` : `Check the faces or edges chosen (list_faces / list_edges with "assembly" and "instance"), try "flip": true, or un-fix a copy (place_instance "fixed": false) so the mate can move it.`;
    throw new InputError(`Couldn't ${verb} — ${fresh.map(([, p]) => `${p.name}: ${p.text}`).join("; ")}\nNothing was changed. ${advice}`);
  }
  s.throwIfCancelled();
  const settled = settleSolved(next, asmId, solved);
  s.commit(settled);
  const out = assembliesOf(settled).find((a) => a.id === asmId)!;
  return { asm: out, solved: solve(s, out, [], settled) };
}

/**
 * What doesn't work in an assembly as solved, by id: mates (not those
 * switched off with their parts), relations, patterns and groups — each with
 * its name and the plain-English reason.
 */
export function assemblyProblems(asm: Assembly, solved: SolveResult, assemblies: readonly Assembly[]): Record<string, { name: string; text: string }> {
  const out: Record<string, { name: string; text: string }> = {};
  for (const m of asm.mates ?? []) if (solved.mateErrors[m.id] && !mateInactive(asm, m, assemblies)) out[m.id] = { name: m.name, text: solved.mateErrors[m.id] };
  // (Relations' problems come back with the mates'.)
  for (const r of asm.relations ?? []) if (solved.mateErrors[r.id]) out[r.id] = { name: r.name, text: solved.mateErrors[r.id] };
  for (const p of asm.patterns ?? []) if (solved.patternErrors?.[p.id]) out[p.id] = { name: p.name, text: solved.patternErrors[p.id] };
  for (const g of asm.groups ?? []) if (solved.groupErrors?.[g.id]) out[g.id] = { name: g.name, text: solved.groupErrors[g.id] };
  return out;
}

export function rotationOf(v: unknown, where: string, s: Session): [number, number, number] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length !== 3) throw new InputError(`${where} should be three angles [about X, about Y, about Z] in degrees, e.g. [0, 0, 90].`);
  return v.map((x, k) => amount(x, `${where}[${k}]`, s.scope(), { unit: "°" }).value) as [number, number, number];
}

export const INSTANCE_REF = { type: "string", description: 'A copy\'s name, e.g. "Bracket <1>" (describe_assembly lists them).' };
export const ASSEMBLY_REF = { type: "string", description: 'The assembly\'s name, e.g. "Assembly 1" (optional when there is only one).' };

export const ASSEMBLY_TOOLS: ToolDef[] = [
  {
    name: "create_assembly",
    title: "Make an assembly",
    description:
      "Make a new assembly (a tab where copies of parts are put together and joined with mates, as in Onshape). Then insert_into_assembly, add_mate, describe_assembly, check_assembly. Parts come from every Part Studio of the design.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: 'e.g. "Hinge". Default "Assembly 1", "Assembly 2"…' } } },
    run: (s, a) => {
      noExtras(a, ["name"], "create_assembly");
      const id = newId("a");
      let next = addAssembly(s.doc, id);
      if (a.name !== undefined) {
        const name = text(a.name, "name").slice(0, 80);
        if (assembliesOf(s.doc).some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new InputError(`There's already an assembly called "${name}". Choose another name.`);
        next = renameAssembly(next, id, name);
      }
      s.commit(next);
      const asm = assembliesOf(s.doc).find((x) => x.id === id)!;
      const parts = insertableParts(s);
      return say(
        `Made ${asm.name}. It's empty.`,
        parts.length ? `Parts you can insert: ${parts.map((p) => `"${p.name}"`).join(", ")}.` : "There are no parts yet: build one in the Part Studio first (add_sketch, add_feature).",
        "Next: insert_into_assembly. The first copy is fixed where it is; join the others to it with add_mate.",
      );
    },
  },
  {
    name: "insert_into_assembly",
    title: "Put parts into an assembly",
    description:
      'Insert copies of a part ("part": its name, from any Part Studio) or of another assembly as one piece ("sub_assembly": its name) into an assembly. "count" copies (default 1). Each goes just beside what\'s already there unless "at" [x, y, z] (mm) and "rotate" [about X, about Y, about Z] (degrees) are given. The very first copy in an assembly is fixed where it is (as in Onshape); "fixed" sets it. Copies are named "Bracket <1>", "Bracket <2>"…',
    inputSchema: {
      type: "object",
      properties: {
        assembly: ASSEMBLY_REF,
        part: { type: "string" },
        sub_assembly: { type: "string" },
        count: { type: "number", description: "1–20, default 1." },
        at: { type: "array", items: {}, description: "[x, y, z] in mm (count must be 1)." },
        rotate: { type: "array", items: {}, description: "[about X, about Y, about Z] in degrees." },
        fixed: { type: "boolean" },
      },
    },
    run: async (s, a) => {
      noExtras(a, ["assembly", "part", "sub_assembly", "count", "at", "rotate", "fixed"], "insert_into_assembly");
      const asm0 = findAssembly(s, a.assembly);
      if ((a.part === undefined) === (a.sub_assembly === undefined)) throw new InputError('Give either "part" (a part\'s name) or "sub_assembly" (another assembly\'s name).');
      const count = a.count === undefined ? 1 : amount(a.count, "count", s.scope(), { integer: true, min: 1, unit: "" }).value;
      if (count > 20) throw new InputError("count can be at most 20. Insert more in another call, or use a pattern in the app.");
      if (a.at !== undefined && count > 1) throw new InputError('"at" puts one copy in one place: with "count" over 1, leave "at" out (they go side by side) or insert them one at a time.');
      const at = a.at === undefined ? null : xyz(a.at, "at", s.scope()).map((v) => v.value) as Vec3;
      const turn = rotationOf(a.rotate, "rotate", s);
      const fixed = a.fixed === undefined ? undefined : bool(a.fixed, "fixed");
      let doc = s.doc;
      const ids: string[] = [];
      let what: string;
      await s.checkpoint();
      await s.buildAllAsync();
      const parts = builtParts(s);
      for (let k = 0; k < count; k++) {
        const asm = assembliesOf(doc).find((x) => x.id === asm0.id)!;
        const solved = solveWithParts(asm, parts, { assemblies: assembliesOf(doc) });
        const rotation = turn ? quatFromEulerDeg(...turn) : IDENTITY.rotation;
        let own: Box3 | null;
        const id = newId("i");
        if (a.part !== undefined) {
          const part = s.part(insertableParts(s), a.part, "part");
          what = part.name;
          own = partBox(part);
          const spot = at ? { position: at, rotation } : own ? spotBeside(boxesInWith(s, asm, solved, doc), placedBox(own, { position: [0, 0, 0], rotation })) : IDENTITY;
          doc = insertInstance(doc, asm.id, { id: part.id, name: part.name }, { position: spot.position, rotation }, id);
        } else {
          const sub = byName(assembliesOf(doc), a.sub_assembly, "sub_assembly", "assembly", MAKE_ONE);
          const problem = insertProblem(doc, asm.id, sub.id);
          if (problem) throw new InputError(`${problem} Nothing was changed.`);
          what = sub.name;
          const probe = insertSubAssembly(doc, asm.id, sub.id, IDENTITY, id);
          const probeAsm = assembliesOf(probe).find((x) => x.id === asm.id)!;
          own = ownBox(probeAsm, probeAsm.instances.find((i) => i.id === id)!, parts, assembliesOf(probe), partBox);
          const spot = at ? { position: at, rotation } : own ? spotBeside(boxesInWith(s, asm, solved, doc), placedBox(own, { position: [0, 0, 0], rotation })) : IDENTITY;
          doc = insertSubAssembly(doc, asm.id, sub.id, { position: spot.position, rotation }, id);
        }
        if (fixed !== undefined) doc = updateInstance(doc, asm.id, id, { fixed });
        ids.push(id);
      }
      const { asm, solved } = await tryAssemblyChange(s, asm0.id, doc, "insert that");
      const added = asm.instances.filter((i) => ids.includes(i.id));
      return say(
        `Inserted ${added.length} cop${added.length === 1 ? "y" : "ies"} of ${what!} into ${asm.name}:`,
        ...added.map((i) => `- ${i.name}: ${i.fixed ? "fixed, " : ""}${placementText(solved.placements[i.id] ?? i.placement)}`),
        `${asm.name} now has ${asm.instances.length} cop${asm.instances.length === 1 ? "y" : "ies"}.`,
        asm.instances.length > 1 ? "Join them with add_mate (the faces are as the copies sit now: list_faces with \"assembly\" and \"instance\")." : null,
      );
    },
  },
  {
    name: "place_instance",
    title: "Move, fix or switch off a copy",
    description:
      'Change a copy in an assembly: "at" [x, y, z] (mm) and "rotate" [about X, about Y, about Z] (degrees) set where it sits (a copy placed by a mate goes where the mate puts it, whatever this says), "fixed": true holds it where it is (mates then move the other part), "suppressed": true switches it off (left out of the parts list, exports and checks), "flexible": true lets the parts inside a sub-assembly copy move (its own mates still hold them; a mate in this assembly can then move a part inside it, as in Onshape\'s Make flexible) — false makes it one rigid piece again, "name" renames it.',
    inputSchema: {
      type: "object",
      properties: { assembly: ASSEMBLY_REF, instance: INSTANCE_REF, at: { type: "array", items: {} }, rotate: { type: "array", items: {} }, fixed: { type: "boolean" }, suppressed: { type: "boolean" }, flexible: { type: "boolean" }, name: { type: "string" } },
      required: ["instance"],
    },
    run: async (s, a) => {
      noExtras(a, ["assembly", "instance", "at", "rotate", "fixed", "suppressed", "flexible", "name"], "place_instance");
      const asm = findAssembly(s, a.assembly);
      const inst = byName(asm.instances, a.instance, "instance", "copy", "insert parts with insert_into_assembly.");
      const solved = solve(s, asm);
      const now = solved.placements[inst.id] ?? inst.placement;
      const at = a.at === undefined ? null : (xyz(a.at, "at", s.scope()).map((v) => v.value) as Vec3);
      const turn = rotationOf(a.rotate, "rotate", s);
      const patch: Partial<Pick<Instance, "name" | "placement" | "fixed" | "suppressed">> = {};
      if (at || turn) patch.placement = { position: at ?? now.position, rotation: turn ? quatFromEulerDeg(...turn) : now.rotation };
      if (a.fixed !== undefined) patch.fixed = bool(a.fixed, "fixed");
      if (a.suppressed !== undefined) patch.suppressed = bool(a.suppressed, "suppressed");
      if (a.name !== undefined) {
        const name = text(a.name, "name").slice(0, 80);
        if (asm.instances.some((i) => i.id !== inst.id && i.name.toLowerCase() === name.toLowerCase())) throw new InputError(`There's already a copy called "${name}" in ${asm.name}. Choose another name.`);
        patch.name = name;
      }
      const flexible = a.flexible === undefined ? undefined : bool(a.flexible, "flexible");
      if (flexible !== undefined && (!inst.subAssembly || inst.mirrored))
        throw new InputError(`"flexible" is for sub-assembly copies (not mirror images); ${inst.name} ${inst.subAssembly ? "is a mirror image" : "is a part"}.`);
      if (!Object.keys(patch).length && flexible === undefined) throw new InputError('Say what to change: "at", "rotate", "fixed", "suppressed", "flexible" or "name".');
      // Fixing a copy keeps it where the mates have put it.
      if (patch.fixed && !patch.placement) patch.placement = now;
      let next = Object.keys(patch).length ? updateInstance(s.doc, asm.id, inst.id, patch) : s.doc;
      if (flexible !== undefined) next = updateAssembly(next, asm.id, (x) => setFlexible(x, inst.id, flexible));
      const r = await tryAssemblyChange(s, asm.id, next, `change ${inst.name}`);
      const after = r.asm.instances.find((i) => i.id === inst.id)!;
      const by = r.solved.drivenBy[inst.id] ? r.asm.mates?.find((m) => m.id === r.solved.drivenBy[inst.id])?.name : null;
      return say(
        `${after.name}: ${after.suppressed ? "suppressed (switched off)" : after.fixed ? "fixed" : by ? `placed by ${by}` : "free"}${after.flexible && !after.mirrored ? ", flexible" : ""}, ${placementText(r.solved.placements[after.id] ?? after.placement)}.`,
        r.solved.flexErrors?.[after.id] ? `Inside it: ${r.solved.flexErrors[after.id]}` : null,
        patch.placement && by && !after.fixed ? `Note: ${by} decides where it sits, so the position given only matters if that mate is removed.` : null,
      );
    },
  },
  {
    name: "remove_from_assembly",
    title: "Take copies out of an assembly",
    description: "Remove copies from an assembly (by name), with the mates on them.",
    inputSchema: { type: "object", properties: { assembly: ASSEMBLY_REF, instances: { type: "array", items: { type: "string" } } }, required: ["instances"] },
    run: async (s, a) => {
      noExtras(a, ["assembly", "instances"], "remove_from_assembly");
      const asm = findAssembly(s, a.assembly);
      const gone = list(a.instances, "instances").map((r, i) => byName(asm.instances, r, `instances[${i}]`, "copy", "insert parts with insert_into_assembly."));
      // Others stay where the mates had put them.
      const settled = settleSolved(s.doc, asm.id, solve(s, asm));
      const r = await tryAssemblyChange(s, asm.id, removeInstances(settled, asm.id, gone.map((i) => i.id)), "remove them");
      return say(`Removed ${gone.map((i) => i.name).join(", ")} from ${r.asm.name}; it has ${r.asm.instances.length} cop${r.asm.instances.length === 1 ? "y" : "ies"} left.`);
    },
  },
  {
    name: "add_mate",
    title: "Join two parts with a mate",
    description:
      `Join two copies in an assembly with a mate, as in Onshape: "first" (stays put) and "second" (moves to meet it). Each mate lines up a connector on each: on a flat face its centre with Z out of the face; on a round edge or face its centre and axis. Without "flip" the two Z directions point at each other (face to face, e.g. a lid's bottom on a box's top); "flip": true points them the same way. "values" set the amounts, e.g. {"gap": 2} or {"angle": 90} (mm and degrees, or maths as text). Types:\n${MATE_HELP.join("\n")}\n${CONNECTOR_HELP}\nIf the mate can't be satisfied, nothing is changed and the reason is given.`,
    inputSchema: {
      type: "object",
      properties: {
        assembly: ASSEMBLY_REF,
        type: { type: "string", enum: ["fasten", "hinge", "revolute", "slider", "cylindrical", "planar", "pin_slot", "parallel", "width", "tangent", "ball"] },
        first: { type: "object", description: '{"instance": "Base <1>", "face": "top"} or {"instance", "edge": "E5"} or {"origin": "Top"}' },
        second: { type: "object", description: '{"instance": "Lid <1>", "face": "bottom"}' },
        flip: { type: "boolean" },
        values: { type: "object" },
        name: { type: "string" },
      },
      required: ["type", "first", "second"],
    },
    run: async (s, a) => {
      noExtras(a, ["assembly", "type", "first", "second", "flip", "values", "name"], "add_mate");
      const asm = findAssembly(s, a.assembly);
      const word = typeof a.type === "string" ? a.type.trim().toLowerCase() : "";
      const type = MATE_WORDS[word];
      if (!type) throw new InputError(`type must be one of ${Object.keys(MATE_WORDS).filter((k) => !k.includes(" ") && k !== "pinslot" && k !== "fastened").map((k) => `"${k}"`).join(", ")} (got ${JSON.stringify(a.type)}).`);
      const solved = solve(s, asm);
      const first = connector(s, asm, a.first, "first", type === "width", solved);
      const second = connector(s, asm, a.second, "second", type === "width", solved);
      if (isOrigin(second.c) && !isOrigin(first.c)) throw new InputError('The origin never moves, so put it as "first" (the end that stays put).');
      if (isOrigin(first.c) && isOrigin(second.c)) throw new InputError("A mate needs at least one copy: both ends are the origin.");
      if (first.c.instanceId === second.c.instanceId && !isOrigin(first.c)) {
        throw new InputError(`Both ends are on ${asm.instances.find((i) => i.id === first.c.instanceId)?.name}${first.c.path || second.c.path ? " (a sub-assembly moves as one piece)" : ""}. A mate joins two different copies.`);
      }
      const defs = MATE_TYPES[type].values;
      const values: Record<string, string> = Object.fromEntries(defs.map((d) => [d.key, "0"]));
      if (a.values !== undefined) {
        const given = object(a.values, "values");
        noExtras(given, defs.map((d) => d.key), `values (for a ${MATE_TYPES[type].label} mate)`);
        for (const d of defs) {
          if (given[d.key] === undefined) continue;
          values[d.key] = amount(given[d.key], `values.${d.key}`, s.scope(), { unit: d.unit === "°" ? "°" : "mm" }).text;
        }
      }
      const name = a.name === undefined ? nextMateName(asm, type) : text(a.name, "name").slice(0, 80);
      // (Between two corners the connectors point the same way unless told: the parts keep their way up.)
      const mate: Mate = { id: newId("m"), name, type, a: first.c, b: second.c, flip: bool(a.flip, "flip", !!(first.c.vertex && second.c.vertex)), values };
      const r = await tryAssemblyChange(s, asm.id, putMate(s.doc, asm.id, mate), `add the ${MATE_TYPES[type].label} mate`, [mate.id]);
      const moved = r.asm.instances.filter((i) => r.solved.drivenBy[i.id] === mate.id);
      const fixedBoth = [first.c, second.c].every((c) => isOrigin(c) || r.asm.instances.find((i) => i.id === c.instanceId)?.fixed);
      return say(
        `Added ${mate.name} (${MATE_TYPES[type].label}) between ${first.label} and ${second.label}.`,
        moved.length ? `It places ${moved.map((i) => `${i.name} ${placementText(r.solved.placements[i.id] ?? i.placement)}`).join("; ")}.` : null,
        fixedBoth ? "Note: both ends are fixed, so nothing moved. Un-fix the second copy (place_instance \"fixed\": false) to let the mate place it." : null,
        MATE_TYPES[type].values.some((v) => v.free) ? `It can still move: ${MATE_TYPES[type].values.filter((v) => v.free).map((v) => v.label.toLowerCase()).join(", ")}.` : "It's held solid.",
        "Look at it with get_views {\"assembly\": …}.",
      );
    },
  },
  {
    name: "delete_mate",
    title: "Remove a mate",
    description: "Remove a mate from an assembly (by name). The parts stay where it had put them.",
    inputSchema: { type: "object", properties: { assembly: ASSEMBLY_REF, mate: { type: "string" } }, required: ["mate"] },
    run: async (s, a) => {
      noExtras(a, ["assembly", "mate"], "delete_mate");
      const asm = findAssembly(s, a.assembly);
      const mate = byName(asm.mates ?? [], a.mate, "mate", "mate", "add one with add_mate.");
      const settled = settleSolved(s.doc, asm.id, solve(s, asm));
      await tryAssemblyChange(s, asm.id, removeMate(settled, asm.id, mate.id), `remove ${mate.name}`);
      return say(`Removed ${mate.name}. The parts it held stay where they were, and are free to move.`);
    },
  },
  {
    name: "describe_assembly",
    title: "Describe an assembly",
    description:
      'An assembly as it is now: each copy (fixed, or which mate places it, and where it sits), each mate (type, ends, amounts, problems), the exploded view, and the parts list (each part once with how many; "structured": true lists sub-assemblies with their parts under them). With no assembly given and several in the design, lists them.',
    inputSchema: { type: "object", properties: { assembly: ASSEMBLY_REF, structured: { type: "boolean" } } },
    readOnly: true,
    run: (s, a) => {
      noExtras(a, ["assembly", "structured"], "describe_assembly");
      const all = assembliesOf(s.doc);
      if (a.assembly === undefined && all.length !== 1) {
        if (!all.length) return say(`The design has no assemblies yet: ${MAKE_ONE}`);
        return say(`The design has ${all.length} assemblies: ${all.map((x) => `"${x.name}" (${x.instances.length} copies, ${(x.mates ?? []).length} mates)`).join(", ")}. Say which one with "assembly".`);
      }
      const asm = findAssembly(s, a.assembly);
      const solved = solve(s, asm);
      const assemblies = assembliesOf(s.doc);
      const leaves = leavesOf(asm, builtParts(s), assemblies);
      const inner = leaves.filter((l) => l.path.length);
      return say(
        `${asm.name}: ${asm.instances.length} cop${asm.instances.length === 1 ? "y" : "ies"}, ${(asm.mates ?? []).length} mate(s).`,
        asm.instances.length ? `Copies:\n${instancesText(asm, solved).join("\n")}` : "No copies yet: insert parts with insert_into_assembly.",
        inner.length ? `Parts inside sub-assemblies (name them like this in add_mate): ${leafNames(inner)}.` : null,
        (asm.mates ?? []).length ? `Mates:\n${(asm.mates ?? []).map((m) => mateText(asm, m, solved, assemblies)).join("\n")}` : "No mates yet.",
        loopsText(asm, solved),
        ...assemblyExtrasText(asm, solved, leaves),
        assemblyFeaturesText(
          asm,
          (k) => leaves.find((l) => l.key === k)?.name ?? k,
          asm.features?.length ? s.withWholeEngine((e) => e.assemblyCuts(instancesForKernel(asm, builtParts(s), assemblies, solved))).errors : {},
        ),
        asm.explode !== undefined ? `Exploded view: on (spread ${asm.explode}).` : null,
        partsListText(s, asm, bool(a.structured, "structured")),
      );
    },
  },
  {
    name: "check_assembly",
    title: "Check an assembly for clashes and fits",
    description:
      'Check an assembly with the real shapes: parts that overlap (clash, with how deep), mates that don\'t work, and copies whose part is missing. "tolerance" (mm, default 0.01): overlaps and gaps up to this count as touching. "list_touching": true also lists parts that only touch. "fits" (default true): also the Fits section — every fit marked with mark_fit judged (OK / too tight / too loose / a gap instead / not lined up), and the gap of parts that nearly touch (within 1 mm; a pin in a hole on the diameter and a side, with which printed fit it is like — from the design\'s fit_press/fit_snug/fit_sliding/fit_loose variables, else the usual 0.1/0.2/0.3/0.5 mm; the app uses the same variables, else the printer settings).',
    inputSchema: { type: "object", properties: { assembly: ASSEMBLY_REF, tolerance: { type: "number" }, list_touching: { type: "boolean" }, fits: { type: "boolean" } } },
    readOnly: true,
    run: async (s, a) => {
      noExtras(a, ["assembly", "tolerance", "list_touching", "fits"], "check_assembly");
      const asm = findAssembly(s, a.assembly);
      const tolerance = a.tolerance === undefined ? DEFAULT_CLASH_OPTIONS.tolerance : amount(a.tolerance, "tolerance", s.scope(), { min: 0 }).value;
      if (tolerance > 10) throw new InputError("tolerance can be at most 10 mm.");
      const withFits = bool(a.fits, "fits", true);
      const options: ClashOptions = { ...DEFAULT_CLASH_OPTIONS, tolerance, ignoreTouching: !bool(a.list_touching, "list_touching"), ...(withFits ? { checkFits: true } : {}) };
      await s.checkpoint();
      await s.buildAllAsync();
      const solved = solve(s, asm);
      const assemblies = assembliesOf(s.doc);
      const instances = instancesForKernel(asm, builtParts(s), assemblies, solved);
      await s.checkpoint();
      const range = withFits ? fitRangeFor(asm.fits) : 0;
      const measured = instances.length > 1 ? s.withWholeEngine((e) => e.clashes(instances, options.tolerance, !options.ignoreTouching, range)) : [];
      const names = Object.fromEntries(builtParts(s).map((p) => [p.id, p.name]));
      const fits = withFits
        ? judgeFits({ measured, intended: asm.fits ?? [], tolerance, printFits: printFitsOf(s), nameOf: (k) => instances.find((i) => i.id === k)?.name })
        : undefined;
      const report = assemblyReport(asm, solved, names, judgeContacts(measured, options), options, { suppressed: asm.instances.filter((i) => i.suppressed).length }, assemblies, fits);
      return say(
        `${asm.name}: ${report.headline}`,
        ...report.parts.map((p) => `${p.name}:\n${p.findings.map((f) => `- ${f.level === "error" ? "PROBLEM: " : f.level === "warn" ? (p.partId === "fits" ? "LOOK: " : "CLASH: ") : ""}${f.text}`).join("\n")}`),
      );
    },
  },
  {
    name: "mark_fit",
    title: "Mark two parts as meant to fit",
    description:
      'Mark two copies in an assembly as meant to fit together a set amount, so check_assembly judges it: "kind" "press" (an interference fit: made a little too big on purpose, so it\'s pushed in and grips — the overlap must be in range, and it\'s no longer called a clash), "printed" (a printed press fit: for 3D printing a press fit is drawn with a small GAP, as printed holes come out a little small — judged as a gap round the printer\'s fit_press, default range fit_press ± 0.05) or "clearance" (a small gap so it slides or turns). "min"/"max" (mm) is the amount wanted: ON THE DIAMETER for a pin in a hole (so a pin 0.1 mm bigger than its hole is 0.1), otherwise straight across. Give the pair as "first" and "second" (copy names as in describe_assembly, e.g. "Pin <1>" or "Sub <1> / Pin <1>"), or "mate" (a mate\'s name: the two parts it joins). One fit per pair: marking it again replaces it. "remove": true takes the pair\'s mark away.',
    inputSchema: {
      type: "object",
      properties: {
        assembly: ASSEMBLY_REF,
        first: { type: "string" },
        second: { type: "string" },
        mate: { type: "string" },
        kind: { type: "string", enum: ["press", "printed", "clearance"] },
        min: { type: "number" },
        max: { type: "number" },
        remove: { type: "boolean" },
      },
    },
    run: async (s, a) => {
      noExtras(a, ["assembly", "first", "second", "mate", "kind", "min", "max", "remove"], "mark_fit");
      const asm = findAssembly(s, a.assembly);
      let pair: [string, string];
      let label: string;
      if (a.mate !== undefined) {
        if (a.first !== undefined || a.second !== undefined) throw new InputError('Give either "mate" or "first" and "second", not both.');
        const mate = byName(asm.mates ?? [], a.mate, "mate", "mate", "add one with add_mate, or give \"first\" and \"second\".");
        const p = matePair(mate);
        if (!p) throw new InputError(`${mate.name} joins a copy to the assembly's origin, not two parts. Give "first" and "second" instead.`);
        pair = p;
        label = `the parts ${mate.name} joins`;
      } else {
        if (a.first === undefined || a.second === undefined) throw new InputError('Give the two copies as "first" and "second" (e.g. "Pin <1>" and "Plate <1>"), or a "mate".');
        const solved = solve(s, asm);
        const t1 = findTarget(s, asm, a.first, "first", solved);
        const t2 = findTarget(s, asm, a.second, "second", solved);
        if (t1.leaf.key === t2.leaf.key) throw new InputError("first and second are the same copy: a fit is between two parts.");
        pair = [t1.leaf.key, t2.leaf.key];
        label = `${t1.leaf.name} and ${t2.leaf.name}`;
      }
      const existing = fitFor(asm, pair[0], pair[1]);
      if (bool(a.remove, "remove")) {
        if (a.kind !== undefined || a.min !== undefined || a.max !== undefined) throw new InputError('"remove" takes only the pair.');
        if (!existing) return say(`No fit is marked for ${label}.`);
        s.commit(updateAssembly(s.doc, asm.id, (x) => removeFit(x, existing.id)));
        return say(`Removed the ${FIT_KIND_LABELS[existing.kind]} of ${label}. An overlap between them counts as a clash again.`);
      }
      const kind = oneOf(a.kind, ["press", "printed", "clearance"] as const, "kind");
      const [d0, d1] = defaultFitRange(kind, printFitsOf(s));
      const min = a.min === undefined ? d0 : amount(a.min, "min", s.scope(), { min: 0 }).value;
      const max = a.max === undefined ? Math.max(d1, min) : amount(a.max, "max", s.scope(), { min: 0 }).value;
      if (max > MAX_FIT) throw new InputError(`max can be at most ${MAX_FIT} mm.`);
      if (min > max) throw new InputError(`min (${min}) is more than max (${max}).`);
      const fit = { id: existing?.id ?? newId("fit"), a: pair[0], b: pair[1], kind, min, max };
      s.commit(updateAssembly(s.doc, asm.id, (x) => putFit(x, fit)));
      return say(
        `Marked ${label} as a ${kind === "press" ? "press (interference) fit" : FIT_KIND_LABELS[kind]} of ${Math.round(min * 1000) / 1000}–${Math.round(max * 1000) / 1000} mm (on the diameter for a pin in a hole).`,
        "check_assembly now judges it in its Fits section.",
      );
    },
  },
  {
    name: "explode_assembly",
    title: "Explode an assembly",
    description:
      'Show an assembly spread apart (an exploded view) so you can see how it goes together: "spread" 0.2–10 (1 = each part moves out from the middle by its own distance from it again), or "spread": 0 to put it back together. Only the picture changes (get_views with "assembly", and drawings of it with "exploded"); mates, exports and clash checks keep the real places.',
    inputSchema: { type: "object", properties: { assembly: ASSEMBLY_REF, spread: { type: "number" } }, required: ["spread"] },
    run: (s, a) => {
      noExtras(a, ["assembly", "spread"], "explode_assembly");
      const asm = findAssembly(s, a.assembly);
      const spread = amount(a.spread, "spread", s.scope(), { min: 0, unit: "" }).value;
      if (spread > 10) throw new InputError("spread can be at most 10.");
      const next = setExplode(s.doc, asm.id, spread === 0 ? null : spread);
      if (next === s.doc || JSON.stringify(assembliesOf(next)) === JSON.stringify(assembliesOf(s.doc))) return say(spread === 0 ? `${asm.name} is already together.` : `${asm.name} is already spread ${spread}.`);
      s.commit(next);
      return say(spread === 0 ? `${asm.name} is back together.` : `${asm.name} is now shown spread apart (${spread}). Look at it with get_views {"assembly": "${asm.name}"}.`);
    },
  },
];

/** The printed fits to compare with: the design's fit_* variables, else the usual ones (the app falls back to the printer settings instead). */
function printFitsOf(s: Session): PrintFits {
  return printFitsFrom(
    s.doc.variables,
    (text) => {
      try {
        return amount(text, "fit", s.scope()).value;
      } catch {
        return null;
      }
    },
    DEFAULT_FITS,
  );
}

/** The boxes round what's in an assembly now (copies already added in this call count too), so a new copy goes beside them. */
function boxesInWith(s: Session, asm: Assembly, solved: SolveResult, doc: JuraCADDocument): Box3[] {
  const parts = builtParts(s);
  const out: Box3[] = [];
  for (const i of asm.instances) {
    if (i.suppressed) continue;
    const b = ownBox(asm, i, parts, assembliesOf(doc), partBox);
    if (b) out.push(placedBox(b, solved.placements[i.id] ?? i.placement));
  }
  return out;
}

/** Export an assembly's parts in their places (export_model with "assembly"). */
export async function exportAssemblyBytes(s: Session, asm: Assembly, format: "stl" | "3mf" | "step" | "obj" | "glb", mtlName = "model.mtl"): Promise<{ bytes: Uint8Array; count: number; notes: string[]; mtl?: Uint8Array }> {
  await s.buildAllAsync();
  const solved = solve(s, asm);
  const instances = instancesForKernel(asm, builtParts(s), assembliesOf(s.doc), solved);
  if (!instances.length) throw new InputError(`${asm.name} has nothing in it to export yet. Insert parts with insert_into_assembly.`);
  await s.checkpoint();
  const notes: string[] = [];
  let mtl = undefined as Uint8Array | undefined;
  const bytes = await s.withWholeEngine(async (e) => {
    const said = (r: { cutNotes?: string[] }) => notes.push(...(r.cutNotes ?? []).map((n) => `PROBLEM (assembly feature): ${n}`));
    if (format === "obj") {
      const r = e.exportObj([], "normal", `${s.doc.name} ${asm.name}`, mtlName, exportColours(s.doc), s.doc.finishes ?? {}, instances, faceColoursForExport(s.doc));
      said(r);
      mtl = new TextEncoder().encode(r.mtl);
      return new TextEncoder().encode(r.obj);
    }
    if (format === "glb") {
      const r = e.exportGlb([], "normal", `${s.doc.name} ${asm.name}`, exportColours(s.doc), s.doc.finishes ?? {}, instances, faceColoursForExport(s.doc));
      said(r);
      return new Uint8Array(r.data);
    }
    if (format === "stl") {
      const r = e.exportStl([], "normal", instances);
      said(r);
      return new Uint8Array(r.stl);
    }
    if (format === "3mf") {
      const r = e.export3mf([], "normal", `${s.doc.name} ${asm.name}`, exportColours(s.doc), instances, faceColoursForExport(s.doc));
      said(r);
      return new Uint8Array(r.data);
    }
    // STEP keeps the assembly's structure (sub-assemblies, each part once, every copy placed), as the app's export does —
    // unless parts inside sub-assemblies are cut by assembly features (then every part is listed on its own).
    const flat = cutsInsideSubAssemblies(asm, builtParts(s), assembliesOf(s.doc));
    if (flat) notes.push(FLAT_STEP_NOTE);
    const cut = hasAssemblyFeatures(asm, assembliesOf(s.doc)) ? new Set(e.assemblyCuts(instances).cut) : undefined;
    const tree = flat ? null : stepTree(asm, builtParts(s), solved.placements, assembliesOf(s.doc), solved.inner, cut);
    const r = await e.exportStep([], exportColours(s.doc), instances, tree ?? undefined, faceColoursForExport(s.doc));
    said(r);
    return new Uint8Array(r.step);
  });
  return { bytes, count: instances.length, notes, ...(mtl ? { mtl } : {}) };
}
