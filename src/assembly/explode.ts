/**
 * Exploded views: the parts of an assembly pulled apart so you can see how
 * they go together. Each part moves straight out from the middle of the
 * assembly — or, when some parts are fixed, from the middle of the fixed
 * parts, which stay where they are. Steps then move chosen parts a set
 * distance along X, Y or Z (like Onshape's exploded view steps: the screws
 * straight up out of their holes, then the lid). Only the picture changes:
 * mates, exports and clash checks still use the parts' real places.
 */
import { placedBox, type Box3 } from "./assembly";
import { cross, dot, length, normalize, quatConjugate, quatMultiply, rotate, scale, sub, type Placement, type Vec3 } from "./math";
import { evaluate } from "../model/expr";
import type { Assembly, ExplodeStep, MateConnector } from "../model/types";
import type { Frame } from "./connectors";
import { pathProblem } from "./paths";

export interface ExplodeItem {
  id: string;
  placement: Placement;
  /** The part's own box (before it's placed), or null if unknown. */
  box: Box3 | null;
  fixed?: boolean;
}

const centre = (b: Box3): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

function union(boxes: Box3[]): Box3 | null {
  if (!boxes.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], b.min[k]);
      max[k] = Math.max(max[k], b.max[k]);
    }
  return { min, max };
}

/**
 * Two parts joined by a mate (or a group), for the exploded view: `axis` is the
 * mate's direction in the assembly (a pin's axis, a flat face's normal); `out`
 * says which way a part moves away from the other when its side of the mate is
 * a flat face (the face's outward normal turned round). No axis = locked
 * together (a group): moves with the other.
 */
export interface ExplodeLink {
  a: string;
  b: string;
  axis?: Vec3;
  out?: Record<string, Vec3>;
}

/**
 * How far each part moves for an exploded view spread by `amount` (0 = not at
 * all). With no links every part moves straight out from the middle (the first
 * way, unchanged). With links (from the mates), as Onshape's auto explode:
 * parts joined by mates are a tree grown from the fixed parts (else the
 * biggest part); each part slides away from the one it's mated to along the
 * mate's axis — a nut and washer off the end of their bolt, in order, each
 * clear of the ones before it and spaced by its size; a lid fastened face to
 * face lifts off along the face's normal — and carries the parts mated to it
 * along. Parts with no mates, and whole separate groups, still move out from
 * the middle. Pattern copies with no mates of their own move as their original.
 */
