/**
 * Mates: how two parts in an assembly are joined, like Onshape's mates.
 * Each mate lines up a connector on one part with a connector on another,
 * then allows only certain movements (turning, sliding…) whose amounts are
 * stored with the mate.
 *
 * Solving works outwards from the fixed parts: a part joined by a mate to an
 * already placed part is placed by that mate. Closed loops of mates (where a
 * part is reached two ways — a four-bar linkage, a slider-crank) are closed by
 * adjusting the movements of the mates round them (see solveAssembly).
 */
import { applyRelations } from "./relations";
import { evaluate, getCurrentScope, namesIn, type Scope } from "../model/expr";
import type { Assembly, AssemblyPattern, Instance, Mate, MateConnector, MateType } from "../model/types";
import { sameRef } from "../geometry/topoRef";
import { applyPlacement, compose, IDENTITY, invert, quatConjugate, quatFromAxisAngle, quatFromEulerDeg, quatMultiply, rotate, sub, type Placement, type Vec3 } from "./math";
import { connectorFrameOnParts, cornerOnCopy, framePlacement, widthFrame, type Frame } from "./connectors";
import { axisPlane, flipOwnPlane, mirrorAcross, OWN_YZ, patternStep, placeCopy, placedConnector, type MirrorPlane, type OwnPlane } from "./patterns";
import { findMesh, meshIdOf } from "./configured";
import { withoutSuppressed } from "./suppress";
import { isOrigin, ORIGIN_ID, originFrame } from "./origin";
import { pathProblem } from "./paths";
import { ownSymmetry, subAssemblySymmetry } from "./symmetry";
import { expandFlexible, hasFlexible, isCopyOrigin, isFlexible, relativeToTop, type FlexBody } from "./flexible";
import type { PartMesh } from "../kernel/protocol";

export interface MateValueDef {
  key: string;
  label: string;
  unit: "mm" | "°";
  /** A movement the mate allows (shown with a slider), rather than a fixed offset. */
  free: boolean;
}

export interface MateTypeDef {
  type: MateType;
  label: string;
  description: string;
  values: MateValueDef[];
}

const angle = (free: boolean, label = "Turn"): MateValueDef => ({ key: "angle", label, unit: "°", free });
const gap: MateValueDef = { key: "gap", label: "Gap", unit: "mm", free: false };

export const MATE_TYPES: Record<MateType, MateTypeDef> = {
  fastened: {
    type: "fastened",
    label: "Fasten",
    description: "Joins the two parts solidly — no movement. Use the gap, turn and shifts to set exactly where it sits.",
    values: [gap, angle(false), { key: "dx", label: "Shift X", unit: "mm", free: false }, { key: "dy", label: "Shift Y", unit: "mm", free: false }],
  },
  revolute: {
    type: "revolute",
    label: "Hinge",
    description: "Lets the part turn around the connectors' shared axis, like a hinge or a wheel on an axle.",
    values: [angle(true, "Angle"), gap],
  },
  slider: {
    type: "slider",
    label: "Slider",
    description: "Lets the part slide along the connectors' axis, without turning.",
    values: [{ key: "distance", label: "Distance", unit: "mm", free: true }, angle(false)],
  },
  cylindrical: {
    type: "cylindrical",
    label: "Cylindrical",
    description: "Lets the part slide along and turn around the axis, like a pin in a hole.",
    values: [{ key: "distance", label: "Distance", unit: "mm", free: true }, angle(true, "Angle")],
  },
  planar: {
    type: "planar",
    label: "Planar",
    description: "Keeps two faces together while the part slides and turns on the face.",
    values: [
      { key: "dx", label: "Slide X", unit: "mm", free: true },
      { key: "dy", label: "Slide Y", unit: "mm", free: true },
      angle(true, "Angle"),
      gap,
    ],
  },
  pinSlot: {
    type: "pinSlot",
    label: "Pin slot",
    description: "A pin in a slot: the part slides along the slot (the connector's X direction) and turns about the pin.",
    values: [{ key: "dx", label: "Along the slot", unit: "mm", free: true }, angle(true, "Angle"), gap],
  },
  parallel: {
    type: "parallel",
    label: "Parallel",
    description: "Keeps the connectors' Z axes pointing the same way; the part can move anywhere and turn about that axis.",
    values: [
      { key: "dx", label: "Move X", unit: "mm", free: true },
      { key: "dy", label: "Move Y", unit: "mm", free: true },
      { key: "distance", label: "Move Z", unit: "mm", free: true },
      angle(true, "Angle"),
    ],
  },
  width: {
    type: "width",
    label: "Width",
    description: "Centres a part between two faces of another — like a tab in a slot: pick the two sides of the slot, then the two sides of the tab. It can still slide along and turn.",
    values: [
      { key: "dx", label: "Slide X", unit: "mm", free: true },
      { key: "dy", label: "Slide Y", unit: "mm", free: true },
      angle(true, "Angle"),
    ],
  },
  tangent: {
    type: "tangent",
    label: "Tangent",
    description: "Keeps a round face touching another face — a roller on a flat, a wheel against a wheel, a ball on a plate. Pick at least one round face (a cylinder or ball). The part can slide, turn and roll while staying in touch.",
    values: [
      { key: "dx", label: "Slide", unit: "mm", free: true },
      { key: "dy", label: "Slide sideways", unit: "mm", free: true },
      angle(true, "Angle"),
      { key: "roll", label: "Roll", unit: "°", free: true },
      gap,
    ],
  },
  ball: {
    type: "ball",
    label: "Ball",
    description: "Keeps two points together while the part turns any way, like a ball joint.",
    values: [
      { key: "rx", label: "Tilt about X", unit: "°", free: true },
      { key: "ry", label: "Tilt about Y", unit: "°", free: true },
      { key: "rz", label: "Turn about Z", unit: "°", free: true },
    ],
  },
};

export const MATE_ORDER: MateType[] = ["fastened", "revolute", "slider", "cylindrical", "planar", "pinSlot", "parallel", "width", "tangent", "ball"];

/**
 * The limits on a mate's movements, worked out from what's typed (missing
 * ends are ±Infinity). Only movements (free amounts) can have limits.
 */
export function mateLimits(mate: Pick<Mate, "type" | "limits">): { limits: Record<string, { min: number; max: number }>; errors: Record<string, string> } {
  const limits: Record<string, { min: number; max: number }> = {};
  const errors: Record<string, string> = {};
  for (const def of MATE_TYPES[mate.type].values) {
    const l = mate.limits?.[def.key];
    if (!def.free || !l) continue;
    const end = (src: string | undefined, fallback: number, word: string): number => {
      if (!src?.trim()) return fallback;
      const r = evaluate(src);
      if (r.ok) return r.value;
      errors[def.key] = `${word} limit: ${r.error}`;
      return fallback;
    };
    const min = end(l.min, -Infinity, "Lowest");
    const max = end(l.max, Infinity, "Highest");
    if (min > max && !errors[def.key]) errors[def.key] = "The lowest limit is more than the highest.";
    if (min > -Infinity || max < Infinity) limits[def.key] = { min, max };
  }
  return { limits, errors };
}

/** Keep a movement's amount within its limits. */
export function clampToLimits(mate: Pick<Mate, "type" | "limits">, key: string, value: number): number {
  const l = mateLimits(mate).limits[key];
  return l && l.min <= l.max ? Math.max(l.min, Math.min(l.max, value)) : value;
}

/** Values worked out from what's typed (0 where blank), kept within any limits; errors by key. */
export function mateValues(mate: Pick<Mate, "type" | "values" | "limits">): { values: Record<string, number>; errors: Record<string, string> } {
  const values: Record<string, number> = {};
  const { limits, errors } = mateLimits(mate);
  for (const def of MATE_TYPES[mate.type].values) {
    const src = (mate.values[def.key] ?? "").trim();
    if (!src) {
      values[def.key] = 0;
    } else {
      const r = evaluate(src);
      if (r.ok) values[def.key] = r.value;
      else errors[def.key] = r.error;
    }
    const l = limits[def.key];
    if (l && l.min <= l.max && values[def.key] !== undefined) values[def.key] = Math.max(l.min, Math.min(l.max, values[def.key]));
  }
  return { values, errors };
}

const RAD = Math.PI / 180;
const HALF_TURN_X: Placement = { position: [0, 0, 0], rotation: quatFromAxisAngle([1, 0, 0], Math.PI) };

/**
 * Where the second connector sits relative to the first: the mate's
 * movement, then (unless flipped) a half turn so the two Z axes face each
 * other — so two faces end up touching, face to face.
 */
export function mateOffset(type: MateType, v: Record<string, number>, flip: boolean): Placement {
  const z = (v.gap ?? 0) + (v.distance ?? 0);
  const turn = quatFromAxisAngle([0, 0, 1], (v.angle ?? 0) * RAD);
  let offset: Placement = { position: [v.dx ?? 0, v.dy ?? 0, z], rotation: turn };
  if (type === "ball") offset = { position: [0, 0, 0], rotation: quatFromEulerDeg(v.rx ?? 0, v.ry ?? 0, v.rz ?? 0) };
  return flip ? offset : compose(offset, HALF_TURN_X);
}

/** A face as a Tangent mate sees it: Z points out to where the other face touches (across a cylinder's axis), X along a cylinder's axis. */
export interface TangentSide {
  frame: Frame;
  kind: "plane" | "cylinder" | "sphere";
  radius: number;
}

export function tangentSide(f: Frame): TangentSide | null {
  if (f.surface === "plane") return { frame: f, kind: "plane", radius: 0 };
  if (f.surface === "cylinder") return { frame: { origin: f.origin, z: f.x, x: f.z }, kind: "cylinder", radius: f.radius ?? 0 };
  if (f.surface === "sphere") return { frame: f, kind: "sphere", radius: f.radius ?? 0 };
  return null;
}

const turnAbout = (axis: Vec3, radians: number): Placement => ({ position: [0, 0, 0], rotation: quatFromAxisAngle(axis, radians) });
const shift = (x: number, y: number, z: number): Placement => ({ position: [x, y, z], rotation: [0, 0, 0, 1] });

