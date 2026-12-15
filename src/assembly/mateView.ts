/**
 * Mates as Onshape shows them in the 3D view, and quicker mating (pure, so it can be tested):
 *  - `mateIconPlaces`: where each mate's icon goes — at its first connector, as the parts sit now — and the parts it joins;
 *  - `spreadIcons`: icons that would sit on top of each other on screen spread out in a row;
 *  - `draftAfterPick` / `previewDraft`: the mate dialog's next pick, and the mate as it would be if the face under the
 *    pointer were clicked (the store's own pick uses the same function, so the preview is exactly what Accept gives);
 *  - `snapTurn`: Snap mode's Fasten between a dragged part's face and the face it's dropped on, turned the way that
 *    keeps the part's own turn as near as can be.
 */
import { type Frame, framePlacement } from "./connectors";
import { compose, dot, invert, rotate, type Placement, type Vec3 } from "./math";
import { connectorFrameFor, cornerFlip, mateOffset, pickConnector, samePieceClick, type CutMeshes } from "./mates";
import { isOrigin } from "./origin";
import { leafKey } from "./subassembly";
import { mateInactive } from "./suppress";
import type { PartMesh } from "../kernel/protocol";
import type { Assembly, Mate, MateConnector, MateType } from "../model/types";

/** A mate's icon in the 3D view. */
export interface MateIconPlace {
  id: string;
  name: string;
  type: MateType;
  /** Where it's drawn (world mm): the mate's first connector, as its part sits now (its second when the first can't be found). */
  at: Vec3;
  /** The 3D view's keys of the parts it joins (leaf keys; the origin left out). */
  keys: string[];
  /** Suppressed, or on a suppressed part: drawn faint. */
  inactive: boolean;
}

/** The 3D view's key of the part a connector is on (null for the origin). */
export function connectorKey(c: MateConnector): string | null {
  if (isOrigin(c)) return null;
  return c.path?.length ? leafKey(c.instanceId, c.path) : c.instanceId;
}

/** The parts a mate joins, as the 3D view's keys. */
export function mateKeys(m: Pick<Mate, "a" | "b">): string[] {
  return [connectorKey(m.a), connectorKey(m.b)].filter((k): k is string => !!k);
}

/** Where a connector is in the world, with its part where `placements` (the solve) put it; null when it can't be found. */
export function connectorWorld(assembly: Assembly, parts: PartMesh[], c: MateConnector, placements: Readonly<Record<string, Placement>>, assemblies?: readonly Assembly[], cuts?: CutMeshes): Frame | null {
  const instance = assembly.instances.find((i) => i.id === c.instanceId);
  if (!instance && !isOrigin(c)) return null;
  const f = connectorFrameFor(assembly, parts, c, assemblies, [], cuts);
  if (!f) return null;
  const where = instance ? placements[instance.id] ?? instance.placement : null;
  if (!where) return f;
  const world = compose(where, framePlacement(f));
  return { ...f, origin: world.position, x: rotate(world.rotation, [1, 0, 0]), z: rotate(world.rotation, [0, 0, 1]) };
}

/** Every mate's icon: at its first connector (on the origin, the second's), as the parts sit after the solve. */
export function mateIconPlaces(assembly: Assembly, parts: PartMesh[], placements: Readonly<Record<string, Placement>>, assemblies?: readonly Assembly[], cuts?: CutMeshes): MateIconPlace[] {
  const out: MateIconPlace[] = [];
  for (const m of assembly.mates ?? []) {
    const ends = isOrigin(m.a) ? [m.b, m.a] : [m.a, m.b];
    let f: Frame | null = null;
    for (const c of ends) {
      f = connectorWorld(assembly, parts, c, placements, assemblies, cuts);
      if (f) break;
    }
    if (!f) continue;
    out.push({ id: m.id, name: m.name, type: m.type, at: f.origin, keys: mateKeys(m), inactive: !!mateInactive(assembly, m, assemblies ?? []) });
  }
  return out;
}

/**
 * Icons whose places on screen (px) come within `size` of each other are put side by side in a row, centred on
 * their middle (in the order given), so each can be seen and clicked. Returns each icon's shift (px).
 */
export function spreadIcons(points: readonly { x: number; y: number }[], size: number): { dx: number; dy: number }[] {
  const shift = points.map(() => ({ dx: 0, dy: 0 }));
  const group = points.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < size) group[root(j)] = root(i);
  const members = new Map<number, number[]>();
  points.forEach((_, i) => {
    const r = root(i);
    members.set(r, [...(members.get(r) ?? []), i]);
  });
  for (const list of members.values()) {
    if (list.length < 2) continue;
    const mx = list.reduce((t, i) => t + points[i].x, 0) / list.length;
    const my = list.reduce((t, i) => t + points[i].y, 0) / list.length;
    list.forEach((i, k) => {
      shift[i] = { dx: mx + (k - (list.length - 1) / 2) * size - points[i].x, dy: my - points[i].y };
    });
  }
  return shift;
}

