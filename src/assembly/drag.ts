/**
 * Dragging parts in an assembly with the mouse, like Onshape:
 *  - a part not held by any mate slides around in the plane of the screen;
 *  - a part held by a Hinge turns around the hinge, a Slider slides along it,
 *    a Cylindrical turns (or slides, with Shift), a Planar slides on its face.
 * Each drag works out new values for one thing — the part's position, or the
 * amounts of the mate that holds it — which are saved as one undo step at the end.
 */
import type { Assembly, Mate } from "../model/types";
import { framePlacement, type Frame } from "./connectors";
import { isOrigin } from "./origin";
import { add, applyPlacement, compose, cross, IDENTITY, dot, invert, length, normalize, rotate, scale, sub, type Placement, type Vec3 } from "./math";
import { clampToLimits, mateValues, type SolveResult } from "./mates";
import { lengthUnit, startingLength } from "../model/units";

export interface Ray {
  origin: Vec3;
  dir: Vec3;
}

/** Where a ray meets a plane (null if it runs along it). */
export function rayPlane(ray: Ray, point: Vec3, normal: Vec3): Vec3 | null {
  const d = dot(ray.dir, normal);
  if (Math.abs(d) < 1e-9) return null;
  const t = dot(sub(point, ray.origin), normal) / d;
  return add(ray.origin, scale(ray.dir, t));
}

export type DragChange =
  | { kind: "instance"; id: string; placement: Placement }
  | { kind: "mate"; id: string; values: Record<string, string> }
  /** A part in a loop of mates pulled by a point (`local`, on the part) towards `point`: the solver moves the loop (SolveOptions.dragTarget). */
  | { kind: "target"; id: string; local: Vec3; point: Vec3 };

/** What the solver is asked to do for a drag by a point (null for other drags). */
export function dragTargetOf(change: DragChange | null): { instance: string; local: Vec3; point: Vec3 } | null {
  return change?.kind === "target" ? { instance: change.id, local: change.local, point: change.point } : null;
}

/** Whether a part is joined into a closed loop of mates (a four-bar's links, a slider-crank's rod…). */
export function inMateLoop(assembly: Assembly, solved: SolveResult, instanceId: string): boolean {
  return !!solved.loops?.some((l) =>
    l.mates.some((id) => {
      const m = assembly.mates?.find((x) => x.id === id);
      return !!m && (m.a.instanceId === instanceId || m.b.instanceId === instanceId);
    }),
  );
}

export interface DragPlan {
  /** What the drag changes for the pointer's current ray (null when the pointer is somewhere unusable). */
  update(ray: Ray): DragChange | null;
}

export type DragStart = { plan: DragPlan } | { refuse: string };

const round = (v: number, step: number) => {
  const r = Math.round(v / step) * step;
  return String(Math.round(r * 1e6) / 1e6);
};

/** A connector's frame in the world, as the assembly is placed now. */
function worldFrame(placement: Placement, f: Frame): { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 } {
  const w = compose(placement, framePlacement(f));
  return { origin: w.position, x: rotate(w.rotation, [1, 0, 0]), y: rotate(w.rotation, [0, 1, 0]), z: rotate(w.rotation, [0, 0, 1]) };
}

/**
 * Plan a drag of `instanceId`, grabbed at world point `grab`, seen along `view`.
 * `shift` asks a Cylindrical mate to slide rather than turn.
 */