/**
 * Where the round side `b` sits on side `a` for a Tangent mate (relative to
 * their tangent frames): slid `dx`, `dy` over a's surface (on a cylinder, along
 * its axis and round it; on a ball, round it — distances measured on the
 * surface), touching at the radii plus the gap, turned about the line between
 * them, then rolled about b's own axis.
 */
export function tangentOffset(a: Pick<TangentSide, "kind" | "radius">, b: Pick<TangentSide, "kind" | "radius">, v: Record<string, number>): Placement {
  const dx = v.dx ?? 0;
  const dy = v.dy ?? 0;
  let move: Placement;
  if (a.kind === "cylinder") move = compose(shift(dx, 0, 0), turnAbout([1, 0, 0], -dy / Math.max(a.radius, 1e-9)));
  else if (a.kind === "sphere") move = compose(turnAbout([0, 1, 0], dx / Math.max(a.radius, 1e-9)), turnAbout([1, 0, 0], -dy / Math.max(a.radius, 1e-9)));
  else move = shift(dx, dy, 0);
  const touch = shift(0, 0, a.radius + b.radius + (v.gap ?? 0));
  const roll = turnAbout([1, 0, 0], (v.roll ?? 0) * RAD);
  return compose(compose(compose(compose(move, touch), turnAbout([0, 0, 1], (v.angle ?? 0) * RAD)), HALF_TURN_X), roll);
}

/** Looks up a connector's frame on its instance's part, or null if it can't be found any more. */
export type FrameLookup = (mate: Mate, side: "a" | "b") => Frame | null;

/** An assembly's own copies cut by its own features, by instance id (see SolveOptions.cutMeshes). */
export type CutMeshes = (assemblyId: string) => Readonly<Record<string, PartMesh>> | undefined;

/** The cut copies worked out for a state of the document's assemblies and the parts as built (`rememberCutMeshes`). */
const remembered = new WeakMap<readonly Assembly[], WeakMap<readonly PartMesh[], CutMeshes>>();

/**
 * Says which cut copies go with these assemblies and parts (the app once the geometry worker has cut them, the Claude
 * extension as it solves), so every solve of that state finds them — sub-assemblies solved for the 3D view, exports
 * and drawings too — without each caller passing them on.
 */
export function rememberCutMeshes(assemblies: readonly Assembly[], parts: readonly PartMesh[], cuts: CutMeshes): void {
  let byParts = remembered.get(assemblies);
  if (!byParts) remembered.set(assemblies, (byParts = new WeakMap()));
  byParts.set(parts, cuts);
}

/** The cut copies remembered for these assemblies and parts, if any. */
export function rememberedCutMeshes(assemblies: readonly Assembly[] | undefined, parts: readonly PartMesh[]): CutMeshes | undefined {
  if (!assemblies) return undefined;
  const known = remembered.get(assemblies)?.get(parts);
  if (known || !carryOver) return known;
  // A state not cut yet (an edit made a new assemblies array): the latest copies, while new ones are on their way.
  const carried = carryOver(assemblies, parts);
  if (carried?.same) rememberCutMeshes(assemblies, parts, carried.cuts);
  return carried?.cuts;
}

/** (Set by the app: the latest cut copies for a state not cut yet, and whether they're exactly what it would cut.) */
let carryOver: ((assemblies: readonly Assembly[], parts: readonly PartMesh[]) => { cuts: CutMeshes; same: boolean } | undefined) | null = null;

/**
 * How the solve finds cut copies for a document state the worker hasn't cut yet: the app gives the latest ones it has
 * (`same` when that state would be cut exactly the same — they're then kept for it), so an edit elsewhere never makes a
 * pin in a drilled hole jump out until the worker answers.
 */
export function carryCutMeshesOver(fn: typeof carryOver): void {
  carryOver = fn;
}

/** The cut copy of instance `key` of `a` (a "copy/inner" key reaches into the sub-assemblies it names). */
function cutMeshAt(a: Assembly, key: string, assemblies: readonly Assembly[] | undefined, cuts: CutMeshes | undefined): PartMesh | undefined {
  if (!cuts) return undefined;
  const steps = key.split("/");
  let level: Assembly | undefined = a;
  for (const id of steps.slice(0, -1)) {
    const i: Instance | undefined = level?.instances.find((x) => x.id === id);
    level = i?.subAssembly ? assemblies?.find((x) => x.id === i.subAssembly) : undefined;
    if (!level) return undefined;
  }
  // (A flattened view of flexible copies has ids "copy/inner" of its own: tried as they are first.)
  return (steps.length > 1 ? cuts(a.id)?.[key] : undefined) ?? (level ? cuts(level.id)?.[steps[steps.length - 1]] : undefined);
}

const samePlace = (p: Placement, q: Placement): boolean =>
  p.position.every((v, k) => Math.abs(v - q.position[k]) < 1e-6) &&
  (p.rotation.every((v, k) => Math.abs(v - q.rotation[k]) < 1e-7) || p.rotation.every((v, k) => Math.abs(v + q.rotation[k]) < 1e-7));

/**
 * Mates on a face only an assembly feature made (a drilled hole's wall) of a part the solve moves from where the
 * document has it. The feature's cut stays where it was made in the assembly, so once the part moves the face isn't
 * there any more: solving with such a mate would only flip between two answers. They're switched off and said instead.
 */
function cutFaceMoved(assembly: Assembly, parts: PartMesh[], assemblies: readonly Assembly[] | undefined, cuts: CutMeshes, places: Record<string, Placement>): Record<string, { part: string; text: string }> {
  const out: Record<string, { part: string; text: string }> = {};
  for (const m of assembly.mates ?? []) {
    if (m.suppressed) continue;
    for (const side of ["a", "b"] as const) {
      const c = m[side];
      if (isOrigin(c) || c.path?.length) continue;
      const instance = assembly.instances.find((i) => i.id === c.instanceId);
      if (!instance || instance.subAssembly || !cutMeshAt(assembly, instance.id, assemblies, cuts)) continue;
      const now = places[instance.id];
      if (!now || samePlace(now, instance.placement)) continue;
      const plain = connectorFrameFor(assembly, parts, c, assemblies);
      const withCuts = connectorFrameFor(assembly, parts, c, assemblies, [], cuts);
      // (A corner the plain part has near one the cut made isn't it: what counts is where it's found with the cuts.)
      if (plain && (!c.vertex || (withCuts && Math.hypot(...sub(plain.origin, withCuts.origin)) < 1e-9))) continue;
      if (!withCuts) continue;
      out[m.id] = { part: instance.id, text: `This mate uses a ${c.vertex ? "corner" : "face"} made by an assembly feature on ${instance.name}, and the mate would move ${instance.name} away from where the feature cut it — so the ${c.vertex ? "corner" : "face"} wouldn't be there any more. Mate the other part to it instead, or fix ${instance.name} where it is.` };
      break;
    }
  }
  return out;
}

/**
 * Solve once; if a mate on a cut-made face is what moves its part off where it was cut, solve again without it and
 * say why (see cutFaceMoved). A part moved by something else — the part under it made thicker in its Part Studio, a
 * Fasten mate following it — keeps its mates: solved without the suspects it goes to the same place, so they aren't
 * what moves it. Never more than three solves, so it always settles.
 */
function settledWithCuts(assembly: Assembly, parts: PartMesh[], options: SolveOptions, solve: (a: Assembly) => SolveResult): SolveResult {
  const r = solve(assembly);
  if (!options.cutMeshes) return r;
  const moved = cutFaceMoved(assembly, parts, options.assemblies, options.cutMeshes, r.placements);
  const ids = Object.keys(moved);
  if (!ids.length) return r;
  const off = (list: readonly string[]): Assembly => ({ ...assembly, mates: (assembly.mates ?? []).map((m) => (list.includes(m.id) ? { ...m, suppressed: true } : m)) });
  const without = solve(off(ids));
  const blamed = ids.filter((id) => {
    const part = moved[id].part;
    const there = without.placements[part];
    return !there || !samePlace(there, r.placements[part]);
  });
  if (!blamed.length) return r;
  const again = blamed.length === ids.length ? without : solve(off(blamed));
  return { ...again, mateErrors: { ...again.mateErrors, ...Object.fromEntries(blamed.map((id) => [id, moved[id].text])) } };
}

export interface SolveResult {
  /** Where every instance ends up. */
  placements: Record<string, Placement>;
  /** Mate id → plain-English reason it couldn't be used. */
  mateErrors: Record<string, string>;
  /** Instances placed by a mate (instance id → mate id); the rest sit where they were put. */
  drivenBy: Record<string, string>;
  /** Movements changed to close loops of mates (mate id → amount key → value). */
  adjusted?: Record<string, Record<string, number>>;
  /**
   * Closed loops of mates (a part reached two ways, as in a four-bar linkage): the mates round each one (the mate that
   * closes it first) and whether it closed. Missing when there are none.
   */
  loops?: { mates: string[]; closed: boolean }[];
  /** Pattern id → plain-English reason its copies couldn't be placed. */
  patternErrors?: Record<string, string>;
  /** Group id → plain-English reason its parts couldn't be kept together. */
  groupErrors?: Record<string, string>;
  /**
   * Flexible sub-assemblies: where each part inside one ended up, relative to
   * its top-level copy (by key, "copy/part"; see flexible.ts). Missing when the
   * assembly has no flexible copies.
   */
  inner?: Record<string, Placement>;
  /** Flexible copy (top-level instance id) → plain-English reason something inside it couldn't be met. */
  flexErrors?: Record<string, string>;
}

/** How much a turn counts against a gap when closing loops: 1 radian ≈ this many mm. */
const TURN_WEIGHT = 20;
/** Dragging a part in a loop: the pointer's move is followed in steps of at most this (mm), at most DRAG_STEPS of them. */
const DRAG_STEP = 5;
const DRAG_STEPS = 16;
/** …each step at most this many tries to get nearer. */
const DRAG_ITERATIONS = 12;
/** …and, while working out which way to go, a loop's gap counts this many times the distance to the pointer. */
const LOOP_WEIGHT = 1000;

/** What a mate closing a loop that can't close says: the other mates in the loop, by name. */
function loopProblem(others: readonly string[]): string {
  const list = others.length > 1 ? `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]}` : others[0];
  return `This mate can't be met together with the other mates in its loop${others.length ? ` (${list})` : ""} — the parts can't reach that far, or the mates pull against each other. Change a size or an amount, suppress one of them, or let one of them move (a Hinge or Slider instead of Fasten).`;
}

