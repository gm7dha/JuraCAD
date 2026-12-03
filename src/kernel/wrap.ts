/**
 * Wrap (Onshape's), the OpenCascade side: flat shapes laid out in the round surface's own unrolled
 * coordinates (src/model/wrap.ts) become faces lying exactly on the cylinder — each outline piece is a 2D
 * Bézier curve in the surface's (angle, height) space, so lines stay lines on the unrolled surface and arcs,
 * circles, ellipses and spline pieces keep their exact shape (rational pieces, mapped exactly). Raised or
 * engraved shapes are those faces thickened straight out from (or in towards) the axis; Imprint splits the
 * round face along the outlines; Surface keeps the faces as a skin.
 */
import { cast, getOC, makeCompound, measureVolume, type Face, type Shape3D } from "replicad";

import { toSurface, type BezierPiece, type WrapCylinder, type WrapPlacement, type WrapRegion } from "../model/wrap";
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

/** The round surface in OpenCascade, with u = angle round from `radial` (growing the way s does) and v = height. */
function surfaceOf(oc: any, pl: WrapPlacement, keep: <T>(x: T) => T, w = 0): any {
  const ax3 = keep(new oc.gp_Ax3(keep(new oc.gp_Pnt(...pl.base)), keep(new oc.gp_Dir(...pl.axis)), keep(new oc.gp_Dir(...pl.radial))));
  // Inside a hole s grows the other way round: a left-handed frame, so the surface faces the axis (out of the material).
  if (!pl.convex) ax3.YReverse();
  return keep(new oc.Geom_CylindricalSurface(ax3, pl.radius + w));
}

/** One closed outline of pieces, as a wire on the surface. */
function wireOf(oc: any, surface: any, loop: BezierPiece[], radius: number, keep: <T>(x: T) => T): any {
  const mk = keep(new oc.BRepBuilderAPI_MakeWire());
  for (const raw of loop) {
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
      const outer = wireOf(oc, surface, r.outer, pl.radius, keep);
      const mk = keep(new oc.BRepBuilderAPI_MakeFace(surface, outer, true));
      for (const h of r.holes) mk.Add(wireOf(oc, surface, h, pl.radius, keep));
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
    for (const f of faces) solids.push(thickened(f, out ? depth : -depth));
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
