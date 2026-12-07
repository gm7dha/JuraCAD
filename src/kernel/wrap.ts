/**
 * Wrap (Onshape's), the OpenCascade side: flat shapes laid out in the round surface's own unrolled
 * coordinates (src/model/wrap.ts) become faces lying exactly on the cylinder — each outline piece is a 2D
 * Bézier curve in the surface's (angle, height) space, so lines stay lines on the unrolled surface and arcs,
 * circles, ellipses and spline pieces keep their exact shape (rational pieces, mapped exactly). Raised or
 * engraved shapes are those faces thickened straight out from (or in towards) the axis; Imprint splits the
 * round face along the outlines; Surface keeps the faces as a skin.
 */
import { cast, getOC, makeCompound, measureVolume, type Face, type Shape3D } from "replicad";

import { conePieces, toSurface, type BezierPiece, type WrapCone, type WrapCylinder, type WrapPlacement, type WrapRegion } from "../model/wrap";
import { solidsOf } from "./topology";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Vec3 = [number, number, number];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A round face's exact cylinder (from its surface) and whether it's the outside of a rod (true) or a hole's wall. Null if it isn't one. */
export function exactCylinder(face: Face): { cyl: WrapCylinder; convex: boolean; middle: Vec3 } | null {
  if (face.geomType !== "CYLINDRE") return null;
  const oc = getOC() as any;
  const made: { delete(): void }[] = [];
  try {
    const adaptor = new oc.BRepAdaptor_Surface(face.wrapped, true);
    made.push(adaptor);
    const cyl = adaptor.Cylinder();
    const ax = cyl.Axis();
    const loc = ax.Location();
    const dir = ax.Direction();
    made.push(cyl, ax, loc, dir);
    const origin: Vec3 = [loc.X(), loc.Y(), loc.Z()];
    const axis: Vec3 = [dir.X(), dir.Y(), dir.Z()];
    const b = face.UVBounds;
    const props = new oc.BRepGProp_Face(face.wrapped, false);
    const at = new oc.gp_Pnt();
    const nv = new oc.gp_Vec();
    made.push(props, at, nv);
    props.Normal((b.uMin + b.uMax) / 2, (b.vMin + b.vMax) / 2, at, nv);
    const p: Vec3 = [at.X(), at.Y(), at.Z()];
    const rel: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
    const along = dot3(rel, axis);
    const radial: Vec3 = [rel[0] - axis[0] * along, rel[1] - axis[1] * along, rel[2] - axis[2] * along];
    return { cyl: { origin, axis, radius: cyl.Radius() }, convex: dot3([nv.X(), nv.Y(), nv.Z()], radial) >= 0, middle: p };
  } catch {
    return null;
  } finally {
    made.reverse().forEach((m) => m.delete());
  }
}

/**
 * A cone-shaped face's exact cone (from its surface) — its tip, its axis pointing the way it widens and its half-angle —
 * and whether it's the outside of a cone (true) or the wall of a cone-shaped hole. Null if it isn't one.
 */
export function exactCone(face: Face): { cone: WrapCone; convex: boolean; middle: Vec3 } | null {
  if (face.geomType !== "CONE") return null;
  const oc = getOC() as any;
  const made: { delete(): void }[] = [];
  try {
    const adaptor = new oc.BRepAdaptor_Surface(face.wrapped, true);
    made.push(adaptor);
    // (This OpenCascade build can't hand gp_Cone over, so the cone is read from points on it: a ring at each end of
    // the face's v range gives two centres on the axis and two radii — exact, as they lie on the true surface.)
    const b0 = face.UVBounds;
    const ring = (v: number): { c: Vec3; r: number } | null => {
      const pts = [0, 0.5, 1].map((f) => {
        const q = adaptor.Value(b0.uMin + (b0.uMax - b0.uMin) * f * 0.999, v);
        const x: Vec3 = [q.X(), q.Y(), q.Z()];
        q.delete();
        return x;
      });
      return circle3(pts[0], pts[1], pts[2]);
    };
    const r0 = ring(b0.vMin);
    const r1 = ring(b0.vMax);
    if (!r0 || !r1) return null;
    const dc: Vec3 = [r1.c[0] - r0.c[0], r1.c[1] - r0.c[1], r1.c[2] - r0.c[2]];
    const len = Math.hypot(...dc);
    const dr = r1.r - r0.r;
    if (len < 1e-9 || Math.abs(dr) < 1e-9 * len) return null;
    const sign = dr > 0 ? 1 : -1;
    const axis: Vec3 = [(dc[0] / len) * sign, (dc[1] / len) * sign, (dc[2] / len) * sign];
    const tan = Math.abs(dr) / len;
    const back = r0.r / tan;
    const apex: Vec3 = [r0.c[0] - axis[0] * back, r0.c[1] - axis[1] * back, r0.c[2] - axis[2] * back];
    const semi = Math.atan(tan);
    const b = face.UVBounds;
    const props = new oc.BRepGProp_Face(face.wrapped, false);
    const at = new oc.gp_Pnt();
    const nv = new oc.gp_Vec();
    made.push(props, at, nv);
    props.Normal((b.uMin + b.uMax) / 2, (b.vMin + b.vMax) / 2, at, nv);
    const p: Vec3 = [at.X(), at.Y(), at.Z()];
    const rel: Vec3 = [p[0] - apex[0], p[1] - apex[1], p[2] - apex[2]];
    const along = dot3(rel, axis);
    const radial: Vec3 = [rel[0] - axis[0] * along, rel[1] - axis[1] * along, rel[2] - axis[2] * along];
    return { cone: { apex, axis, angle: semi }, convex: dot3([nv.X(), nv.Y(), nv.Z()], radial) >= 0, middle: p };
  } catch {
    return null;
  } finally {
    made.reverse().forEach((m) => m.delete());
  }
}