/**
 * Place every instance, starting from the fixed ones and following the mates.
 * When mates form a closed loop (a part reached two ways, like a four-bar
 * linkage), the movements the mates allow (hinge angles, slider distances…)
 * are adjusted until the loop closes; only if it can't be closed is a mate
 * reported as disagreeing.
 */
export interface SolveOptions {
  /**
   * Mates whose movements were just set (typed, dragged or animated): loops
   * are closed by moving the other mates first, so these stay as set unless
   * the loop can't close any other way.
   */
  hold?: readonly string[];
  /**
   * Every assembly in the document, so connectors on parts inside a
   * sub-assembly can be found (each sub-assembly placed by its own mates).
   * Not needed when the assembly has no sub-assemblies.
   */
  assemblies?: readonly Assembly[];
  /**
   * Mirrors that show a symmetric part as itself (the same hand as its original):
   * the plane of its own that the part is symmetric across (solveWithParts works it
   * out from the part's shape). Missing or null: the part isn't (known to be) symmetric.
   */
  symmetry?: (instance: Instance) => OwnPlane | null;
  /** (Inside the solver) mirrors across faces: each one's plane where the face ended up, worked out by a first pass. */
  facePlanes?: Record<string, MirrorPlane | string>;
  /**
   * Copies cut by assembly features, for each assembly (this one and its sub-assemblies): a mate on a face only the
   * cut copy has (a drilled hole's wall) is found on these. Each assembly's are cut by its own features with its
   * parts where the document has them (`storedCutInputs` in placed.ts), so they never depend on the solve. Missing = none.
   */
  cutMeshes?: CutMeshes;
  /**
   * A part being dragged by a point (a part in a loop of mates): `local` is the point on the part (in its own
   * coordinates), `point` where the pointer wants it. The movements of the mates leading to it and round the loops are
   * changed so it follows as near as the mates allow, every loop kept closed.
   */
  dragTarget?: { instance: string; local: Vec3; point: Vec3 };
  /** (Inside the solver) a flattened assembly's flexible sub-assembly parts (see flexible.ts). */
  flex?: { bodies: Record<string, FlexBody>; patternFrames: Record<string, string> };
}

/** A connector on its own, looked up like a mate's first side. */
const asMate = (c: MateConnector): Mate => ({ id: "", name: "", type: "fastened", a: c, b: c, flip: false, values: {} });

/** How many times face-mirrors are solved again while their faces still move (a mirror across a face of another mirror's copy needs one more each). */
const FACE_PASSES = 8;
/** A face counts as not moving when its plane moves less than this (mm; and turns less than about 0.06°). */
const FACE_STILL = 1e-6;

/**
 * Where each face-mirror's face is, given where the parts are, as a plane — or
 * a plain-English reason it can't be used.
 */
function mirrorFacePlanes(input: Assembly, frameOf: FrameLookup, placements: Record<string, Placement>): Record<string, MirrorPlane | string> {
  const out: Record<string, MirrorPlane | string> = {};
  for (const p of input.patterns ?? []) {
    if (p.kind !== "mirror" || !p.plane) continue;
    const c = p.plane;
    const on = input.instances.find((i) => i.id === c.instanceId);
    if (!isOrigin(c) && !on) {
      out[p.id] = "The face it mirrors across was on a part that's been removed. Pick another face, or one of the assembly's planes.";
      continue;
    }
    if (on?.copyOf?.pattern === p.id) {
      out[p.id] = "It can't mirror across a face of one of its own copies. Pick a face on another part, or one of the assembly's planes.";
      continue;
    }
    if (on?.suppressed) {
      out[p.id] = `The face it mirrors across is on ${on.name}, which is suppressed. Unsuppress it, or pick another face.`;
      continue;
    }
    const f = frameOf(asMate(c), "a");
    const at = on ? placements[on.id] ?? on.placement : IDENTITY;
    if (p.placed) {
      // A mate connector placed on the face or edge (any kind): moved and tilted, then mirrored across its XY plane.
      if (!f) {
        out[p.id] = "The face or edge its mate connector is on can't be found any more. Pick a face or edge again, or one of the assembly's planes.";
        continue;
      }
      const placed = placedConnector(compose(at, framePlacement(f)), p.placed);
      if ("error" in placed) {
        out[p.id] = placed.error;
        continue;
      }
      out[p.id] = { point: placed.position, normal: rotate(placed.rotation, [0, 0, 1]) };
      continue;
    }
    if (!f || f.surface !== "plane") {
      out[p.id] = "The face it mirrors across can't be found any more (or isn't flat). Pick a flat face again, or one of the assembly's planes.";
      continue;
    }
    const w = placeFrame(at, f);
    out[p.id] = { point: w.origin, normal: w.z };
  }
  return out;
}

/** Whether a face-mirror's plane stayed put from one pass to the next. */
function samePlane(a: MirrorPlane | string | undefined, b: MirrorPlane | string | undefined): boolean {
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  const la = Math.hypot(...a.normal) || 1;
  const lb = Math.hypot(...b.normal) || 1;
  const na = a.normal.map((v) => v / la);
  const nb = b.normal.map((v) => v / lb);
  const turn = Math.hypot(na[0] - nb[0], na[1] - nb[1], na[2] - nb[2]);
  const off = Math.abs((b.point[0] - a.point[0]) * na[0] + (b.point[1] - a.point[1]) * na[1] + (b.point[2] - a.point[2]) * na[2]);
  return turn < 1e-6 && off < FACE_STILL;
}

/**
 * Mirrors across faces. First the assembly is solved with those mirrors' copies
 * left where they are, to see where each face is; then again, mirroring across
 * those faces — and again while any face still moves (a face on another
 * mirror's copy, which only gets to its place in the pass before). A face that
 * keeps moving is on a part that depends on the mirror's own copies (fastened
 * to one, say): mirroring would chase it for ever, so that mirror's copies are
 * left where they are and it says why.
 */
function solveWithFaceMirrors(input: Assembly, frameOf: FrameLookup, options: SolveOptions): SolveResult {
  const faced = (input.patterns ?? []).filter((p) => p.kind === "mirror" && p.plane);
  const skip: Record<string, string> = Object.fromEntries(faced.map((p) => [p.id, "(first pass)"]));
  let result = solveAssembly(input, frameOf, { ...options, facePlanes: skip });
  let planes = mirrorFacePlanes(input, frameOf, result.placements);
  let stuck: AssemblyPattern[] = [];
  for (let pass = 0; pass < FACE_PASSES; pass++) {
    result = solveAssembly(input, frameOf, { ...options, facePlanes: planes });
    const again = mirrorFacePlanes(input, frameOf, result.placements);
    stuck = faced.filter((p) => !samePlane(planes[p.id], again[p.id]));
    if (!stuck.length) return result;
    planes = again;
  }
  // Still moving: hold those mirrors' copies where they are, and say why.
  const held = { ...planes };
  for (const p of stuck) held[p.id] = "(held)";
  result = solveAssembly(input, frameOf, { ...options, facePlanes: held });
  const patternErrors = { ...result.patternErrors };
  for (const p of stuck)
    patternErrors[p.id] = "This mirror's face is on a part that depends on the mirror's own copies (it's mated to one of them, say), so the copies can't settle. Pick a face on another part, or one of the assembly's planes.";
  return { ...result, patternErrors };
}