export function planDrag(
  assembly: Assembly,
  solved: SolveResult,
  frameOf: (mate: Mate, side: "a" | "b") => Frame | null,
  instanceId: string,
  grab: Vec3,
  view: Vec3,
  shift = false,
): DragStart {
  const instance = assembly.instances.find((i) => i.id === instanceId);
  if (!instance) return { refuse: "" };
  const mateId = solved.drivenBy[instanceId];

  // A grouped part: the whole group moves as one, so drag the part through which the rest of the
  // assembly places the group — the one held by a mate (a hinge turns the whole group), or else
  // the group's first part, which then moves freely.
  if (mateId?.startsWith("group:")) {
    const group = assembly.groups?.find((g) => `group:${g.id}` === mateId);
    if (!group) return { refuse: "" };
    const entry = group.members.find((m) => m !== instanceId && !solved.drivenBy[m]?.startsWith("group:"));
    if (entry) return planDrag(assembly, solved, frameOf, entry, grab, view, shift);
    return { refuse: `${instance.name} is in ${group.name}, which can't be dragged from here. Move the part it's mated to, or ungroup it.` };
  }

  // A flexible sub-assembly placed through a part inside it that nothing here holds by a mate (an inner mate does).
  if (mateId?.startsWith("flexible:")) return { refuse: `${instance.name} is placed through a part inside it, which can't be dragged from here. Move the part it's mated to.` };

  if (!mateId) {
    if (instance.fixed) return { refuse: `${instance.name} is fixed. Unfix it (toolbar) to move it.` };
    const start = solved.placements[instanceId] ?? instance.placement;
    const normal = normalize(view);
    return {
      plan: {
        update(ray) {
          const hit = rayPlane(ray, grab, normal);
          if (!hit) return null;
          const delta = sub(hit, grab);
          const position = add(start.position, delta).map((v) => Number(round(v, 0.01))) as Vec3;
          return { kind: "instance", id: instanceId, placement: { position, rotation: start.rotation } };
        },
      },
    };
  }

  // A part in a closed loop (a four-bar's coupler, a slider-crank's rod): pull the point grabbed along with the pointer,
  // and let the solver move the whole loop to follow it (as Onshape drags linkages).
  if (!mateId.includes(":") && inMateLoop(assembly, solved, instanceId)) {
    const start = solved.placements[instanceId] ?? instance.placement;
    const local = applyPlacement(invert(start), grab);
    const normal = normalize(view);
    return {
      plan: {
        update(ray) {
          const hit = rayPlane(ray, grab, normal);
          return hit ? { kind: "target", id: instanceId, local, point: hit } : null;
        },
      },
    };
  }

  const mate = assembly.mates?.find((m) => m.id === mateId);
  if (!mate) return { refuse: "" };
  const fa = frameOf(mate, "a");
  // (The origin isn't in the solved places: it's always where it is.)
  const pa = isOrigin(mate.a) ? IDENTITY : solved.placements[mate.a.instanceId];
  if (!fa || !pa) return { refuse: "" };
  const axis = worldFrame(pa, fa);
  // Mate amounts move the second connector's part; dragging the first part goes the other way.
  const sign = mate.b.instanceId === instanceId ? 1 : -1;
  const { values: start } = mateValues(mate);
  // Movements stop at the mate's limits.
  // Lengths are saved in the design's units (angles in degrees).
  const limited = (key: string, v: number, step: number) => {
    const value = clampToLimits(mate, key, lengthUnit() === "in" && key !== "angle" ? v : Number(round(v, step)));
    return key === "angle" ? String(value) : startingLength(value);
  };
  const withValue = (key: string, value: number, step: number): DragChange => ({ kind: "mate", id: mate.id, values: { ...mate.values, [key]: limited(key, value, step) } });

  const turnPlan = (): DragStart => {
    const n = axis.z;
    const flat = (p: Vec3) => {
      const v = sub(p, axis.origin);
      return sub(v, scale(n, dot(v, n)));
    };
    const v0 = flat(grab);
    if (length(v0) < 1e-6) return { refuse: "Grab the part further from its hinge to turn it." };
    if (Math.abs(dot(normalize(view), n)) < 0.05) return { refuse: "You're looking along the hinge — turn the view a little to drag it round." };
    let last = v0;
    let total = 0;
    return {
      plan: {
        update(ray) {
          const hit = rayPlane(ray, grab, n);
          if (!hit) return null;
          const v = flat(hit);
          if (length(v) < 1e-6) return null;
          total += Math.atan2(dot(cross(last, v), n), dot(last, v));
          last = v;
          return withValue("angle", (start.angle ?? 0) + (sign * total * 180) / Math.PI, 0.5);
        },
      },
    };
  };

  const slidePlan = (): DragStart => {
    const z = axis.z;
    const across = sub(normalize(view), scale(z, dot(normalize(view), z)));
    if (length(across) < 0.05) return { refuse: "You're looking straight along the slider — turn the view a little to drag it." };
    const normal = normalize(across);
    const s0 = dot(sub(grab, axis.origin), z);
    return {
      plan: {
        update(ray) {
          const hit = rayPlane(ray, grab, normal);
          if (!hit) return null;
          const s = dot(sub(hit, axis.origin), z);
          return withValue("distance", (start.distance ?? 0) + sign * (s - s0), 0.1);
        },
      },
    };
  };

  /**
   * Slide over the first connector's face (Planar, Width, Tangent on a flat). Dragging the first
   * connector's part (the other stays put — say it's fixed, or the origin) slides it the other way
   * round: the amounts go down as it moves along the face.
   */
  const facePlan = (): DragStart => {
    if (Math.abs(dot(normalize(view), axis.z)) < 0.05) return { refuse: "You're looking along the face — turn the view a little to drag it." };
    return {
      plan: {
        update(ray) {
          const hit = rayPlane(ray, grab, axis.z);
          if (!hit) return null;
          const d = sub(hit, grab);
          return {
            kind: "mate",
            id: mate.id,
            values: { ...mate.values, dx: limited("dx", (start.dx ?? 0) + sign * dot(d, axis.x), 0.1), dy: limited("dy", (start.dy ?? 0) + sign * dot(d, axis.y), 0.1) },
          };
        },
      },
    };
  };

  switch (mate.type) {
    case "revolute":
      return turnPlan();
    case "slider":
      return slidePlan();
    case "cylindrical":
      return shift ? slidePlan() : turnPlan();
    case "tangent":
      // Rolling on a flat face slides like Planar; on a round one, use the sliders.
      if (fa.surface !== "plane" || frameOf(mate, "b")?.surface === "plane") return { refuse: `Use the sliders in ${mate.name} to move it round a curved face (double-click it in the Mates list).` };
      return facePlan();
    case "width":
    case "planar":
      return facePlan();
    case "pinSlot": {
      if (shift) return turnPlan();
      // Slide along the slot (the connector's X direction).
      const x = axis.x;
      const across = sub(normalize(view), scale(x, dot(normalize(view), x)));
      if (length(across) < 0.05) return { refuse: "You're looking straight along the slot — turn the view a little to drag it." };
      const normal = normalize(across);
      const s0 = dot(sub(grab, axis.origin), x);
      return {
        plan: {
          update(ray) {
            const hit = rayPlane(ray, grab, normal);
            if (!hit) return null;
            return withValue("dx", (start.dx ?? 0) + sign * (dot(sub(hit, axis.origin), x) - s0), 0.1);
          },
        },
      };
    }
    case "parallel": {
      if (shift) return slidePlan();
      if (Math.abs(dot(normalize(view), axis.z)) < 0.05) return { refuse: "You're looking side-on — turn the view a little to drag it (hold Shift to move it up and down)." };
      return {
        plan: {
          update(ray) {
            const hit = rayPlane(ray, grab, axis.z);
            if (!hit) return null;
            const d = sub(hit, grab);
            return {
              kind: "mate",
              id: mate.id,
              values: { ...mate.values, dx: limited("dx", (start.dx ?? 0) + sign * dot(d, axis.x), 0.1), dy: limited("dy", (start.dy ?? 0) + sign * dot(d, axis.y), 0.1) },
            };
          },
        },
      };
    }
    case "fastened":
      return { refuse: `${instance.name} is fastened by ${mate.name}, so it can't move. Edit the mate to change where it sits.` };
    case "ball":
      return { refuse: `Use the sliders in ${mate.name} to turn a ball joint (double-click it in the Mates list).` };
  }
}

/** The assembly with a drag's change applied (for showing it while dragging). */
export function withDragChange(assembly: Assembly, change: DragChange | null): Assembly {
  if (!change || change.kind === "target") return assembly;
  if (change.kind === "instance") {
    return { ...assembly, instances: assembly.instances.map((i) => (i.id === change.id ? { ...i, placement: change.placement } : i)) };
  }
  return { ...assembly, mates: assembly.mates?.map((m) => (m.id === change.id ? { ...m, values: change.values } : m)) };
}
