import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

import type { PreviewShape, SketchTransient } from "../sketch/controller";
import { dimensionLayout } from "../sketch/layout";
import { ellipsePoints, pointPos, radiusOf, splineHandleEnds, splinePath, splinePoints } from "../sketch/ops";
import { planeFrame, toWorld, type PlaneFrame, type SketchPlane } from "../sketch/planes";
import type { SketchAnalysis } from "../sketch/solver";
import { isDimension, type SketchCurve, type SketchData, type SketchImage } from "../sketch/types";
import { refSketch, type RefEdge } from "../sketch/links";
import { imagesOf, textBox, textContours, textsOf } from "../sketch/sketchText";

/** A text's letter outlines as line pieces. */
function textSegments(s: SketchData, t: Parameters<typeof textContours>[1]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (const c of textContours(s, t)) c.forEach((p, i) => out.push([p, c[(i + 1) % c.length]]));
  return out;
}

export const SKETCH_COLOURS = {
  free: new THREE.Color("#1f6fd1"),
  defined: new THREE.Color("#161b21"),
  selected: new THREE.Color("#ff7a00"),
  hover: new THREE.Color("#ffad4d"),
  conflict: new THREE.Color("#d1373a"),
  inactive: new THREE.Color("#5b6672"),
  preview: new THREE.Color("#1f6fd1"),
  dimension: new THREE.Color("#4b5866"),
  /** Spline handles: the dots and lines you drag to reshape a curve. */
  handle: new THREE.Color("#2bb673"),
  /** Edges of the part face the sketch is on (faint, like Onshape's). */
  reference: new THREE.Color("#9aa6b2"),
  /** The middle of a line or centre of a circle under the pointer. */
  hint: new THREE.Color("#ff7a00"),
};

/** Sketch colours for a dark or light background (fully defined lines are black on light, near-white on dark). */
export function setSketchTheme(dark: boolean): void {
  SKETCH_COLOURS.defined.set(dark ? "#eef2f6" : "#161b21");
  SKETCH_COLOURS.inactive.set(dark ? "#8d99a6" : "#5b6672");
  SKETCH_COLOURS.dimension.set(dark ? "#b4bec9" : "#4b5866");
  SKETCH_COLOURS.free.set(dark ? "#5aa0ff" : "#1f6fd1");
  SKETCH_COLOURS.preview.set(dark ? "#5aa0ff" : "#1f6fd1");
  SKETCH_COLOURS.reference.set(dark ? "#6c7884" : "#a9b3bd");
}

export interface ActiveSketch {
  plane: SketchPlane;
  data: SketchData;
  analysis: SketchAnalysis;
  /** Constraints that aren't satisfied: drawn red. */
  failing: Set<string>;
  selection: Set<string>;
  /** Edges of the part face it's on, shown faintly to snap to and use. */
  refs?: RefEdge[];
  /** Construction geometry hidden with Shift+P, and its own points (sketch/sketchView.ts hiddenConstruction). */
  hidden?: ReadonlySet<string>;
  /** Dimension lines hidden (Show dimensions off). */
  hideDimensions?: boolean;
}

type Pt = [number, number];

/** Sample a curve into 2D line segments. */
function curveSegments(s: SketchData, c: SketchCurve): [Pt, Pt][] {
  if (c.type === "line") return [[pointPos(s, c.p1), pointPos(s, c.p2)]];
  if (c.type === "spline" || c.type === "ellipse") {
    const pts = c.type === "spline" ? splinePath(s, c) : ellipsePoints(s, c);
    return pts.slice(1).map((q, i) => [pts[i], q] as [Pt, Pt]);
  }
  const [cx, cy] = pointPos(s, c.center);
  const r = radiusOf(s, c);
  let a0 = 0;
  let a1 = 2 * Math.PI;
  if (c.type === "arc") {
    const [sx, sy] = pointPos(s, c.start);
    const [ex, ey] = pointPos(s, c.end);
    a0 = Math.atan2(sy - cy, sx - cx);
    a1 = Math.atan2(ey - cy, ex - cx);
    while (a1 <= a0) a1 += 2 * Math.PI;
  }
  return arcSegments([cx, cy], r, a0, a1);
}

function arcSegments(c: Pt, r: number, a0: number, a1: number): [Pt, Pt][] {
  const steps = Math.max(12, Math.ceil(((a1 - a0) / (2 * Math.PI)) * 96));
  const out: [Pt, Pt][] = [];
  let prev: Pt = [c[0] + r * Math.cos(a0), c[1] + r * Math.sin(a0)];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const p: Pt = [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
    out.push([prev, p]);
    prev = p;
  }
  return out;
}