export function explodeOffsets(items: ExplodeItem[], amount: number, links: readonly ExplodeLink[] = [], copyOf: Record<string, string> = {}): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  if (!(amount > 0)) return out;
  const placed = items.map((i) => ({ item: i, box: i.box ? placedBox(i.box, i.placement) : null }));
  const known = placed.filter((p) => p.box) as { item: ExplodeItem; box: Box3 }[];
  const fixed = known.filter((p) => p.item.fixed);
  const all = union((fixed.length && fixed.length < known.length ? fixed : known).map((p) => p.box));
  if (!all) return out;
  const middle = centre(all);
  const keepFixed = fixed.length > 0 && fixed.length < known.length;
  const radial = (box: Box3): Vec3 => {
    const c = centre(box);
    return [(c[0] - middle[0]) * amount, (c[1] - middle[1]) * amount, (c[2] - middle[2]) * amount];
  };
  const byId = new Map(known.map((k) => [k.item.id, k]));
  const usable = links.filter((l) => l.a !== l.b && byId.has(l.a) && byId.has(l.b));
  if (!usable.length) {
    for (const { item, box } of known) {
      if (keepFixed && item.fixed) continue;
      const d = radial(box);
      if (Math.hypot(...d) > 1e-9) out[item.id] = d;
    }
    return out;
  }
  const near = new Map<string, ExplodeLink[]>();
  for (const l of usable)
    for (const id of [l.a, l.b]) {
      const list = near.get(id) ?? [];
      list.push(l);
      near.set(id, list);
    }
  const whole = union(known.map((k) => k.box))!;
  const minGap = Math.max(1, EXPLODE_MIN_GAP * length(sub(whole.max, whole.min)));
  const isFixed = (id: string) => keepFixed && !!byId.get(id)!.item.fixed;
  const offsets = new Map<string, Vec3>();
  const done = new Set<string>();
  for (const start of known) {
    const sid = start.item.id;
    if (done.has(sid)) continue;
    // The parts joined to this one, at any distance.
    const members: string[] = [sid];
    const seen = new Set([sid]);
    for (let i = 0; i < members.length; i++)
      for (const l of near.get(members[i]) ?? []) {
        const o = l.a === members[i] ? l.b : l.a;
        if (!seen.has(o)) {
          seen.add(o);
          members.push(o);
        }
      }
    for (const m of members) done.add(m);
    if (members.length === 1) {
      if (!isFixed(sid)) offsets.set(sid, radial(start.box));
      continue;
    }
    // Grown from the fixed parts, else from the biggest part.
    let roots = members.filter(isFixed);
    let base: Vec3 = [0, 0, 0];
    if (!roots.length) {
      const vol = (b: Box3) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
      let best = members[0];
      for (const m of members) if (vol(byId.get(m)!.box) > vol(byId.get(best)!.box) + 1e-9) best = m;
      roots = [best];
      base = radial(union(members.map((m) => byId.get(m)!.box))!);
    }
    for (const r of roots) offsets.set(r, base);
    // The tree of mates, nearest the roots first.
    const parentOf = new Map<string, string>();
    const linkOf = new Map<string, ExplodeLink>();
    const order = [...roots];
    const visited = new Set(roots);
    for (let i = 0; i < order.length; i++) {
      const p = order[i];
      for (const l of near.get(p) ?? []) {
        const child = l.a === p ? l.b : l.a;
        if (visited.has(child)) continue;
        visited.add(child);
        order.push(child);
        parentOf.set(child, p);
        // A mate with an axis wins over a group, when there are both.
        linkOf.set(child, (near.get(p) ?? []).find((k) => k.axis && (k.a === child || k.b === child)) ?? l);
      }
    }
    const index = new Map(order.map((id, i) => [id, i]));
    // Each part slides off along its mate's axis, away from the part it's stacked on: a nut on a bolt that itself
    // slides out of a plate along the same axis is stacked on the plate (the bolt goes one way, nut and washer the other).
    const stacks: { on: string; dir: Vec3 | null; ids: string[] }[] = [];
    for (const id of order.slice(roots.length)) {
      const link = linkOf.get(id)!;
      let on = parentOf.get(id)!;
      if (link.axis)
        while (parentOf.has(on)) {
          const up = linkOf.get(on)!;
          if (!up.axis || Math.abs(dot(normalize(up.axis), normalize(link.axis))) < 0.999) break;
          on = parentOf.get(on)!;
        }
      const dir = link.axis ? awayAlong(link, id, parentOf.get(id)!, on, byId.get(id)!.box, byId.get(on)!.box) : null;
      const stack = stacks.find((s) => s.on === on && (dir && s.dir ? dot(s.dir, dir) > 0.999 : !dir && !s.dir));
      if (stack) stack.ids.push(id);
      else stacks.push({ on, dir, ids: [id] });
    }
    for (const { on, dir, ids } of [...stacks].sort((p, q) => index.get(p.on)! - index.get(q.on)!)) {
      const base = offsets.get(on)!;
      if (!dir) {
        for (const id of ids) offsets.set(id, base);
        continue;
      }
      // Nearest first: each clear of what it's stacked on and of the ones before it that it would hit.
      const [e1, e2] = across(dir);
      const sorted = ids.map((id) => ({ id, box: byId.get(id)!.box })).sort((p, q) => along(p.box, dir)[0] - along(q.box, dir)[0]);
      const placedHere: { box: Box3; t: number }[] = [{ box: byId.get(on)!.box, t: 0 }];
      for (const { id, box } of sorted) {
        const [lo, hi] = along(box, dir);
        let cursor = -Infinity;
        for (const o of placedHere)
          if (overlaps(along(o.box, e1), along(box, e1)) && overlaps(along(o.box, e2), along(box, e2))) cursor = Math.max(cursor, along(o.box, dir)[1] + o.t);
        const gap = Math.max(minGap, EXPLODE_GAP_SHARE * (hi - lo));
        const t = Math.max(cursor, lo) + gap - lo;
        placedHere.push({ box, t });
        offsets.set(id, [base[0] + dir[0] * t * amount, base[1] + dir[1] * t * amount, base[2] + dir[2] * t * amount]);
      }
    }
  }
  // Pattern copies with no mates of their own move as their original does, turned as the copy is turned.
  for (const { item } of known) {
    const seed = copyOf[item.id];
    if (!seed || near.has(item.id) || !offsets.has(seed)) continue;
    const s = byId.get(seed)!.item.placement;
    const turn = quatMultiply(item.placement.rotation, quatConjugate(s.rotation));
    offsets.set(item.id, rotate(turn, offsets.get(seed)!));
  }
  for (const { item } of known) {
    if (isFixed(item.id)) continue;
    const d = offsets.get(item.id);
    if (d && Math.hypot(...d) > 1e-9) out[item.id] = d;
  }
  return out;
}

