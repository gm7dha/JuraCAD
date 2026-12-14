/**
 * A loch's depth as a stepped 3D print (pure; the owner's wish, with JuraCUT's Loch depths: the Murray & Pullar
 * Bathymetrical Survey's depth bands, 1897–1909, National Library of Scotland, CC-BY). JuraCUT traces the bands from a
 * chart and sends them (juraLink.ts `DepthBandsInfo`): each band is the water at least so deep, as rings (outsides
 * anticlockwise, islands clockwise), each inside the one before.
 *
 * The model is a block (the loch's box + `margin`) with the loch sunk into it, one terrace per band. Terrace k (the water
 * from band k's depth to band k+1's) lies at band k+1's depth — the deepest terrace at `deepest` — "equal": every step
 * the same `step` high; "depth": steps in proportion to the depths, the deepest point `relief` mm down.
 *
 * It is built as stacked slabs, each a part of its own so the slicer gives each its own filament: the base (the whole
 * block up to the deepest terrace), then one slab per terrace up to the land (the block less the water at least that
 * deep — so each slab is the block with ONE band's rings cut out, rings that never cross), and the land on top. A slab's
 * top shows only as its own terrace, so each depth comes out in its own colour, exactly as a filament change at that
 * height would make it.
 */
import { zipDeflated } from "../geometry/zipDeflate";
import type { DepthBandsInfo } from "../link/juraLink";
import { THREE_MF_PARTS } from "./puzzle3mf";
import { triangulate, type P2 } from "./triangulate";

export interface LochModelSpec {
  /** Land round the loch's box, mm. */
  margin: number;
  /** The block under the deepest terrace, mm. */
  floor: number;
  /** "equal": every terrace `step` mm below the one before; "depth": in proportion, the deepest point `relief` mm down. */
  steps: "equal" | "depth";
  step: number;
  relief: number;
  /** The loch's deepest point, in the bands' units (for "depth"; missing = a step beyond the deepest band). */
  deepest?: number;
}

export const LOCH_MODEL_DEFAULTS: LochModelSpec = { margin: 8, floor: 2.4, steps: "equal", step: 1.2, relief: 8 };

export interface LochPart {
  /** "Land", "0–25 ft", … */
  label: string;
  /** 0 = land, then 1… from the shallowest terrace to the deepest. */
  shade: number;
  /** x, y, z per corner. */
  vertices: number[];
  /** Three corner indices per triangle, anticlockwise from outside. */
  triangles: number[];
  /** Lowest and highest z. */
  z0: number;
  z1: number;
}

export interface LochModel {
  parts: LochPart[];
  /** The block: width, depth, height (mm). */
  size: [number, number, number];
  /** Height of each terrace's surface, shallowest first. */
  tops: number[];
  warnings: string[];
}

/** Rings tidied: repeated points and points on a straight line dropped; null when nothing's left. */
function tidy(ring: P2[]): P2[] | null {
  const out: P2[] = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-6) out.pop();
  for (let changed = true; changed && out.length > 3; ) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i + out.length - 1) % out.length];
      const b = out[i];
      const c = out[(i + 1) % out.length];
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cr) < 1e-12) {
        out.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return out.length >= 3 && Math.abs(ringArea(out)) > 1e-9 ? out : null;
}