/** The circle through three points in space (centre and radius); null if they're in a line. */
function circle3(a: Vec3, b: Vec3, c: Vec3): { c: Vec3; r: number } | null {
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const w: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const ww = dot3(w, w);
  if (ww < 1e-18) return null;
  const uu = dot3(u, u);
  const vv = dot3(v, v);
  // a + (|u|²(v × w) + |v|²(w × u)) / 2|w|²
  const vxw: Vec3 = [v[1] * w[2] - v[2] * w[1], v[2] * w[0] - v[0] * w[2], v[0] * w[1] - v[1] * w[0]];
  const wxu: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  const centre: Vec3 = [0, 1, 2].map((i) => a[i] + (uu * vxw[i] + vv * wxu[i]) / (2 * ww)) as Vec3;
  return { c: centre, r: Math.hypot(a[0] - centre[0], a[1] - centre[1], a[2] - centre[2]) };
}

/** The round surface in OpenCascade, with u = angle round from `radial` (growing the way s does) and v = height. */
function surfaceOf(oc: any, pl: WrapPlacement, keep: <T>(x: T) => T, w = 0): any {
  if (pl.cone) {
    // A cone: placed at the anchor's level (v = slant distance past the anchor), widening along `axis`. Moved w out
    // square to the cone, it's the same cone shifted: the anchor's ring w·cos α wider, w·sin α nearer the tip.
    const { angle } = pl.cone;
    const at: Vec3 = [0, 1, 2].map((i) => pl.base[i] - pl.axis[i] * w * Math.sin(angle)) as Vec3;
    const ax3 = keep(new oc.gp_Ax3(keep(new oc.gp_Pnt(...at)), keep(new oc.gp_Dir(...pl.axis)), keep(new oc.gp_Dir(...pl.radial))));
    if (!pl.convex) ax3.YReverse();
    return keep(new oc.Geom_ConicalSurface(ax3, angle, pl.radius + w * Math.cos(angle)));
  }
  const ax3 = keep(new oc.gp_Ax3(keep(new oc.gp_Pnt(...pl.base)), keep(new oc.gp_Dir(...pl.axis)), keep(new oc.gp_Dir(...pl.radial))));
  // Inside a hole s grows the other way round: a left-handed frame, so the surface faces the axis (out of the material).
  if (!pl.convex) ax3.YReverse();
  return keep(new oc.Geom_CylindricalSurface(ax3, pl.radius + w));
}

/** One closed outline of pieces, as a wire on the surface. */
function wireOf(oc: any, surface: any, loop: BezierPiece[], radius: number, keep: <T>(x: T) => T, cone?: WrapPlacement["cone"]): any {
  const mk = keep(new oc.BRepBuilderAPI_MakeWire());
  for (const raw of loop) {
    if (cone) {
      // On a cone a straight line of the unrolled shapes isn't straight in (u, v): a cubic B-spline fitted to it.
      const c = conePieces(raw, cone.angle, cone.slant);
      const poles = keep(new oc.NCollection_Array1_gp_Pnt2d(1, c.poles.length));
      c.poles.forEach((q, i) => poles.SetValue(i + 1, keep(new oc.gp_Pnt2d(q[0], q[1]))));
      const knots = keep(new oc.NCollection_Array1_double(1, c.knots.length));
      c.knots.forEach((x, i) => knots.SetValue(i + 1, x));
      const mults = keep(new oc.NCollection_Array1_int(1, c.mults.length));
      c.mults.forEach((x, i) => mults.SetValue(i + 1, x));
      const curve = keep(new oc.Geom2d_BSplineCurve(poles, knots, mults, 3, false));
      const edge = keep(new oc.BRepBuilderAPI_MakeEdge(curve, surface));
      if (!edge.IsDone()) throw new Error("Couldn't lay one of the outlines on the cone.");
      mk.Add(keep(edge.Edge()));
      continue;
    }
    const p = toSurface(raw, radius);
    const poles = keep(new oc.NCollection_Array1_gp_Pnt2d(1, p.poles.length));
    p.poles.forEach((q, i) => poles.SetValue(i + 1, keep(new oc.gp_Pnt2d(q[0], q[1]))));
    let curve: any;
    if (p.weights) {
      const w = keep(new oc.NCollection_Array1_double(1, p.weights.length));
      p.weights.forEach((x, i) => w.SetValue(i + 1, x));
      curve = keep(new oc.Geom2d_BezierCurve(poles, w));
    } else curve = keep(new oc.Geom2d_BezierCurve(poles));
    const edge = keep(new oc.BRepBuilderAPI_MakeEdge(curve, surface));
    if (!edge.IsDone()) throw new Error("Couldn't lay one of the outlines on the round face.");
    mk.Add(keep(edge.Edge()));
  }
  if (!mk.IsDone()) throw new Error("Couldn't join an outline up on the round face (does it close?).");
  const wire = keep(mk.Wire());
  oc.BRepLib.BuildCurves3d(wire, 1e-7, oc.GeomAbs_Shape.GeomAbs_C1, 14, 0);
  return wire;
}