/** The least gap between parts slid apart, as a share of the whole assembly's size. */
export const EXPLODE_MIN_GAP = 0.03;
/** The gap left in front of each part slid off, as a share of its own length that way. */
export const EXPLODE_GAP_SHARE = 0.5;

/** Which way along a link's axis `child` (mated to `parent`) moves away from `on`, the part it's stacked on. */
function awayAlong(l: ExplodeLink, child: string, parent: string, on: string, childBox: Box3, onBox: Box3): Vec3 {
  const own = l.out?.[child];
  if (own) return normalize(own);
  const theirs = on === parent ? l.out?.[parent] : undefined;
  if (theirs) return scale(normalize(theirs), -1);
  const axis = normalize(l.axis!);
  // Away from the middle of what it's stacked on (a nut under a plate goes down).
  const s = dot(sub(centre(childBox), centre(onBox)), axis);
  return s < -1e-6 ? scale(axis, -1) : axis;
}

/** Two directions at right angles to `d` and each other. */
function across(d: Vec3): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = normalize(cross(d, ref));
  return [e1, cross(d, e1)];
}

/** A box's extent along a direction. */
function along(b: Box3, v: Vec3): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [b.min[0], b.max[0]])
    for (const y of [b.min[1], b.max[1]])
      for (const z of [b.min[2], b.max[2]]) {
        const p = x * v[0] + y * v[1] + z * v[2];
        lo = Math.min(lo, p);
        hi = Math.max(hi, p);
      }
  return [lo, hi];
}

const overlaps = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1e-6;

/**
 * The links an assembly's mates and groups make between its parts, for the
 * exploded view. `frameOf` finds a mate connector's frame on its instance (in
 * the instance's own coordinates); `placements` = where each instance is shown.
 * Mates to the origin, suppressed mates and mates whose faces can't be found
 * are left out.
 */