export function solveAssembly(input: Assembly, frameOf: FrameLookup, options: SolveOptions = {}): SolveResult {
  // Mirrors across a face: find where the face is first (its part placed by its own mates), then mirror across it.
  if (!options.facePlanes && (input.patterns ?? []).some((p) => p.kind === "mirror" && p.plane)) return solveWithFaceMirrors(input, frameOf, options);
  // Relations (gears, rack and pinion, screws) set the amounts of the mates they drive.
  // Suppressed parts (and the mates on them) are left out; they stay where they were.
  const related = applyRelations(withoutSuppressed(input));
  const assembly = related.assembly;
  // The assembly's origin, when a mate uses it: a part that's always fixed where it is.
  const origin: Instance | null = (assembly.mates ?? []).some((m) => isOrigin(m.a) || isOrigin(m.b))
    ? { id: ORIGIN_ID, partId: ORIGIN_ID, name: "Origin", placement: IDENTITY, fixed: true }
    : null;
  const everything = origin ? [origin, ...assembly.instances] : assembly.instances;
  const instances = new Map(everything.map((i) => [i.id, i]));
  const mateErrors: Record<string, string> = { ...related.errors };

  // Mates that can be used: both parts present, connectors found, values readable.
  interface Usable {
    mate: Mate;
    a: string;
    b: string;
    fa: Frame;
    fb: Frame;
    values: Record<string, number>;
    /** Tangent mates: both sides' surfaces (round one second; `swapped` when that's the first part's). */
    tangent?: { a: TangentSide; b: TangentSide; swapped: boolean };
  }
  /** A join between two instances: a mate, a pattern copy following its original, or two grouped parts (a → b, and back). */
  interface Link {
    u: Usable | null;
    patternId: string | null;
    groupId?: string;
    /** Holds a fixed part of a flexible sub-assembly to its copy (that copy's id). */
    flexTop?: string;
    a: string;
    b: string;
    fwd: (p: Placement) => Placement;
    back: (p: Placement) => Placement;
  }
  const usable: Usable[] = [];
  for (const mate of assembly.mates ?? []) {
    if (mate.suppressed) continue;
    const ia = instances.get(mate.a.instanceId);
    const ib = instances.get(mate.b.instanceId);
    if (!ia || !ib) {
      mateErrors[mate.id] = "One of its parts has been removed from the assembly.";
      continue;
    }
    if (ia.id === ib.id) {
      mateErrors[mate.id] = ia.id === ORIGIN_ID ? "Both connectors are on the origin — pick a face or edge on a part for one of them." : "Both connectors are on the same part — pick a face or edge on another part.";
      continue;
    }
    const fa = frameOf(mate, "a");
    const fb = frameOf(mate, "b");
    if (mate.type === "width" && (!mate.a.pick2 || !mate.b.pick2)) {
      mateErrors[mate.id] = "Pick two faces on each part: the two sides of the slot, then the two sides of what goes in it.";
      continue;
    }
    if (mate.type === "width" && (!fa || !fb)) {
      mateErrors[mate.id] = "A Width mate needs two flat faces on each part, parallel to each other (like the two sides of a slot).";
      continue;
    }
    if (!fa || !fb) {
      mateErrors[mate.id] = "A face or edge it uses can't be found any more (the part has changed too much). Edit the mate and pick it again.";
      continue;
    }
    let tangent: Usable["tangent"];
    if (mate.type === "tangent") {
      const ta = tangentSide(fa);
      const tb = tangentSide(fb);
      if (!ta || !tb || (ta.kind === "plane" && tb.kind === "plane")) {
        mateErrors[mate.id] = "A Tangent mate needs faces, at least one of them round (a cylinder or ball) — like a roller and the flat it runs on.";
        continue;
      }
      // Keep the round one second, so it's the one that rolls.
      tangent = tb.kind === "plane" ? { a: tb, b: ta, swapped: true } : { a: ta, b: tb, swapped: false };
    }
    const { values, errors } = mateValues(mate);
    const bad = Object.keys(errors)[0];
    if (bad) {
      mateErrors[mate.id] = `${MATE_TYPES[mate.type].values.find((d) => d.key === bad)?.label ?? bad}: ${errors[bad]}`;
      continue;
    }
    usable.push({ mate, a: ia.id, b: ib.id, fa, fb, values, ...(tangent ? { tangent } : {}) });
  }

  // The movements loops may adjust: every free amount of every usable mate, within its limits.
  const free: { u: Usable; key: string; min: number; max: number }[] = [];
  for (const u of usable) {
    const { limits } = mateLimits(u.mate);
    for (const def of MATE_TYPES[u.mate.type].values) {
      if (!def.free || related.driven.has(`${u.mate.id}:${def.key}`)) continue;
      // An amount set by a variable drives the loop (as a typed dimension does): it's never changed to close one.
      if (namesIn(u.mate.values[def.key] ?? "").length) continue;
      const l = limits[def.key];
      free.push({ u, key: def.key, min: l ? l.min : -Infinity, max: l ? l.max : Infinity });
    }
  }
  const start = free.map((f) => f.u.values[f.key]);

  // Pattern copies are held to their originals: each copy is the original moved on by a fixed step.
  const patternErrors: Record<string, string> = {};
  const copyLinks: Link[] = [];
  for (const p of assembly.patterns ?? []) {
    const step = patternStep(p);
    if ("error" in step) {
      patternErrors[p.id] = step.error;
      continue;
    }
    const frameId = options.flex?.patternFrames[p.id];
    const frame = frameId ? instances.get(frameId)?.placement ?? null : null;
    const inFrame = (m: MirrorPlane): MirrorPlane => (frame ? { point: applyPlacement(frame, m.point), normal: rotate(frame.rotation, m.normal) } : m);
    for (const i of assembly.instances) {
      if (i.copyOf?.pattern !== p.id || !instances.has(i.copyOf.seed)) continue;
      if (p.kind === "mirror") {
        // Across a face: the plane where the face is (or, in the first pass, the copy isn't held yet).
        const face = p.plane ? options.facePlanes?.[p.id] : undefined;
        if (p.plane && typeof face !== "object") {
          if (face && face !== "(first pass)" && face !== "(held)") patternErrors[p.id] = face;
          continue;
        }
        const plane: MirrorPlane = typeof face === "object" ? face : inFrame(axisPlane(p));
        // A mirror-image copy shows the part flipped across its own YZ plane. A copy showing the same hand as its
        // original (a symmetric part shown as itself) is turned instead, using the plane the part is symmetric across.
        const seed = instances.get(i.copyOf.seed)!;
        let own = OWN_YZ;
        if (!!i.mirrored === !!seed.mirrored) {
          const sym = options.symmetry?.(seed) ?? null;
          if (!sym && !patternErrors[p.id])
            patternErrors[p.id] = `${seed.name} isn't symmetric (any more), so showing the same part can't make a true mirror image. Untick "Same part for symmetric parts" to make a mirror-image copy.`;
          // (On a mirrored original, the part's own plane is flipped across its YZ plane too.)
          if (sym) own = seed.mirrored ? flipOwnPlane(sym) : sym;
        }
        // Mirroring is its own undoing: the copy is the original's mirror image, and the other way round.
        const flip = (q: Placement) => mirrorAcross(plane, q, own);
        copyLinks.push({ u: null, patternId: p.id, a: i.copyOf.seed, b: i.id, fwd: flip, back: flip });
        continue;
      }
      // (A pattern inside a flexible sub-assembly is in that sub-assembly's own directions.)
      const shift = frame ? compose(compose(frame, placeCopy(p, step.step, IDENTITY, i.copyOf.index)), invert(frame)) : placeCopy(p, step.step, IDENTITY, i.copyOf.index);
      const back = invert(shift);
      copyLinks.push({ u: null, patternId: p.id, a: i.copyOf.seed, b: i.id, fwd: (q) => compose(shift, q), back: (q) => compose(back, q) });
    }
  }

  // Grouped parts are held where they were grouped, relative to the group's first part.
  const groupLinks: Link[] = [];
  for (const g of assembly.groups ?? []) {
    if (!instances.has(g.members[0])) continue;
    for (const m of g.members.slice(1)) {
      const rel = g.offsets[m];
      if (!rel || !instances.has(m)) continue;
      const inv = invert(rel);
      groupLinks.push({ u: null, patternId: null, groupId: g.id, a: g.members[0], b: m, fwd: (q) => compose(q, rel), back: (q) => compose(q, inv) });
    }
  }
  /** Grouped parts other than each group's first: placed from their group rather than started from. */
  const followers = new Set((assembly.groups ?? []).flatMap((g) => g.members.slice(1)));

  // Flexible sub-assemblies' parts: fixed ones held to their copy's frame; the others start there when nothing places them first.
  const bodies = options.flex?.bodies ?? {};
  for (const [id, b] of Object.entries(bodies)) {
    if (!b.fixed || !instances.has(id) || !instances.has(b.frame)) continue;
    const rel = b.rel;
    const inv = invert(rel);
    groupLinks.push({ u: null, patternId: null, flexTop: b.top, a: b.frame, b: id, fwd: (q) => compose(q, rel), back: (q) => compose(q, inv) });
  }
  const depth = (id: string) => id.split("/").length;
  const anchored = everything.filter((i) => bodies[i.id] && !bodies[i.id].fixed).sort((x, y) => depth(x.id) - depth(y.id));
  const isAnchored = new Set(anchored.map((i) => i.id));
  /** Fixed: a fixed instance, or a fixed part of a flexible copy that's itself held fixed. */
  const held = (id: string): boolean => !!instances.get(id)?.fixed || (!!bodies[id]?.fixed && held(bodies[id].frame));

  /** Where the second part sits relative to the first. */
  const mateRelation = (u: Usable, v: Record<string, number>): Placement => {
    const t = u.tangent;
    if (!t) return compose(compose(framePlacement(u.fa), mateOffset(u.mate.type, v, u.mate.flip)), invert(framePlacement(u.fb)));
    const rel = compose(compose(framePlacement(t.a.frame), tangentOffset(t.a, t.b, v)), invert(framePlacement(t.b.frame)));
    return t.swapped ? invert(rel) : rel;
  };

  // Every link in a fixed order (mates, pattern copies, groups), and which of them touch each instance — so a
  // pass outwards only looks at a part's own links (the same order as walking the whole list, so the same answer).
  const fixedLinks: Link[] = [...copyLinks, ...groupLinks];
  const touching = new Map<string, number[]>();
  const note = (id: string, k: number) => {
    const list = touching.get(id);
    if (list) list.push(k);
    else touching.set(id, [k]);
  };
  usable.forEach((u, k) => {
    note(u.a, k);
    if (u.b !== u.a) note(u.b, k);
  });
  fixedLinks.forEach((l, k) => {
    note(l.a, usable.length + k);
    if (l.b !== l.a) note(l.b, usable.length + k);
  });

  /** A link reaching a part already placed: where it would put `other` (target) and where `other` is (already). */
  interface Closure {
    link: Link;
    target: Placement;
    already: Placement;
    fixedPair: boolean;
    /** The instance the pass came from, and the one already placed. */
    from: string;
    other: string;
    /** Where on `other` the two are compared (the mate's connector on it; else the part's own origin). */
    anchor: Vec3;
  }
  const anchorOf = (link: Link, other: string): Vec3 => (link.u ? (other === link.u.b ? link.u.fb.origin : link.u.fa.origin) : [0, 0, 0]);

  /** One pass outwards from the fixed parts with these free amounts; closures = links reaching a part already placed. */
  const spread = (x: number[]) => {
    const values = new Map(usable.map((u) => [u, { ...u.values }]));
    free.forEach((f, i) => (values.get(f.u)![f.key] = x[i]));
    const links: Link[] = [
      ...usable.map((u): Link => {
        const rel = mateRelation(u, values.get(u)!);
        const inv = invert(rel);
        return { u, patternId: null, a: u.a, b: u.b, fwd: (q) => compose(q, rel), back: (q) => compose(q, inv) };
      }),
      ...fixedLinks,
    ];
    const placements: Record<string, Placement> = {};
    const drivenBy: Record<string, string> = {};
    const closures: Closure[] = [];
    /** How each part was reached: the link and the part it came from (none for where a pass started). */
    const parent = new Map<string, { link: Link; from: string }>();
    const used = new Uint8Array(links.length);
    const starts = [
      ...everything.filter((i) => i.fixed),
      ...everything.filter((i) => !i.fixed && !followers.has(i.id) && !isAnchored.has(i.id)),
      ...everything.filter((i) => !i.fixed && followers.has(i.id) && !isAnchored.has(i.id)),
      ...anchored,
    ];
    for (const st of starts) {
      if (placements[st.id]) continue;
      // A part of a flexible sub-assembly that nothing has placed: where it sits inside its copy.
      const b = isAnchored.has(st.id) ? bodies[st.id] : undefined;
      placements[st.id] = b ? compose(placements[b.frame] ?? instances.get(b.frame)?.placement ?? IDENTITY, b.rel) : st.placement;
      const queue = [st.id];
      while (queue.length) {
        const id = queue.shift()!;
        for (const k of touching.get(id) ?? []) {
          if (used[k]) continue;
          used[k] = 1;
          const link = links[k];
          const other = link.a === id ? link.b : link.a;
          const target = link.a === id ? link.fwd(placements[id]) : link.back(placements[id]);
          const already = placements[other];
          if (already) {
            closures.push({ link, target, already, fixedPair: held(link.a) && held(link.b), from: id, other, anchor: anchorOf(link, other) });
            continue;
          }
          const o = instances.get(other)!;
          if (o.fixed) {
            // Reached a second fixed part: it stays put; the link closes the loop only if it fits.
            placements[other] = o.placement;
            closures.push({ link, target, already: o.placement, fixedPair: held(id), from: id, other, anchor: anchorOf(link, other) });
            queue.push(other);
            continue;
          }
          placements[other] = target;
          parent.set(other, { link, from: id });
          if (link.u) drivenBy[other] = link.u.mate.id;
          else if (link.groupId) drivenBy[other] = `group:${link.groupId}`;
          else if (link.flexTop) drivenBy[other] = `flexible:${link.flexTop}`;
          else if (link.b === other) drivenBy[other] = `pattern:${link.patternId}`;
          queue.push(other);
        }
      }
    }
    return { placements, drivenBy, closures, values, parent };
  };
  type Spread = ReturnType<typeof spread>;

  /**
   * How far each closing link is from fitting, 6 numbers each: the gap at its connector and the turn (weighted), both
   * seen from the part already placed — so they don't depend on where the part's origin happens to be.
   */
  const residualOf = (s: Spread): number[] => {
    const out: number[] = [];
    for (const c of s.closures) {
      const back = quatConjugate(c.already.rotation);
      const d = rotate(back, sub(applyPlacement(c.target, c.anchor), applyPlacement(c.already, c.anchor)));
      let q = quatMultiply(back, c.target.rotation);
      if (q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
      out.push(d[0], d[1], d[2], 2 * TURN_WEIGHT * q[0], 2 * TURN_WEIGHT * q[1], 2 * TURN_WEIGHT * q[2]);
    }
    return out;
  };
  const residual = (x: number[]): number[] => residualOf(spread(x));
  const size = (r: number[]) => Math.sqrt(r.reduce((t, v) => t + v * v, 0));
  const clampX = (x: number[]) => x.map((v, i) => Math.max(free[i].min, Math.min(free[i].max, v)));

  // The loops: which links go round each closing link (found once — which part is reached how doesn't depend on the amounts).
  const tree = spread(start);
  /** A part and the parts above it, back to where its pass started, with the links between. */
  const chain = (id: string) => {
    const ids = [id];
    const links: Link[] = [];
    for (let p = tree.parent.get(id); p; p = tree.parent.get(p.from)) {
      links.push(p.link);
      ids.push(p.from);
    }
    return { ids, links };
  };
  const loopLinks = tree.closures.map((c): Link[] => {
    const a = chain(c.from);
    const b = chain(c.other);
    const meet = b.ids.find((id) => a.ids.includes(id));
    const upTo = (ch: { ids: string[]; links: Link[] }) => (meet === undefined ? ch.links : ch.links.slice(0, ch.ids.indexOf(meet)));
    return [c.link, ...upTo(a), ...upTo(b)];
  });
  const loopMates = loopLinks.map((links) => [...new Set(links.flatMap((l) => (l.u ? [l.u.mate.id] : [])))]);
  const inLoops = new Set(loopMates.flat());
  /** The free amounts that can close loops (amounts of mates elsewhere can't change whether they close). */
  const loopVars = free.map((_, i) => i).filter((i) => inLoops.has(free[i].u.mate.id));
  /** These loops (by index) and every loop sharing a mate with one of them, over and over. */
  const withSharedMates = (seed: number[]): number[] => {
    const out = [...seed];
    const mates = new Set(seed.flatMap((k) => loopMates[k]));
    for (let grew = true; grew; ) {
      grew = false;
      loopMates.forEach((list, k) => {
        if (out.includes(k) || !list.some((m) => mates.has(m))) return;
        out.push(k);
        list.forEach((m) => mates.add(m));
        grew = true;
      });
    }
    return out.sort((a, b) => a - b);
  };

  /** Move only the amounts `vars` (from `from`) to bring `res` to zero, within limits unless `loose`. */
  const over = (vars: number[], from: number[], res: (x: number[]) => number[], loose = false): number[] => {
    const put = (xs: number[]) => {
      const full = [...from];
      vars.forEach((i, k) => (full[i] = xs[k]));
      return full;
    };
    const pick = (full: number[]) => vars.map((i) => full[i]);
    return put(closeLoops(pick(from), (xs) => res(put(xs)), loose ? undefined : (xs) => pick(clampX(put(xs)))));
  };

  let x = start;
  // Dragging a part by a point (a part in a loop): pull that point towards the pointer, a little at a time from where
  // it was, the loops kept closed all the way — so a linkage follows the pointer and stays on the branch it's on.
  const dt = options.dragTarget;
  if (dt && tree.placements[dt.instance] && !held(dt.instance)) {
    const onPath = new Set(chain(dt.instance).links.flatMap((l) => (l.u ? [l.u.mate.id] : [])));
    // The loops it moves: those sharing a mate with the way to it, or with a loop that does (the others stay as they are).
    const moving = new Set(onPath);
    for (const u of usable) if (u.a === dt.instance || u.b === dt.instance) moving.add(u.mate.id);
    const near = withSharedMates(loopMates.map((_, k) => k).filter((k) => loopMates[k].some((m) => moving.has(m))));
    const nearMates = new Set(near.flatMap((k) => loopMates[k]));
    const nearVars = loopVars.filter((i) => nearMates.has(free[i].u.mate.id));
    const vars = free.map((_, i) => i).filter((i) => onPath.has(free[i].u.mate.id) || nearMates.has(free[i].u.mate.id));
    if (vars.length) {
      const pointOf = (s: Spread) => applyPlacement(s.placements[dt.instance], dt.local);
      // Each try is closed up again before it's judged (moving along a loop bends off its straight-line guess).
      // (Only these loops' gaps: the others aren't moved.)
      const nearOf = (all: number[]) => near.flatMap((k) => all.slice(6 * k, 6 * k + 6));
      const nearResidual = (full: number[]) => nearOf(residual(full));
      const project = (full: number[]) => (nearVars.length && size(nearResidual(full)) > 1e-6 ? over(nearVars, full, nearResidual) : full);
      const both = (full: number[]) => {
        const s = spread(full);
        return { c: nearOf(residualOf(s)), p: pointOf(s) };
      };
      x = project(x);
      const p0 = pointOf(spread(x));
      const steps = Math.min(DRAG_STEPS, Math.max(1, Math.ceil(Math.hypot(...sub(dt.point, p0)) / DRAG_STEP)));
      const w2 = LOOP_WEIGHT * LOOP_WEIGHT;
      for (let k = 1; k <= steps; k++) {
        const goal = p0.map((v, j) => v + ((dt.point[j] - v) * k) / steps) as Vec3;
        let mu = 1e-3;
        for (let iter = 0; iter < DRAG_ITERATIONS; iter++) {
          const now = both(x);
          const off = sub(now.p, goal);
          const err = Math.hypot(...off);
          if (err < 1e-7) break;
          // Slopes of the loops' gaps and of the dragged point against each amount.
          const cols = vars.map((i) => {
            const h = 1e-5 * Math.max(1, Math.abs(x[i]));
            const xp = [...x];
            xp[i] += h;
            const b = both(xp);
            return { c: b.c.map((v, m) => (v - now.c[m]) / h), t: sub(b.p, now.p).map((v) => v / h) };
          });
          const dotC = (u: number[], v: number[]) => u.reduce((t, a, m) => t + a * v[m], 0);
          const A = cols.map((ci) => cols.map((ck) => w2 * dotC(ci.c, ck.c) + dotC(ci.t, ck.t)));
          const g = cols.map((ci) => w2 * dotC(ci.c, now.c) + dotC(ci.t, off));
          let moved = false;
          for (let tries = 0; tries < 8 && !moved; tries++) {
            const M = A.map((row, i) => row.map((v, j) => (i === j ? v + mu * (v + 1e-9) + mu * 1e-6 : v)));
            const step = solveLinear(M, g.map((v) => -v));
            if (step) {
              const trial = [...x];
              vars.forEach((i, j) => (trial[i] += step[j]));
              const next = project(clampX(trial));
              const there = both(next);
              if (size(there.c) < 1e-4 && Math.hypot(...sub(there.p, goal)) < err - 1e-9) {
                x = next;
                mu = Math.max(mu / 10, 1e-9);
                moved = true;
                continue;
              }
            }
            mu *= 10;
          }
          if (!moved) break;
        }
      }
    }
  }

  let r = residual(x);
  if (r.length && loopVars.length && size(r) > 1e-6) {
    // Only the loops that are open, and loops sharing a mate with them, are worked on (a big assembly's other loops stay put).
    const open = loopMates.map((_, k) => k).filter((k) => size(r.slice(6 * k, 6 * k + 6)) > 1e-7);
    const group = withSharedMates(open);
    const groupMates = new Set(group.flatMap((k) => loopMates[k]));
    const groupVars = loopVars.filter((i) => groupMates.has(free[i].u.mate.id));
    const groupResidual = (full: number[]) => {
      const all = residual(full);
      return group.flatMap((k) => all.slice(6 * k, 6 * k + 6));
    };
    // First move only the mates that weren't just set; then, if that can't close the loop, all of them.
    const hold = new Set(options.hold ?? []);
    const movable = groupVars.filter((i) => !hold.has(free[i].u.mate.id));
    if (movable.length && movable.length < groupVars.length) x = over(movable, x, groupResidual);
    if (groupVars.length && size(groupResidual(x)) > 1e-6) x = over(groupVars, x, groupResidual);
  }
  const result = spread(x);
  r = residualOf(result);
  // When a loop can't close, is a limit what's stopping it? Try again without limits: blame the
  // amounts that would then go past their limits, if the loop closes that way.
  const failed = r.some((v) => Math.abs(v) > 1e-3);
  let atLimit: string | null = null;
  if (failed && loopVars.some((i) => Number.isFinite(free[i].min) || Number.isFinite(free[i].max))) {
    const loose = over(loopVars, x, residual, true);
    if (size(residual(loose)) < 1e-4) {
      const beyond = free.flatMap((f, i) => (loose[i] < f.min - 1e-6 || loose[i] > f.max + 1e-6 ? [`${f.u.mate.name} (${MATE_TYPES[f.u.mate.type].values.find((d) => d.key === f.key)?.label ?? f.key})`] : []));
      if (beyond.length) atLimit = beyond.length > 1 ? `${beyond.slice(0, -1).join(", ")} and ${beyond[beyond.length - 1]}` : beyond[0];
    }
  }
  // Report the closing mates that still don't fit.
  const groupErrors: Record<string, string> = {};
  const flexErrors: Record<string, string> = {};
  result.closures.forEach((c, i) => {
    const bad = r.slice(6 * i, 6 * i + 6).some((v) => Math.abs(v) > 1e-3);
    if (bad && c.link.flexTop && !flexErrors[c.link.flexTop]) {
      flexErrors[c.link.flexTop] = c.fixedPair
        ? "Its fixed parts are held where they sit inside it, but it's fixed here in a place that doesn't match. Unfix it, or unfix its parts inside it."
        : "Its fixed parts stay where they sit inside it, but the mates here pull them somewhere else. Delete or change those mates, or unfix those parts inside it.";
    }
    if (bad && c.link.groupId && !groupErrors[c.link.groupId]) {
      groupErrors[c.link.groupId] = c.fixedPair
        ? "Two of its parts are fixed in places that don't match how they were grouped. Unfix one."
        : "Its parts are also held by mates (or fixed parts) somewhere other than where they were grouped. Delete those mates, or ungroup.";
    }
    if (bad && !c.link.u && c.link.patternId && !patternErrors[c.link.patternId]) {
      patternErrors[c.link.patternId] = c.fixedPair
        ? "A copy and its original are both fixed — unfix one, so the copy can follow the original."
        : "A copy is held by a mate somewhere other than where the pattern puts it. Delete that mate, or mate the original instead.";
    }
    if (bad && c.link.u && !mateErrors[c.link.u.mate.id]) {
      mateErrors[c.link.u.mate.id] = c.fixedPair
        ? "Both parts are fixed, so this mate can't move either of them. Unfix one."
        : atLimit
          ? `This mate can't be met: ${atLimit} ${atLimit.includes(" and ") ? "have reached their limits" : "has reached its limit"}. Widen the limit, or move the parts back.`
          : loopProblem(loopMates[i].filter((m) => m !== c.link.u!.mate.id).map((m) => usable.find((u) => u.mate.id === m)?.mate.name ?? m));
    }
  });
  // The loops of mates and whether each closed (for describe_assembly and dragging).
  const loops = loopMates.flatMap((mates, i) => (mates.length ? [{ mates, closed: !r.slice(6 * i, 6 * i + 6).some((v) => Math.abs(v) > 1e-3) }] : []));
  // Movements the loop solver changed, so they can be stored and the next solve starts there —
  // only when every loop closed (a failed attempt's amounts mean nothing).
  const adjusted: Record<string, Record<string, number>> = {};
  if (!failed) {
    free.forEach((f, i) => {
      if (Math.abs(x[i] - start[i]) > 1e-9) (adjusted[f.u.mate.id] ??= {})[f.key] = x[i];
    });
  }
  for (const i of input.instances) if (i.suppressed && !result.placements[i.id]) result.placements[i.id] = i.placement;
  // The origin isn't a part: it's only there to be mated to.
  delete result.placements[ORIGIN_ID];
  return {
    placements: result.placements,
    mateErrors,
    drivenBy: result.drivenBy,
    adjusted,
    ...(loops.length ? { loops } : {}),
    ...(Object.keys(patternErrors).length ? { patternErrors } : {}),
    ...(Object.keys(groupErrors).length ? { groupErrors } : {}),
    ...(Object.keys(flexErrors).length ? { flexErrors } : {}),
  };
}

/**
 * Close loops of mates: find movement amounts near `start` that make every
 * residual zero (damped least squares — Levenberg–Marquardt — with numerical
 * slopes), keeping each amount within its limits. Small changes are preferred,
 * so dragging one part of a linkage moves the rest as little as needed.
 */
export function closeLoops(start: number[], residual: (x: number[]) => number[], clamp: (x: number[]) => number[] = (x) => x): number[] {
  let x = [...start];
  let r = residual(x);
  const cost = (v: number[]) => v.reduce((t, a) => t + a * a, 0);
  let c = cost(r);
  let lambda = 1e-3;
  const n = x.length;
  for (let iter = 0; iter < 100 && c > 1e-12; iter++) {
    // Numerical slopes of each residual against each amount.
    const J: number[][] = [];
    for (let j = 0; j < n; j++) {
      const h = 1e-5 * Math.max(1, Math.abs(x[j]));
      const xp = [...x];
      xp[j] += h;
      const rp = residual(xp);
      J.push(rp.map((v, i) => (v - r[i]) / h));
    }
    // (JᵀJ + λ diag) δ = −Jᵀ r
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, k) => J[i].reduce((t, v, m) => t + v * J[k][m], 0)));
    const g = Array.from({ length: n }, (_, i) => J[i].reduce((t, v, m) => t + v * r[m], 0));
    let improved = false;
    for (let tries = 0; tries < 10 && !improved; tries++) {
      const M = A.map((row, i) => row.map((v, k) => (i === k ? v + lambda * (v + 1e-9) + lambda * 1e-6 : v)));
      const first = solveLinear(M, g.map((v) => -v));
      if (!first) {
        lambda *= 10;
        continue;
      }
      let step = first;
      let xn = clamp(x.map((v, i) => v + step[i]));
      // An amount stopped by its limit stays there, and the step for the others is worked out again with it there —
      // else the stopped amount spoils every step and the rest barely move.
      const ends = new Map<number, number>();
      for (let pass = 0; pass < n; pass++) {
        const stopped = xn.flatMap((v, i) => (!ends.has(i) && Math.abs(v - (x[i] + step[i])) > 1e-12 ? [i] : []));
        if (!stopped.length) break;
        for (const i of stopped) ends.set(i, xn[i]);
        const keep = x.map((_, i) => i).filter((i) => !ends.has(i));
        if (!keep.length) break;
        const fixedMove = (i: number) => [...ends].reduce((t, [h, at]) => t + M[i][h] * (at - x[h]), 0);
        const rest = solveLinear(
          keep.map((i) => keep.map((k) => M[i][k])),
          keep.map((i) => -g[i] - fixedMove(i)),
        );
        if (!rest) break;
        const next = x.map((v, i) => (ends.has(i) ? ends.get(i)! - v : 0));
        keep.forEach((i, k) => (next[i] = rest[k]));
        step = next;
        xn = clamp(x.map((v, i) => v + step[i]));
      }
      const rn = residual(xn);
      const cn = cost(rn);
      if (cn < c) {
        x = xn;
        r = rn;
        c = cn;
        lambda = Math.max(lambda / 10, 1e-9);
        improved = true;
      } else lambda *= 10;
    }
    if (!improved) break;
  }
  return x;
}