/** Each region as a face lying on the round surface (`w` mm further out than it: a copy on a bigger or smaller cylinder). Caller frees them. */
export function wrappedFaces(pl: WrapPlacement, regions: WrapRegion[], w = 0): Face[] {
  const oc = getOC() as any;
  const made: any[] = [];
  const keep = <T>(x: T): T => {
    made.push(x);
    return x;
  };
  const faces: Face[] = [];
  try {
    const surface = surfaceOf(oc, pl, keep, w);
    for (const r of regions) {
      const outer = wireOf(oc, surface, r.outer, pl.radius, keep, pl.cone);
      const mk = keep(new oc.BRepBuilderAPI_MakeFace(surface, outer, true));
      for (const h of r.holes) mk.Add(wireOf(oc, surface, h, pl.radius, keep, pl.cone));
      if (!mk.IsDone()) throw new Error("Couldn't make one of the wrapped shapes into a face.");
      const fix = keep(new oc.ShapeFix_Face(keep(mk.Face())));
      fix.Perform();
      faces.push(cast(fix.Face()) as Face);
    }
    return faces;
  } catch (e) {
    faces.forEach((f) => f.delete());
    throw e;
  } finally {
    made.reverse().forEach((m) => {
      try {
        m.delete();
      } catch {
        // already freed
      }
    });
  }
}

/** A face thickened by `d` along its own outward side (minus: the other way), as one solid. */
function thickened(face: Face, d: number): Shape3D {
  const oc = getOC() as any;
  const mk = new oc.BRepOffsetAPI_MakeThickSolid();
  try {
    mk.MakeThickSolidBySimple(face.wrapped, d);
    if (!mk.IsDone()) throw new Error("Couldn't give the wrapped shape its thickness. Try a smaller height or depth.");
    const made = cast(mk.Shape()) as Shape3D;
    const solids = solidsOf(made);
    made.delete();
    if (solids.length !== 1) {
      solids.forEach((x) => x.delete());
      throw new Error("Couldn't give the wrapped shape its thickness. Try a smaller height or depth.");
    }
    let solid = solids[0];
    if (measureVolume(solid) < 0) {
      const turned = oc.TopoDS.Solid(solid.wrapped);
      oc.BRepLib.OrientClosedSolid(turned);
      solid.delete();
      solid = cast(turned) as Shape3D;
    }
    return solid;
  } finally {
    mk.delete();
  }
}

/**
 * The shapes wrapped and made `depth` thick: out of the material (raised, `out`) or into it (engraved). The
 * faces built by `wrappedFaces` face out of the material, so that's the offset's plus side.
 */
export function wrappedSolid(pl: WrapPlacement, regions: WrapRegion[], depth: number, out: boolean): Shape3D {
  const faces = wrappedFaces(pl, regions);
  const solids: Shape3D[] = [];
  try {
    // (OpenCascade thickens a cone set on a left-handed frame — the inside of a cone-shaped hole — along the cone's
    // usual outward side, whichever way the face looks: so there it's the other sign.)
    const d = (out ? depth : -depth) * (pl.cone && !pl.convex ? -1 : 1);
    for (const f of faces) solids.push(thickened(f, d));
  } catch (e) {
    solids.forEach((s) => s.delete());
    throw e;
  } finally {
    faces.forEach((f) => f.delete());
  }
  return solids.length === 1 ? solids[0] : (makeCompound(solids) as unknown as Shape3D);
}

/** The wrapped faces together (a skin), for Surface and Imprint. */
export function wrappedSkin(pl: WrapPlacement, regions: WrapRegion[]): Shape3D {
  const faces = wrappedFaces(pl, regions);
  if (faces.length === 1) return faces[0] as unknown as Shape3D;
  return makeCompound(faces) as unknown as Shape3D;
}