export function explodeLinks(assembly: Assembly, placements: Record<string, Placement>, frameOf: (c: MateConnector) => Frame | null): ExplodeLink[] {
  const links: ExplodeLink[] = [];
  const isFlat = (c: MateConnector) => !c.pick2 && !c.vertex && !c.connector && c.pick.ref.kind === "face" && c.pick.ref.surface === "PLANE";
  for (const m of assembly.mates ?? []) {
    if (m.suppressed) continue;
    const pa = placements[m.a.instanceId];
    const pb = placements[m.b.instanceId];
    if (!pa || !pb || m.a.instanceId === m.b.instanceId) continue;
    const fa = frameOf(m.a);
    const fb = frameOf(m.b);
    const za = fa ? rotate(pa.rotation, fa.z) : null;
    const zb = fb ? rotate(pb.rotation, fb.z) : null;
    const axis = za ?? zb;
    if (!axis || length(axis) < 1e-9) continue;
    const outs: Record<string, Vec3> = {};
    // A flat face's part comes away against the face's normal (the normal points at the part it's mated to).
    if (za && isFlat(m.a)) outs[m.a.instanceId] = scale(normalize(za), -1);
    if (zb && isFlat(m.b)) outs[m.b.instanceId] = scale(normalize(zb), -1);
    links.push({ a: m.a.instanceId, b: m.b.instanceId, axis: normalize(axis), ...(Object.keys(outs).length ? { out: outs } : {}) });
  }
  for (const g of assembly.groups ?? []) for (const m of g.members.slice(1)) links.push({ a: g.members[0], b: m });
  return links;
}

/** Placements moved by the offsets. */
export function explodedPlacements(placements: Record<string, Placement>, offsets: Record<string, Vec3>): Record<string, Placement> {
  const out: Record<string, Placement> = {};
  for (const [id, p] of Object.entries(placements)) {
    const d = offsets[id];
    out[id] = d ? { position: [p.position[0] + d[0], p.position[1] + d[1], p.position[2] + d[2]], rotation: p.rotation } : p;
  }
  return out;
}

const AXES: Record<ExplodeStep["axis"], Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** How far a step moves its parts (mm), or what's wrong with what's typed. */
export function stepDistance(step: ExplodeStep): { value: number } | { error: string } {
  const r = evaluate(step.distance.trim() || "0");
  return r.ok ? { value: r.value } : { error: r.error };
}

/** The steps' moves added up for each part (steps that can't be read are skipped). */
export function stepOffsets(steps: readonly ExplodeStep[]): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  for (const step of steps) {
    const d = stepDistance(step);
    if ("error" in d) continue;
    const dir = AXES[step.axis];
    const k = (step.flip ? -1 : 1) * d.value;
    for (const id of step.instances) {
      const o = out[id] ?? [0, 0, 0];
      out[id] = [o[0] + dir[0] * k, o[1] + dir[1] * k, o[2] + dir[2] * k];
    }
  }
  return out;
}

/** The key of a part inside a sub-assembly that a step moves ("top/inner/part", as the 3D view names it). */
export const explodePartKey = (p: { instanceId: string; path: readonly string[] }): string => [p.instanceId, ...p.path].join("/");

/**
 * The steps' moves of parts inside sub-assemblies, added up for each (by its
 * "top/inner/part" key). They come on top of wherever the sub-assembly itself
 * is shown (a sub-assembly moved by a step carries its parts along first).
 */
export function stepPartOffsets(steps: readonly ExplodeStep[]): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  for (const step of steps) {
    if (!step.parts?.length) continue;
    const d = stepDistance(step);
    if ("error" in d) continue;
    const dir = AXES[step.axis];
    const k = (step.flip ? -1 : 1) * d.value;
    for (const p of step.parts) {
      const key = explodePartKey(p);
      const o = out[key] ?? [0, 0, 0];
      out[key] = [o[0] + dir[0] * k, o[1] + dir[1] * k, o[2] + dir[2] * k];
    }
  }
  return out;
}

/** Two sets of offsets added together. */
export function addOffsets(a: Record<string, Vec3>, b: Record<string, Vec3>): Record<string, Vec3> {
  const out: Record<string, Vec3> = { ...a };
  for (const [id, d] of Object.entries(b)) {
    const o = out[id] ?? [0, 0, 0];
    out[id] = [o[0] + d[0], o[1] + d[1], o[2] + d[2]];
  }
  return out;
}