/** Solve M x = b (Gaussian elimination with partial pivoting); null if M is singular. */
function solveLinear(M: number[][], b: number[]): number[] | null {
  const n = b.length;
  const a = M.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(a[i][col]) > Math.abs(a[piv][col])) piv = i;
    if (Math.abs(a[piv][col]) < 1e-14) return null;
    [a[col], a[piv]] = [a[piv], a[col]];
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const f = a[i][col] / a[col][col];
      for (let k = col; k <= n; k++) a[i][k] -= f * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

/** Mirrored copies of symmetric parts shown as the part itself: the plane each part is symmetric across (from its shape). */
const symmetryOn = (parts: readonly PartMesh[], assemblies?: readonly Assembly[]) => (i: Instance) => {
  if (i.subAssembly) return assemblies ? subAssemblySymmetry(i.subAssembly, parts, assemblies) : null;
  const mesh = findMesh(parts, meshIdOf(i));
  return mesh ? ownSymmetry(mesh) : null;
};

/** Solve using the parts as built now (pass the document's assemblies when it may hold sub-assemblies). */
export function solveWithParts(assembly: Assembly, parts: PartMesh[], given: SolveOptions = {}): SolveResult {
  const kept = given.cutMeshes ? undefined : rememberedCutMeshes(given.assemblies, parts);
  const options: SolveOptions = kept ? { ...given, cutMeshes: kept } : given;
  // (Flexible sub-assemblies' parts are solved here too; without any, exactly as before.)
  const r = settledWithCuts(assembly, parts, options, (a) =>
    options.assemblies && hasFlexible(a)
      ? solveFlexibly(a, parts, options.assemblies, options, [a.id]).result
      : solveAssembly(a, frameLookup(a, parts, options.assemblies, options.cutMeshes), { symmetry: symmetryOn(parts, options.assemblies), ...options }),
  );
  // A connector on a part inside a sub-assembly: say plainly when the way to it is switched off or gone.
  for (const m of assembly.mates ?? []) {
    if (!r.mateErrors[m.id]) continue;
    const second = (c: MateConnector) => (c.path2 ? pathProblem(assembly, { instanceId: c.instanceId, path: c.path2 }, options.assemblies) : null);
    const problem = pathProblem(assembly, m.a, options.assemblies) ?? pathProblem(assembly, m.b, options.assemblies) ?? second(m.a) ?? second(m.b);
    if (problem) r.mateErrors[m.id] = problem.kind === "suppressed" ? `${problem.text}. Unsuppress it, or edit the mate and pick another face.` : problem.text;
  }
  return r;
}