export function ringArea(r: P2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

function inside(p: P2, r: P2[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** A point well inside the ring's edge (the middle of its longest edge, nudged inwards), for nesting tests. */
function probe(r: P2[]): P2 {
  let best = 0;
  let len = -1;
  for (let i = 0; i < r.length; i++) {
    const [a, b] = [r[i], r[(i + 1) % r.length]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > len) {
      len = l;
      best = i;
    }
  }
  const [a, b] = [r[best], r[(best + 1) % r.length]];
  const s = Math.sign(ringArea(r)) || 1;
  // Inwards is to the left of an anticlockwise ring.
  const n: P2 = [(-(b[1] - a[1]) / (len || 1)) * s, ((b[0] - a[0]) / (len || 1)) * s];
  const e = Math.min(1e-3, len / 4);
  return [(a[0] + b[0]) / 2 + n[0] * e, (a[1] + b[1]) / 2 + n[1] * e];
}

/**
 * The region inside an even number of rings (`frame` and the rings given, none crossing) as polygons with holes:
 * each ring's nesting depth says whether it's an outline (even) or a hole (odd) of the ring just round it. Outlines
 * come back anticlockwise, holes clockwise.
 */
export function regionPolygons(frame: P2[], rings: P2[][]): { outer: P2[]; holes: P2[][] }[] {
  const all = [frame, ...rings];
  const depth = all.map((r, i) => all.reduce((n, o, j) => (j !== i && inside(probe(r), o) ? n + 1 : n), 0));
  const polys = new Map<number, { outer: P2[]; holes: P2[][] }>();
  const orient = (r: P2[], ccw: boolean) => ((ringArea(r) > 0) === ccw ? r : [...r].reverse());
  all.forEach((r, i) => {
    if (depth[i] % 2 === 0) polys.set(i, { outer: orient(r, true), holes: [] });
  });
  all.forEach((r, i) => {
    if (depth[i] % 2 === 0) return;
    // Its parent: the containing ring one level out.
    const pi = all.findIndex((o, j) => j !== i && depth[j] === depth[i] - 1 && inside(probe(r), o));
    polys.get(pi < 0 ? 0 : pi)?.holes.push(orient(r, false));
  });
  return [...polys.values()];
}

/** A prism: the polygons from z0 to z1, closed, triangles facing out. */
export function prism(polys: { outer: P2[]; holes: P2[][] }[], z0: number, z1: number): { vertices: number[]; triangles: number[] } {
  const vertices: number[] = [];
  const triangles: number[] = [];
  for (const { outer, holes } of polys) {
    const pts = [outer, ...holes].flat();
    const base = vertices.length / 3;
    for (const [x, y] of pts) vertices.push(x, y, z0);
    for (const [x, y] of pts) vertices.push(x, y, z1);
    const n = pts.length;
    for (const [a, b, c] of triangulate(outer, holes)) {
      triangles.push(base + n + a, base + n + b, base + n + c); // top, anticlockwise from above
      triangles.push(base + a, base + c, base + b); // bottom, facing down
    }
    // Walls: outlines anticlockwise and holes clockwise, so the material is always on the left of each edge.
    let start = 0;
    for (const ring of [outer, ...holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = base + start + i;
        const b = base + start + ((i + 1) % ring.length);
        triangles.push(a, b, b + n, a, b + n, a + n);
      }
      start += ring.length;
    }
  }
  return { vertices, triangles };
}

const round = (v: number) => Math.round(v * 100) / 100;

/** The stepped model of a loch (see the file's note). */
export function lochModel(info: DepthBandsInfo, spec: LochModelSpec): LochModel {
  const warnings: string[] = [];
  const bands = info.bands.map((b) => ({ depth: b.depth, rings: b.rings.map((r) => tidy(r as P2[])).filter((r): r is P2[] => !!r) })).filter((b) => b.rings.length);
  if (!bands.length) return { parts: [], size: [0, 0, 0], tops: [], warnings: ["There's no water in what JuraCUT sent."] };
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of bands[0].rings)
    for (const [x, y] of r) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  const m = Math.max(0.5, spec.margin);
  // Everything moved so the block's corner is at the origin.
  const dx = m - x0;
  const dy = m - y0;
  const W = x1 - x0 + 2 * m;
  const D = y1 - y0 + 2 * m;
  const moved = bands.map((b) => ({ depth: b.depth, rings: b.rings.map((r) => r.map(([x, y]): P2 => [x + dx, y + dy])) }));
  const frame: P2[] = [
    [0, 0],
    [W, 0],
    [W, D],
    [0, D],
  ];
  const n = moved.length;
  // How far down each terrace is (mm): terrace k at band k+1's depth, the deepest at `deepest`.
  const last = moved[n - 1].depth;
  const deepest = spec.deepest !== undefined && spec.deepest > last ? spec.deepest : n > 1 ? last + (last - moved[n - 2].depth) : Math.max(1, last);
  const floor = Math.max(0.4, spec.floor);
  let downs: number[];
  if (spec.steps === "depth") {
    const relief = Math.max(0.4, spec.relief);
    downs = moved.map((_, k) => (relief * (k + 1 < n ? moved[k + 1].depth : deepest)) / deepest);
    const thinnest = Math.min(...downs.map((d, k) => d - (k ? downs[k - 1] : 0)));
    if (thinnest < 0.2) warnings.push("Some steps are under 0.2 mm — less than a print layer. Make the relief deeper, or use equal steps.");
  } else {
    const step = Math.max(0.1, spec.step);
    downs = moved.map((_, k) => step * (k + 1));
  }
  const H = floor + downs[n - 1];
  const tops = downs.map((d) => round(H - d));
  const parts: LochPart[] = [];
  const unit = info.units;
  const label = (k: number) => (k + 1 < n ? `${moved[k].depth}–${moved[k + 1].depth} ${unit}` : `${moved[k].depth} ${unit} and deeper`);
  // The base: the whole block up to the deepest terrace (shown only there).
  const base = prism([{ outer: frame, holes: [] }], 0, tops[n - 1]);
  parts.push({ label: label(n - 1), shade: n, ...base, z0: 0, z1: tops[n - 1] });
  // A slab per shallower terrace: the block less the water deeper than it, from the terrace below up to its own top.
  for (let k = n - 2; k >= 0; k--) {
    const slab = prism(regionPolygons(frame, moved[k + 1].rings), tops[k + 1], tops[k]);
    parts.push({ label: label(k), shade: k + 1, ...slab, z0: tops[k + 1], z1: tops[k] });
  }
  // The land: the block less all the water, from the shallowest terrace up to the top.
  const land = prism(regionPolygons(frame, moved[0].rings), tops[0], H);
  parts.push({ label: "Land", shade: 0, ...land, z0: tops[0], z1: H });
  if (W > 256 || D > 256) warnings.push(`It's ${Math.round(W)} × ${Math.round(D)} mm — bigger than a 256 mm bed. Make it smaller in JuraCUT (Longest side) and send it again.`);
  return { parts: parts.reverse(), size: [round(W), round(D), round(H)], tops, warnings };
}

/** Volume of a closed mesh (mm³), for checks. */
export function meshVolume(vertices: number[], triangles: number[]): number {
  let v = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]].map((i) => [vertices[3 * i], vertices[3 * i + 1], vertices[3 * i + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num6 = (v: number) => String(Math.round(v * 1e5) / 1e5);

/**
 * Filament (AMS slot) for each shade: the land on `land`, the terraces on the other slots in turn, shallowest first;
 * with more depths than slots they start round again (any can be changed in the slicer).
 */
export function filamentFor(shade: number, slots = 4, land = 1): number {
  if (shade === 0) return land;
  const others = Array.from({ length: Math.max(1, slots) }, (_, i) => i + 1).filter((s) => s !== land);
  if (!others.length) return land;
  return others[(shade - 1) % others.length];
}

/**
 * The model's 3MF texts: one object on the plate made of a part per slab, each with its filament in Bambu's
 * model_settings.config (other slicers see an ordinary 3MF of parts to give filaments by hand). The block sits on the
 * plate's middle (`bed`).
 */
export function lochModelFiles(model: LochModel, title: string, slots = 4, bed: [number, number] = [256, 256]): { model: string; config: string } {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-GB" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    ` <metadata name="Title">${xml(title)}</metadata>`,
    ' <metadata name="Application">JuraCAD</metadata>',
    " <resources>",
  ];
  const ids: number[] = [];
  model.parts.forEach((p, i) => {
    const id = i + 1;
    ids.push(id);
    lines.push(`  <object id="${id}" type="model" name="${xml(`${title} ${p.label}`)}">`, "   <mesh>", "    <vertices>");
    for (let v = 0; v < p.vertices.length; v += 3) lines.push(`     <vertex x="${num6(p.vertices[v])}" y="${num6(p.vertices[v + 1])}" z="${num6(p.vertices[v + 2])}"/>`);
    lines.push("    </vertices>", "    <triangles>");
    for (let t = 0; t < p.triangles.length; t += 3) lines.push(`     <triangle v1="${p.triangles[t]}" v2="${p.triangles[t + 1]}" v3="${p.triangles[t + 2]}"/>`);
    lines.push("    </triangles>", "   </mesh>", "  </object>");
  });
  const objectId = model.parts.length + 1;
  lines.push(`  <object id="${objectId}" type="model" name="${xml(title)}">`, "   <components>");
  for (const id of ids) lines.push(`    <component objectid="${id}"/>`);
  lines.push("   </components>", "  </object>", " </resources>", " <build>");
  const at = [bed[0] / 2 - model.size[0] / 2, bed[1] / 2 - model.size[1] / 2, 0];
  lines.push(`  <item objectid="${objectId}" transform="1 0 0 0 1 0 0 0 1 ${at.map(num6).join(" ")}" printable="1"/>`, " </build>", "</model>", "");
  // The object stands on its base (the deepest shade), so that's its own filament.
  const baseShade = Math.max(...model.parts.map((p) => p.shade));
  const config: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<config>",
    `  <object id="${objectId}">`,
    `    <metadata key="name" value="${xml(title)}"/>`,
    `    <metadata key="extruder" value="${filamentFor(baseShade, slots)}"/>`,
  ];
  model.parts.forEach((p, i) =>
    config.push(
      `    <part id="${ids[i]}" subtype="normal_part">`,
      `      <metadata key="name" value="${xml(`${title} ${p.label}`)}"/>`,
      '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>',
      `      <metadata key="extruder" value="${filamentFor(p.shade, slots)}"/>`,
      "    </part>",
    ),
  );
  config.push(
    "  </object>",
    "  <plate>",
    '    <metadata key="plater_id" value="1"/>',
    `    <metadata key="plater_name" value="${xml(title)}"/>`,
    '    <metadata key="locked" value="false"/>',
    "    <model_instance>",
    `      <metadata key="object_id" value="${objectId}"/>`,
    '      <metadata key="instance_id" value="0"/>',
    "    </model_instance>",
    "  </plate>",
    "</config>",
    "",
  );
  return { model: lines.join("\n"), config: config.join("\n") };
}

/** The model as a .3mf file, compressed (as Bambu Studio's own are). */
export async function lochModel3mf(model: LochModel, title: string, slots = 4, bed?: [number, number]): Promise<Uint8Array> {
  const { model: text, config } = lochModelFiles(model, title, slots, bed);
  return zipDeflated([
    { name: "[Content_Types].xml", data: THREE_MF_PARTS.contentTypes },
    { name: "_rels/.rels", data: THREE_MF_PARTS.rels },
    { name: "3D/3dmodel.model", data: text },
    { name: "Metadata/model_settings.config", data: config },
  ]);
}