function previewSegments(p: PreviewShape): [Pt, Pt][] {
  if (p.kind === "line" || p.kind === "guide") return [[p.a, p.b]];
  if (p.kind === "circle") return arcSegments(p.c, p.r, 0, 2 * Math.PI);
  let a1 = p.a1;
  while (a1 <= p.a0) a1 += 2 * Math.PI;
  return arcSegments(p.c, p.r, p.a0, a1);
}

/** A batch of fat line segments with one colour per segment. */
class FatLines {
  readonly object: LineSegments2;
  readonly material: LineMaterial;
  constructor(width: number, opts: { dashed?: boolean; depthTest?: boolean; renderOrder?: number } = {}) {
    this.material = new LineMaterial({
      linewidth: width,
      vertexColors: true,
      dashed: !!opts.dashed,
      dashSize: 3,
      gapSize: 2,
      depthTest: opts.depthTest ?? true,
      transparent: true,
    });
    this.object = new LineSegments2(new LineSegmentsGeometry(), this.material);
    this.object.renderOrder = opts.renderOrder ?? 0;
    this.object.frustumCulled = false;
    this.object.visible = false;
  }
  set(frame: PlaneFrame | null, segments: [Pt, Pt][], colours: THREE.Color[], offset = 0) {
    if (!frame || segments.length === 0) {
      this.object.visible = false;
      return;
    }
    const pos: number[] = [];
    const col: number[] = [];
    segments.forEach(([a, b], i) => {
      pos.push(...toWorld(frame, a[0], a[1], offset), ...toWorld(frame, b[0], b[1], offset));
      const c = colours[i];
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    });
    this.object.geometry.dispose();
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    g.setColors(col);
    this.object.geometry = g;
    if (this.material.dashed) this.object.computeLineDistances();
    this.object.visible = true;
  }
  dispose() {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Draws sketches in the viewport: finished sketches as thin grey lines, and
 * the sketch being edited with Onshape-style colours, its points, dimension
 * lines, and the live preview of the tool in use.
 */
export class SketchLayer {
  readonly group = new THREE.Group();
  private readonly others = new FatLines(1.5);
  private readonly othersConstruction = new FatLines(1.2, { dashed: true });
  private readonly solid = new FatLines(2.4, { depthTest: false, renderOrder: 20 });
  private readonly construction = new FatLines(1.8, { dashed: true, depthTest: false, renderOrder: 20 });
  private readonly dims = new FatLines(1.2, { depthTest: false, renderOrder: 19 });
  private readonly preview = new FatLines(1.8, { dashed: true, depthTest: false, renderOrder: 21 });
  private readonly refLines = new FatLines(1.6, { depthTest: false, renderOrder: 18 });
  private readonly points: THREE.Points;
  private readonly snapMarker: THREE.Points;
  private readonly hintMarkers: THREE.Points;
  /** Other sketches' and parts' points near the pointer that it can snap to (faint). */
  private readonly nearbyMarkers: THREE.Points;
  /** Pictures laid on the sketch being edited, to trace over. */
  private readonly pictures = new Pictures();
  /** Called when something arrives later (a picture's image loaded): the view should be drawn again. */
  get onChange(): (() => void) | null {
    return this.pictures.onLoad;
  }
  set onChange(fn: (() => void) | null) {
    this.pictures.onLoad = fn;
  }
  private active: ActiveSketch | null = null;
  private transient: SketchTransient | null = null;
  private activeFrame: PlaneFrame | null = null;

  constructor() {
    this.points = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, depthTest: false, transparent: true }),
    );
    this.points.renderOrder = 22;
    this.points.frustumCulled = false;
    this.snapMarker = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ size: 12, sizeAttenuation: false, color: "#ff7a00", depthTest: false, transparent: true, opacity: 0.7 }),
    );
    this.snapMarker.renderOrder = 23;
    this.snapMarker.frustumCulled = false;
    this.hintMarkers = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, color: SKETCH_COLOURS.hint, depthTest: false, transparent: true, opacity: 0.85 }),
    );
    this.hintMarkers.renderOrder = 23;
    this.hintMarkers.frustumCulled = false;
    this.nearbyMarkers = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, color: SKETCH_COLOURS.reference, depthTest: false, transparent: true, opacity: 0.8 }),
    );
    this.nearbyMarkers.renderOrder = 18;
    this.nearbyMarkers.frustumCulled = false;
    this.group.add(
      this.nearbyMarkers,
      this.pictures.group,
      this.refLines.object,
      this.hintMarkers,
      this.others.object,
      this.othersConstruction.object,
      this.dims.object,
      this.solid.object,
      this.construction.object,
      this.preview.object,
      this.points,
      this.snapMarker,
    );
  }

  get frame(): PlaneFrame | null {
    return this.activeFrame;
  }

  setResolution(width: number, height: number) {
    for (const l of [this.others, this.othersConstruction, this.solid, this.construction, this.dims, this.preview, this.refLines]) {
      l.material.resolution.set(width, height);
    }
  }

  /** Finished sketches (not being edited), drawn faintly. Each has its own plane. */
  setOthers(list: { plane: SketchPlane; data: SketchData }[]) {
    const solidW: [number[], number[]][] = [];
    const consW: [number[], number[]][] = [];
    for (const { plane, data } of list) {
      const frame = planeFrame(plane);
      for (const c of data.curves) {
        let segs: [Pt, Pt][];
        try {
          segs = curveSegments(data, c);
        } catch {
          continue; // refers to something that no longer exists
        }
        for (const [p, q] of segs) {
          (c.construction ? consW : solidW).push([toWorld(frame, p[0], p[1]), toWorld(frame, q[0], q[1])]);
        }
      }
      for (const t of textsOf(data)) {
        for (const [p, q] of textSegments(data, t)) (t.construction ? consW : solidW).push([toWorld(frame, p[0], p[1]), toWorld(frame, q[0], q[1])]);
      }
    }
    this.setWorldLines(this.others, solidW, SKETCH_COLOURS.inactive);
    this.setWorldLines(this.othersConstruction, consW, SKETCH_COLOURS.inactive);
  }

  private setWorldLines(target: FatLines, segs: [number[], number[]][], colour: THREE.Color) {
    if (!segs.length) {
      target.object.visible = false;
      return;
    }
    const g = new LineSegmentsGeometry();
    g.setPositions(segs.flatMap(([a, b]) => [...a, ...b]));
    g.setColors(segs.flatMap(() => [colour.r, colour.g, colour.b, colour.r, colour.g, colour.b]));
    target.object.geometry.dispose();
    target.object.geometry = g;
    if (target.material.dashed) target.object.computeLineDistances();
    target.object.visible = true;
  }

  setActive(active: ActiveSketch | null) {
    this.active = active;
    this.activeFrame = active ? planeFrame(active.plane) : null;
    this.redrawActive();
  }

  /** What the relation badge or dimension under the pointer ties, lit up as if hovered (only the open sketch is redrawn). */
  private lit: ReadonlySet<string> = new Set();

  setLit(ids: readonly string[]) {
    if (ids.length === this.lit.size && ids.every((id) => this.lit.has(id))) return;
    this.lit = new Set(ids);
    this.redrawActive();
  }

  setTransient(t: SketchTransient | null) {
    this.transient = t;
    this.redrawActive();
  }

  private colourFor(id: string, defined: boolean): THREE.Color {
    const t = this.transient;
    const a = this.active!;
    if (a.selection.has(id) || t?.pending.includes(id)) return SKETCH_COLOURS.selected;
    if (t?.hover?.id === id || this.lit.has(id)) return SKETCH_COLOURS.hover;
    return defined ? SKETCH_COLOURS.defined : SKETCH_COLOURS.free;
  }

  private redrawActive() {
    const a = this.active;
    const frame = this.activeFrame;
    if (!a || !frame) {
      for (const l of [this.solid, this.construction, this.dims, this.preview, this.refLines]) l.set(null, [], []);
      this.pictures.show(null, []);
      this.points.visible = false;
      this.snapMarker.visible = false;
      this.hintMarkers.visible = false;
      this.nearbyMarkers.visible = false;
      return;
    }
    // Part edges of the face it's on: faint, brighter when hovered.
    const refSegs: [Pt, Pt][] = [];
    const refCols: THREE.Color[] = [];
    if (a.refs?.length) {
      const virt = refSketch(a.refs);
      const hovered = this.transient?.hover?.id;
      for (const c of virt.curves) {
        const edgeId = c.id.replace(/:s\d+$/, "");
        for (const seg of curveSegments(virt, c)) {
          refSegs.push(seg);
          refCols.push(hovered === edgeId ? SKETCH_COLOURS.hover : SKETCH_COLOURS.reference);
        }
      }
    }
    this.refLines.set(frame, refSegs, refCols);
    const data = a.data;
    // Curves involved in unsatisfied constraints are drawn red.
    const conflicted = new Set<string>();
    for (const c of data.constraints) if (a.failing.has(c.id)) c.refs.forEach((r) => conflicted.add(r));

    const solidSegs: [Pt, Pt][] = [];
    const solidCols: THREE.Color[] = [];
    const consSegs: [Pt, Pt][] = [];
    const consCols: THREE.Color[] = [];
    for (const c of data.curves) {
      let segs: [Pt, Pt][];
      try {
        segs = curveSegments(data, c);
      } catch {
        continue;
      }
      // Shift+P: construction geometry hidden (unless it's picked, so a selection never vanishes).
      if (a.hidden?.has(c.id)) continue;
      const colour = conflicted.has(c.id) ? SKETCH_COLOURS.conflict : this.colourFor(c.id, a.analysis.definedCurves.has(c.id));
      for (const seg of segs) {
        (c.construction ? consSegs : solidSegs).push(seg);
        (c.construction ? consCols : solidCols).push(colour);
      }
      // A conic's guide lines out to its corner point (dashed).
      if (c.type === "spline" && c.conic !== undefined && c.points.length === 3) {
        const [a, m, b] = splinePoints(data, c);
        consSegs.push([a, m], [m, b]);
        consCols.push(colour, colour);
      }
    }
    // Text: its letters, and (when selected or under the pointer) a faint box round it.
    for (const t of textsOf(data)) {
      const colour = this.colourFor(t.id, a.analysis.definedPoints.has(t.anchor));
      for (const seg of textSegments(data, t)) {
        (t.construction ? consSegs : solidSegs).push(seg);
        (t.construction ? consCols : solidCols).push(colour);
      }
      if (a.selection.has(t.id) || this.transient?.hover?.id === t.id) {
        const box = textBox(data, t);
        box.forEach((p, i) => {
          consSegs.push([p, box[(i + 1) % 4]]);
          consCols.push(colour);
        });
      }
    }
    // Pictures: a box round one that's selected or under the pointer.
    for (const m of imagesOf(data)) {
      if (!a.selection.has(m.id) && this.transient?.hover?.id !== m.id) continue;
      const colour = this.colourFor(m.id, false);
      const box: Pt[] = [
        [m.x, m.y],
        [m.x + m.width, m.y],
        [m.x + m.width, m.y + m.height],
        [m.x, m.y + m.height],
      ];
      box.forEach((p, i) => {
        consSegs.push([p, box[(i + 1) % 4]]);
        consCols.push(colour);
      });
    }
    this.pictures.show(frame, imagesOf(data));
    // Spline handles (on selected splines): a line through each point, with a dot at each end to drag.
    const handles = splineHandleEnds(data, a.selection);
    for (const h of handles) {
      consSegs.push([pointPos(data, h.pointId), h.at]);
      consCols.push(SKETCH_COLOURS.handle);
    }
    this.solid.set(frame, solidSegs, solidCols);
    this.construction.set(frame, consSegs, consCols);

    // Dimension lines.
    const dimSegs: [Pt, Pt][] = [];
    const dimCols: THREE.Color[] = [];
    for (const c of data.constraints) {
      if (!isDimension(c) || (a.hideDimensions && !a.selection.has(c.id))) continue;
      const layout = dimensionLayout(data, c);
      if (!layout) continue;
      const colour = a.failing.has(c.id) ? SKETCH_COLOURS.conflict : a.selection.has(c.id) ? SKETCH_COLOURS.selected : SKETCH_COLOURS.dimension;
      for (const seg of layout.lines) {
        dimSegs.push(seg);
        dimCols.push(colour);
      }
    }
    this.dims.set(frame, dimSegs, dimCols);

    // Points.
    const pos: number[] = [];
    const col: number[] = [];
    for (const p of data.points) {
      if (a.hidden?.has(p.id)) continue;
      pos.push(...toWorld(frame, p.x, p.y));
      const c = conflicted.has(p.id) ? SKETCH_COLOURS.conflict : this.colourFor(p.id, a.analysis.definedPoints.has(p.id));
      col.push(c.r, c.g, c.b);
    }
    for (const h of handles) {
      pos.push(...toWorld(frame, h.at[0], h.at[1]));
      col.push(SKETCH_COLOURS.handle.r, SKETCH_COLOURS.handle.g, SKETCH_COLOURS.handle.b);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    pg.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    this.points.geometry.dispose();
    this.points.geometry = pg;
    this.points.visible = pos.length > 0;

    // Tool preview and snap marker.
    const t = this.transient;
    const shapes = t?.preview ?? [];
    const prev = shapes.flatMap(previewSegments);
    const colours = shapes.flatMap((sh) => previewSegments(sh).map(() => (sh.kind === "guide" ? SKETCH_COLOURS.inactive : "handle" in sh && sh.handle ? SKETCH_COLOURS.handle : SKETCH_COLOURS.preview)));
    this.preview.set(frame, prev, colours);
    if (t?.snap) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(toWorld(frame, t.snap[0], t.snap[1]), 3));
      this.snapMarker.geometry.dispose();
      this.snapMarker.geometry = g;
      this.snapMarker.visible = true;
    } else this.snapMarker.visible = false;
    // Markers for the middle of the line / centre of the circle under the pointer.
    const hints = t?.hints ?? [];
    if (hints.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(hints.flatMap((h) => toWorld(frame, h[0], h[1])), 3));
      this.hintMarkers.geometry.dispose();
      this.hintMarkers.geometry = g;
      this.hintMarkers.visible = true;
    } else this.hintMarkers.visible = false;
    // Points elsewhere (other sketches, parts) near the pointer that it can snap to.
    const nearby = t?.nearby ?? [];
    if (nearby.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(nearby.flatMap((h) => toWorld(frame, h[0], h[1])), 3));
      this.nearbyMarkers.geometry.dispose();
      this.nearbyMarkers.geometry = g;
      (this.nearbyMarkers.material as THREE.PointsMaterial).color.copy(SKETCH_COLOURS.reference);
      this.nearbyMarkers.visible = true;
    } else this.nearbyMarkers.visible = false;
  }

  /** Called every frame: keep dash lengths a constant size on screen. */
  frameUpdate(mmPerPx: number) {
    for (const l of [this.construction, this.preview, this.othersConstruction]) {
      l.material.dashSize = 6 * mmPerPx;
      l.material.gapSize = 4 * mmPerPx;
    }
  }

  dispose() {
    this.pictures.dispose();
    for (const l of [this.others, this.othersConstruction, this.solid, this.construction, this.dims, this.preview, this.refLines]) l.dispose();
    this.hintMarkers.geometry.dispose();
    (this.hintMarkers.material as THREE.Material).dispose();
    this.nearbyMarkers.geometry.dispose();
    (this.nearbyMarkers.material as THREE.Material).dispose();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.snapMarker.geometry.dispose();
    (this.snapMarker.material as THREE.Material).dispose();
  }
}