/**
 * Solve an assembly with flexible sub-assembly copies: flattened (flexible.ts),
 * solved as one, then put back in its own terms — its instances' places, and
 * each part inside a flexible copy relative to that copy (`inner`). What can't
 * be met inside a copy is said on the copy (`flexErrors`), not on this
 * assembly's own mates. `flat` has every place in this assembly's coordinates
 * (for when it's itself used as a sub-assembly).
 */
/** A flattened assembly's cut copies by its own ids ("copy/inner" ones found in the sub-assemblies of `a` they name). */
const flatCache = new WeakMap<Assembly, Readonly<Record<string, PartMesh>>>();
function flatCuts(view: Assembly, a: Assembly, assemblies: readonly Assembly[], cuts: CutMeshes): Readonly<Record<string, PartMesh>> {
  let out = flatCache.get(view);
  if (!out) {
    const all: Record<string, PartMesh> = {};
    for (const i of view.instances) {
      const m = cutMeshAt(a, i.id, assemblies, cuts);
      if (m) all[i.id] = m;
    }
    flatCache.set(view, (out = all));
  }
  return out;
}

function solveFlexibly(a: Assembly, parts: readonly PartMesh[], assemblies: readonly Assembly[], options: SolveOptions, within: readonly string[]): { result: SolveResult; flat: Record<string, Placement> } {
  const cuts = options.cutMeshes;
  const view = expandFlexible(a, assemblies, (sub, w) => solvedInside(sub, parts, assemblies, w, cuts), within);
  // (The flattened view's "copy/inner" parts take their cuts from the sub-assembly they're in.)
  const viewCuts: CutMeshes | undefined = cuts && ((id) => (id === view.assembly.id ? flatCuts(view.assembly, a, assemblies, cuts) : cuts(id)));
  const lookup: FrameLookup = (m, side) => {
    const c = m[side];
    // A flexible copy's own origin: its planes, where the copy is.
    return isCopyOrigin(c.instanceId) ? originFrame({ ...c, instanceId: ORIGIN_ID }) : connectorFrameFor(view.assembly, parts as PartMesh[], c, assemblies, within, viewCuts);
  };
  const raw = solveAssembly(view.assembly, lookup, { symmetry: symmetryOn(parts, assemblies), ...options, flex: { bodies: view.bodies, patternFrames: view.patternFrames } });
  const own = new Set(a.instances.map((i) => i.id));
  const placements: Record<string, Placement> = {};
  const flat: Record<string, Placement> = {};
  const inner: Record<string, Placement> = {};
  for (const [id, p] of Object.entries(raw.placements)) {
    if (isCopyOrigin(id)) continue;
    flat[id] = p;
    if (own.has(id)) placements[id] = p;
    const b = view.bodies[id];
    const rel = b ? relativeToTop(raw.placements, id, b.top) : null;
    if (rel) inner[id] = rel;
  }
  const flexErrors: Record<string, string> = { ...raw.flexErrors };
  /** Errors on this assembly's own mates/patterns/groups are kept; those brought in from a copy are said on the copy. */
  const keep = (errors: Record<string, string> | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [id, text] of Object.entries(errors ?? {})) {
      const f = view.from[id];
      if (!f) out[id] = text;
      else flexErrors[f.top] ??= `Inside it, ${f.name}: ${text}`;
    }
    return out;
  };
  const mateErrors = { ...keep(raw.mateErrors), ...view.errors };
  const patternErrors = keep(raw.patternErrors);
  const groupErrors = keep(raw.groupErrors);
  const pick = (r: Record<string, string>, ok: (id: string) => boolean) => Object.fromEntries(Object.entries(r).filter(([id]) => ok(id)));
  const adjusted = Object.fromEntries(Object.entries(raw.adjusted ?? {}).filter(([id]) => !view.from[id]));
  // Loops through this assembly's own mates (named by them; mates inside a copy are its own business).
  const loops = (raw.loops ?? []).filter((l) => l.mates.some((m) => !view.from[m])).map((l) => ({ ...l, mates: l.mates.filter((m) => !view.from[m]) }));
  // A copy placed through one of its fixed parts (held to its frame): say which of this assembly's mates holds that part,
  // so the copy is dragged (and described) through that mate, as a rigid copy is.
  const drivenBy = pick(raw.drivenBy, (id) => own.has(id));
  for (const [id, by] of Object.entries(drivenBy)) {
    if (by !== `flexible:${id}`) continue;
    const through = (frame: string): string | undefined => {
      for (const [b, body] of Object.entries(view.bodies)) {
        if (body.frame !== frame || !body.fixed) continue;
        const d = raw.drivenBy[b];
        if (d && !view.from[d] && !d.includes(":")) return d;
        // (A flexible copy fixed inside it, placed through one of its own fixed parts: look there.)
        const deeper = d?.startsWith("flexible:") ? through(b) : undefined;
        if (deeper) return deeper;
      }
      return undefined;
    };
    const mate = through(id);
    if (mate) drivenBy[id] = mate;
  }
  const result: SolveResult = {
    placements,
    mateErrors,
    drivenBy,
    adjusted,
    ...(loops.length ? { loops } : {}),
    ...(Object.keys(patternErrors).length ? { patternErrors } : {}),
    ...(Object.keys(groupErrors).length ? { groupErrors } : {}),
    inner,
    ...(Object.keys(flexErrors).length ? { flexErrors } : {}),
  };
  return { result, flat };
}