/** The mate being made, as the mate dialog keeps it. */
export type MateInProgress = Omit<Mate, "a" | "b"> & { a?: MateConnector; b?: MateConnector };

/** The mate dialog's next pick (a new mate between two corners points them the same way, as `cornerFlip` says). */
export function draftAfterPick<T extends MateInProgress>(m: T, c: MateConnector, creating: boolean): T {
  const ends = pickConnector(m, c);
  return { ...m, ...ends, flip: creating ? cornerFlip(m, ends, m.flip) : m.flip };
}

/** Two connectors on the same thing (part and face or edge, and where on it). */
export function sameConnector(a: MateConnector | null | undefined, b: MateConnector | null | undefined): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Onshape's live preview: the mate as it would be if `hover` (the face or edge under the pointer) were clicked next —
 * only while the first connector is picked and the second isn't (not Width mates, which take two faces a side). Null
 * when hovering wouldn't finish the mate (the same part again, the same sub-assembly copy, nothing).
 */
export function previewDraft<T extends MateInProgress>(m: T | null, hover: MateConnector | null, creating = true): T | null {
  if (!m || !hover || !m.a || m.b || m.type === "width") return null;
  if (samePieceClick(m, hover)) return null;
  const next = draftAfterPick(m, hover, creating);
  return next.a && next.b ? next : null;
}

/** The same rotation, as near as quaternions tell (1 = the same, 0 = a half turn apart). */
const turnLikeness = (a: Placement, b: Placement) => Math.abs(dot([a.rotation[0], a.rotation[1], a.rotation[2]], [b.rotation[0], b.rotation[1], b.rotation[2]]) + a.rotation[3] * b.rotation[3]);

/**
 * Snap mode: where a Fasten (face to face) between `fa` on the part that stays (placed `pa`) and `fb` on the dragged
 * part puts the dragged part, for each quarter turn about the faces' shared normal; the turn (0, 90, 180 or 270°)
 * that keeps the dragged part's own turn (`pb`) most nearly as it was.
 */
export function snapTurn(fa: Frame, pa: Placement, fb: Frame, pb: Placement): { angle: number; placement: Placement } {
  let best: { angle: number; placement: Placement; like: number } | null = null;
  for (const angle of [0, 90, 180, 270]) {
    const placement = fastenedPlacement(fa, pa, fb, angle);
    const like = turnLikeness(placement, pb);
    if (!best || like > best.like + 1e-9) best = { angle, placement, like };
  }
  return { angle: best!.angle, placement: best!.placement };
}

/** Where a plain Fasten (face to face, turned `angle`°) puts the part `fb` is on, given `fa` on a part placed `pa`. */
export function fastenedPlacement(fa: Frame, pa: Placement, fb: Frame, angle = 0): Placement {
  return compose(compose(compose(pa, framePlacement(fa)), mateOffset("fastened", { angle }, false)), invert(framePlacement(fb)));
}

/** A connector as the live preview keeps it: where on the face the pointer is only matters when it's placed "where clicked". */
export function forPreview(c: MateConnector): MateConnector {
  if (c.spot === "clicked" || !c.point) return c;
  const { point: _point, ...rest } = c;
  return rest;
}

/**
 * Snap mode's mate: a Fasten between `target` (the face the part was let go on — the part that stays) and `grab` (the
 * face it was dragged by), each placed where it was touched, face to face, turned the quarter turn that keeps the
 * dragged part's turn nearest to how it was. Null when either face can't be found.
 */
export function snapMate(
  assembly: Assembly,
  parts: PartMesh[],
  target: MateConnector,
  grab: MateConnector,
  placements: Readonly<Record<string, Placement>>,
  ids: { id: string; name: string },
  assemblies?: readonly Assembly[],
  cuts?: CutMeshes,
): Mate | null {
  const a: MateConnector = target.point ? { ...target, spot: "clicked" } : target;
  const b: MateConnector = grab.point ? { ...grab, spot: "clicked" } : grab;
  const fa = connectorFrameFor(assembly, parts, a, assemblies, [], cuts);
  const fb = connectorFrameFor(assembly, parts, b, assemblies, [], cuts);
  const ia = assembly.instances.find((i) => i.id === a.instanceId);
  const ib = assembly.instances.find((i) => i.id === b.instanceId);
  if (!fa || !fb || !ia || !ib || ia.id === ib.id) return null;
  const { angle } = snapTurn(fa, placements[ia.id] ?? ia.placement, fb, placements[ib.id] ?? ib.placement);
  return { id: ids.id, name: ids.name, type: "fastened", a, b, flip: false, values: { gap: "0", angle: String(angle), dx: "0", dy: "0" } };
}

/** Whether a copy is joined by any mate already (Snap mode only fastens loose parts). */
export function isMated(assembly: Assembly, instanceId: string): boolean {
  return (assembly.mates ?? []).some((m) => !m.suppressed && (m.a.instanceId === instanceId || m.b.instanceId === instanceId));
}