/** Pictures on the sketch plane: one see-through square each, behind the sketch's lines. */
class Pictures {
  readonly group = new THREE.Group();
  private readonly textures = new Map<string, THREE.Texture>();
  private shown = "";
  onLoad: (() => void) | null = null;

  show(frame: PlaneFrame | null, images: SketchImage[]) {
    const key = frame ? JSON.stringify([frame, images.map((m) => [m.id, m.x, m.y, m.width, m.height, m.opacity, m.src.length])]) : "";
    if (key === this.shown) return;
    this.shown = key;
    for (const child of [...this.group.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.group.remove(mesh);
    }
    if (!frame) return;
    const used = new Set<string>();
    for (const m of images) {
      used.add(m.src);
      let tex = this.textures.get(m.src);
      if (!tex) {
        tex = new THREE.TextureLoader().load(m.src, () => this.onLoad?.());
        tex.colorSpace = THREE.SRGBColorSpace;
        this.textures.set(m.src, tex);
      }
      const corners: Pt[] = [
        [m.x, m.y],
        [m.x + m.width, m.y],
        [m.x + m.width, m.y + m.height],
        [m.x, m.y + m.height],
      ];
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap((p) => toWorld(frame, p[0], p[1])), 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: m.opacity, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
      const mesh = new THREE.Mesh(g, mat);
      // Over the part (so it can be seen on a face) but under the sketch's lines.
      mesh.renderOrder = 15;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    for (const [src, tex] of this.textures)
      if (!used.has(src)) {
        tex.dispose();
        this.textures.delete(src);
      }
  }

  dispose() {
    this.show(null, []);
    for (const tex of this.textures.values()) tex.dispose();
    this.textures.clear();
  }
}