/** The parent's own solve of its flexible copies (no mate being edited), by the document's state: each part inside one relative to its copy. */
const flexCache = new WeakMap<Assembly, WeakMap<readonly PartMesh[], WeakMap<readonly Assembly[], WeakMap<Scope, WeakMap<object, Record<string, Placement>>>>>>();
/** (The cache key for "no cut copies".) */
const NO_CUTS = {};

/**
 * Where the parts inside an assembly's flexible copies sit (relative to each
 * copy, by key), as the assembly's own solve puts them. Empty when it has none.
 * Worked out once for each state of the document and parts.
 */
export function flexibleInner(a: Assembly, parts: readonly PartMesh[], assemblies: readonly Assembly[], given?: CutMeshes): Record<string, Placement> {
  if (!hasFlexible(a)) return {};
  const cuts = given ?? rememberedCutMeshes(assemblies, parts);
  let byParts = flexCache.get(a);
  if (!byParts) flexCache.set(a, (byParts = new WeakMap()));
  let byAll = byParts.get(parts);
  if (!byAll) byParts.set(parts, (byAll = new WeakMap()));
  let byScope = byAll.get(assemblies);
  if (!byScope) byAll.set(assemblies, (byScope = new WeakMap()));
  const scope = getCurrentScope();
  let byCuts = byScope.get(scope);
  if (!byCuts) byScope.set(scope, (byCuts = new WeakMap()));
  const k = cuts ?? NO_CUTS;
  let out = byCuts.get(k);
  if (!out) byCuts.set(k, (out = solveFlexibly(a, parts, assemblies, cuts ? { cutMeshes: cuts } : {}, [a.id]).result.inner ?? {}));
  return out;
}

/**
 * Down a path through flexible sub-assemblies, from instance `start` (key
 * `startKey`): the first part (or rigid copy) that isn't one, its key in the
 * flattened solve, the assembly it's in and what's left of the path. Null when
 * `start` isn't flexible (or the path is broken).
 */
function downFlexible(start: Instance, startKey: string, path: readonly string[], assemblies: readonly Assembly[], within: readonly string[]) {
  let here = start;
  let k = startKey;
  let rest = [...path];
  let container: Assembly | null = null;
  let w = [...within];
  while (isFlexible(here) && rest.length) {
    const sub = assemblies.find((x) => x.id === here.subAssembly);
    if (!sub || w.includes(sub.id)) return null;
    const next = sub.instances.find((i) => i.id === rest[0]);
    if (!next || next.suppressed) return null;
    w = [...w, sub.id];
    container = sub;
    here = next;
    k = `${k}/${rest[0]}`;
    rest = rest.slice(1);
  }
  return container ? { key: k, container, body: here, rest, within: w } : null;
}

/** A connector through flexible copies: found on its part, then placed where `places` (by key) says that part is. */
function frameThroughFlexible(start: Instance, startKey: string, places: Record<string, Placement>, parts: PartMesh[], c: MateConnector, path: readonly string[], assemblies: readonly Assembly[], within: readonly string[], cuts?: CutMeshes): Frame | null | undefined {
  const down = downFlexible(start, startKey, path, assemblies, within);
  if (!down) return undefined;
  const place = places[down.key];
  if (!place) return undefined;
  const { path: _p, ...plain } = c;
  const f = connectorFrameFor(down.container, parts, { ...plain, instanceId: down.body.id, ...(down.rest.length ? { path: down.rest } : {}) }, assemblies, down.within, cuts);
  return f ? placeFrame(place, f) : null;
}

const flipFrame = (f: Frame): Frame => {
  const flipX = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
  return { ...f, origin: flipX(f.origin), z: flipX(f.z), x: flipX(f.x) };
};

/**
 * Where each mate's connectors are on the parts as built now — on the part as
 * each instance shows it (another configuration, or mirrored, or a part inside
 * a sub-assembly, where that sub-assembly's own mates put it).
 */
export function frameLookup(assembly: Assembly, parts: PartMesh[], assemblies?: readonly Assembly[], cutMeshes?: CutMeshes): FrameLookup {
  return (mate, side) => connectorFrameFor(assembly, parts, mate[side], assemblies, [], cutMeshes);
}

/**
 * One connector's frame on its instance, as the instance shows its part (null
 * if it can't be found). On a sub-assembly, the frame is in the sub-assembly's
 * own coordinates: the part's frame moved to where the part sits inside it.
 * `within` lists the assemblies already being looked into (so a loop of
 * sub-assemblies can't go round for ever).
 */