/** Add a step, or replace the one with the same id. */
export function putExplodeStep(a: Assembly, step: ExplodeStep): Assembly {
  const steps = a.explodeSteps ?? [];
  return { ...a, explodeSteps: steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step] };
}

export function removeExplodeStep(a: Assembly, id: string): Assembly {
  const { explodeSteps: _old, ...rest } = a;
  const left = (a.explodeSteps ?? []).filter((s) => s.id !== id);
  return left.length ? { ...rest, explodeSteps: left } : rest;
}

/** After parts are removed: steps lose them, and steps left with no parts go. */
export function tidyExplodeSteps(a: Assembly): Assembly {
  if (!a.explodeSteps) return a;
  const present = new Set(a.instances.map((i) => i.id));
  const { explodeSteps: _old, ...rest } = a;
  const steps = a.explodeSteps
    .map((s): ExplodeStep => {
      const { parts: _old, ...plain } = s;
      const parts = s.parts?.filter((p) => present.has(p.instanceId)) ?? [];
      return { ...plain, instances: s.instances.filter((id) => present.has(id)), ...(parts.length ? { parts } : {}) };
    })
    .filter((s) => s.instances.length || s.parts?.length);
  return steps.length ? { ...rest, explodeSteps: steps } : rest;
}

/**
 * After any change anywhere in the document: steps lose parts inside
 * sub-assemblies that their path no longer leads to (the part, or a
 * sub-assembly on the way, removed — at any depth); steps left with nothing go.
 * A part that's only suppressed is kept. The same object when nothing changed.
 */
export function tidyStepPaths(a: Assembly, assemblies: readonly Assembly[]): Assembly {
  if (!a.explodeSteps?.some((s) => s.parts?.length)) return a;
  const goneOf = (p: { instanceId: string; path: string[] }) => !a.instances.some((i) => i.id === p.instanceId) || pathProblem(a, p, assemblies)?.kind === "gone";
  if (!a.explodeSteps.some((s) => s.parts?.some(goneOf))) return a;
  const { explodeSteps: _old, ...rest } = a;
  const steps = a.explodeSteps
    .map((s): ExplodeStep => {
      const { parts: _p, ...plain } = s;
      const parts = (s.parts ?? []).filter((p) => !goneOf(p));
      return parts.length ? { ...plain, parts } : plain;
    })
    .filter((s) => s.instances.length || s.parts?.length);
  return steps.length ? { ...rest, explodeSteps: steps } : rest;
}

/** A step read from a file (null if it's unusable). */
export function parseExplodeStep(raw: unknown): ExplodeStep | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !Array.isArray(r.instances)) return null;
  const instances = [...new Set(r.instances.filter((x): x is string => typeof x === "string"))];
  // Parts inside sub-assemblies: a sub-assembly and the path down to the part (each listed once).
  const seen = new Set<string>();
  const parts = (Array.isArray(r.parts) ? r.parts : []).flatMap((raw): { instanceId: string; path: string[] }[] => {
    const p = (raw ?? {}) as Record<string, unknown>;
    if (typeof p.instanceId !== "string" || !p.instanceId || !Array.isArray(p.path) || !p.path.length || !p.path.every((x) => typeof x === "string" && x)) return [];
    const part = { instanceId: p.instanceId, path: p.path as string[] };
    const key = explodePartKey(part);
    if (seen.has(key)) return [];
    seen.add(key);
    return [part];
  });
  if (!instances.length && !parts.length) return null;
  return {
    id: r.id,
    instances,
    ...(parts.length ? { parts } : {}),
    axis: r.axis === "x" || r.axis === "y" ? r.axis : "z",
    ...(r.flip === true ? { flip: true } : {}),
    distance: typeof r.distance === "string" ? r.distance : typeof r.distance === "number" && Number.isFinite(r.distance) ? String(r.distance) : "20",
  };
}