export function connectorFrameFor(assembly: Assembly, parts: PartMesh[], c: MateConnector, assemblies?: readonly Assembly[], within: readonly string[] = [], cutMeshes?: CutMeshes): Frame | null {
  // The assembly's origin: one of its planes.
  if (isOrigin(c)) return originFrame(c);
  // On the part as the instance shows it (which may be another configuration).
  const instance = assembly.instances.find((i) => i.id === c.instanceId);
  // A Width mate's two faces on two parts of one sub-assembly copy (a slot made by two plates): each face found
  // on its own part, in the sub-assembly's coordinates, and the connector halfway between them.
  if (c.pick2 && c.path2 && instance?.subAssembly) {
    if (c.pick.ref.kind !== "face" || c.pick2.ref.kind !== "face" || c.pick.ref.surface !== "PLANE" || c.pick2.ref.surface !== "PLANE") return null;
    const { pick2, path2, spot: _s, point: _p, ...first } = c;
    const f1 = connectorFrameFor(assembly, parts, first, assemblies, within, cutMeshes);
    const f2 = connectorFrameFor(assembly, parts, { instanceId: c.instanceId, path: path2, pick: pick2 }, assemblies, within, cutMeshes);
    return f1 && f2 ? widthFrame(f1, f2) : null;
  }
  if (instance?.subAssembly) {
    // In a flexible copy, its parts are where this assembly's own solve puts them.
    const flexible =
      isFlexible(instance) && assemblies && c.path?.length && !within.length
        ? frameThroughFlexible(instance, instance.id, flexibleInner(assembly, parts, assemblies, cutMeshes), parts, c, c.path, assemblies, [assembly.id], cutMeshes)
        : undefined;
    const f = flexible !== undefined ? flexible : frameInside(instance.subAssembly, parts, c, assemblies, within, cutMeshes);
    // A mirrored copy shows the whole sub-assembly flipped across its own YZ plane: so are its connectors.
    return f && instance.mirrored ? flipFrame(f) : f;
  }
  // Always on the part the instance shows now (if it was replaced, the most similar face or edge of the new one).
  const mesh = instance ? findMesh(parts, meshIdOf(instance)) : undefined;
  if (instance && !mesh) return null;
  const on = (m: PartMesh) => connectorFrameOnParts([m], { ...c, pick: { ...c.pick, partId: m.id }, ...(c.pick2 ? { pick2: { ...c.pick2, partId: m.id } } : {}) });
  // A face or edge made by the assembly's own features (a drilled hole's wall) is found on the cut copy — only when
  // the part itself hasn't got it, so mates on faces it always had stay exactly where they were.
  const cut = instance ? cutMeshAt(assembly, instance.id, assemblies, cutMeshes) : undefined;
  // (A corner: on the part, or on the cut copy where only the cut made it — never a plain corner merely near it.)
  const corner = mesh && c.vertex && cut ? cornerOnCopy(mesh, cut, c.vertex) : undefined;
  const f =
    corner !== undefined ? (corner ? { origin: [...corner] as Vec3, x: [1, 0, 0] as Vec3, z: [0, 0, 1] as Vec3 } : null) : mesh ? on(mesh) ?? (cut ? on(cut) : null) : connectorFrameOnParts(parts, c);
  // A mirrored instance shows its part flipped across its own YZ plane: so are its connectors.
  return f && instance?.mirrored ? flipFrame(f) : f;
}

/** A frame moved by a placement. */
export function placeFrame(p: Placement, f: Frame): Frame {
  return { ...f, origin: applyPlacement(p, f.origin), z: rotate(p.rotation, f.z), x: rotate(p.rotation, f.x) };
}

/** A connector on a part inside sub-assembly `subId` (its `path` leads to the part), in the sub-assembly's coordinates. */
function frameInside(subId: string, parts: PartMesh[], c: MateConnector, assemblies: readonly Assembly[] | undefined, within: readonly string[], cuts?: CutMeshes): Frame | null {
  const sub = assemblies?.find((a) => a.id === subId);
  const [first, ...rest] = c.path ?? [];
  if (!sub || !first || within.includes(subId)) return null;
  const inner = sub.instances.find((i) => i.id === first);
  if (!inner || inner.suppressed) return null;
  const deeper = within.concat(subId);
  // Through a flexible copy inside it: its parts are solved with the sub-assembly's own (keys "copy/part").
  if (isFlexible(inner) && rest.length && assemblies) {
    const f = frameThroughFlexible(inner, first, solvedInside(sub, parts, assemblies, deeper, cuts), parts, c, rest, assemblies, deeper, cuts);
    if (f !== undefined) return f;
  }
  const { path: _p, ...plain } = c;
  const f = connectorFrameFor(sub, parts, { ...plain, instanceId: first, ...(rest.length ? { path: rest } : {}) }, assemblies, deeper, cuts);
  if (!f) return null;
  return placeFrame(solvedInside(sub, parts, assemblies, deeper, cuts)[first] ?? inner.placement, f);
}

/** Solved sub-assemblies, by the document's assemblies, the parts as built and the variables' values (all unchanged objects mean the same answer). */
const insideCache = new WeakMap<readonly Assembly[], WeakMap<readonly PartMesh[], WeakMap<Scope, WeakMap<object, Map<string, Record<string, Placement>>>>>>();

/**
 * Where an assembly's own mates put each of its instances, when it's used as
 * a sub-assembly (it moves as one piece, so this never changes with where it's
 * placed). Worked out once for each state of the document and parts.
 */
export function solvedInside(sub: Assembly, parts: readonly PartMesh[], assemblies?: readonly Assembly[], within: readonly string[] = [sub.id], given?: CutMeshes): Record<string, Placement> {
  const cuts = given ?? rememberedCutMeshes(assemblies, parts);
  // (With cut copies, a mate on a face its own features made is found on them, as at the top level.)
  const options: SolveOptions = cuts ? { cutMeshes: cuts } : {};
  const solve = () =>
    assemblies && hasFlexible(sub)
      ? solveFlexibly(sub, parts, assemblies, options, within).flat
      : settledWithCuts(sub, parts as PartMesh[], { ...options, assemblies }, (a) =>
          solveAssembly(a, (m, side) => connectorFrameFor(a, parts as PartMesh[], m[side], assemblies, within, cuts), { symmetry: symmetryOn(parts, assemblies) }),
        ).placements;
  if (!assemblies) return solve();
  let byParts = insideCache.get(assemblies);
  if (!byParts) insideCache.set(assemblies, (byParts = new WeakMap()));
  let byScope = byParts.get(parts);
  if (!byScope) byParts.set(parts, (byScope = new WeakMap()));
  const scope = getCurrentScope();
  let byCuts = byScope.get(scope);
  if (!byCuts) byScope.set(scope, (byCuts = new WeakMap()));
  let byId = byCuts.get(cuts ?? NO_CUTS);
  if (!byId) byCuts.set(cuts ?? NO_CUTS, (byId = new Map()));
  let out = byId.get(sub.id);
  if (!out) byId.set(sub.id, (out = solve()));
  return out;
}

/** Next free mate name, e.g. "Hinge 2". */
export function nextMateName(assembly: Assembly, type: MateType): string {
  const prefix = MATE_TYPES[type].label;
  const used = new Set((assembly.mates ?? []).map((m) => m.name));
  let n = 1;
  while (used.has(`${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
}

/**
 * True when a click would join a face of one part inside a sub-assembly copy
 * to another part inside the same copy. The copy moves as one piece, so that
 * mate can't do anything: the click is refused (the picks so far are kept) and
 * the sub-assembly should be opened to mate its own parts.
 */
export function samePieceClick(m: { type: MateType; a?: MateConnector; b?: MateConnector }, c: MateConnector): boolean {
  if (isOrigin(c)) return false;
  // The side the click would add to: the first part while the second isn't picked (or, for Width mates, a side still waiting for its second face).
  const open = m.type === "width" ? (m.a && !m.a.pick2 ? m.a : m.a && !m.b ? m.a : m.b && !m.b.pick2 ? m.b : undefined) : m.a && !m.b ? m.a : undefined;
  if (!open || open.instanceId !== c.instanceId) return false;
  // A Width mate's second face may be on another part of the same copy (a slot made by two plates): that's allowed.
  if (m.type === "width" && !open.pick2) return false;
  const key = (x: MateConnector) => (x.path ?? []).join("/");
  return (!!open.path?.length || !!c.path?.length) && key(open) !== key(c);
}

/**
 * The mate dialog's next pick: the first click is the part that stays put,
 * the second the part to move (a click on the first part again starts over).
 * The origin always goes first — it never moves — so a part already picked
 * moves over to second place.
 */
export function pickConnector(m: { type: MateType; a?: MateConnector; b?: MateConnector }, c: MateConnector): { a?: MateConnector; b?: MateConnector } {
  // (A Width mate measures between flat faces: a corner can't be one of them.)
  if (m.type === "width") return c.vertex ? { a: m.a, b: m.b } : pickWidthFace(m, c);
  if (isOrigin(c)) return { a: c, b: [m.b, m.a].find((x) => x && !isOrigin(x)) };
  if (!m.a || (m.a && m.b) || (!m.b && m.a.instanceId === c.instanceId)) return { a: c, b: undefined };
  return { a: m.a, b: c };
}

/**
 * A new mate between two corners points their connectors the same way (`flip`), so the parts keep the way up
 * they're drawn in (both connectors are lined up with their part's own X, Y and Z); otherwise as it was.
 */
export function cornerFlip(before: { a?: MateConnector; b?: MateConnector }, after: { a?: MateConnector; b?: MateConnector }, flip: boolean): boolean {
  const done = (m: { a?: MateConnector; b?: MateConnector }) => !!m.a && !!m.b;
  if (done(before) || !done(after)) return flip;
  return after.a!.vertex && after.b!.vertex ? true : flip;
}

/**
 * Width mates take two faces on each part: the two sides of the slot (on the
 * part that stays put), then the two sides of what goes in it. A click on a
 * part other than the one being picked moves on to (or starts) the other side.
 */
export function pickWidthFace(m: { a?: MateConnector; b?: MateConnector }, c: MateConnector): { a?: MateConnector; b?: MateConnector } {
  // The second face of a side: on the same part, or (in a sub-assembly copy) on another part of the same copy.
  const samePath = (side: MateConnector) => (side.path ?? []).join("/") === (c.path ?? []).join("/");
  const add = (side: MateConnector | undefined) =>
    side && side.instanceId === c.instanceId && !side.pick2 && !(samePath(side) && sameRef(side.pick.ref, c.pick.ref))
      ? { ...side, pick2: c.pick, ...(samePath(side) ? {} : { path2: c.path ?? [] }) }
      : null;
  if (!m.a) return { a: c, b: undefined };
  if (!m.a.pick2) {
    const a = add(m.a);
    return a ? { a, b: undefined } : { a: c, b: undefined };
  }
  if (!m.b) return m.a.instanceId === c.instanceId ? { a: c, b: undefined } : { a: m.a, b: c };
  if (!m.b.pick2) {
    const b = add(m.b);
    if (b) return { a: m.a, b };
    return m.a.instanceId === c.instanceId ? { a: c, b: undefined } : { a: m.a, b: c };
  }
  // Both sides done: start again.
  return { a: c, b: undefined };
}
