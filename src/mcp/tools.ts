/**
 * The JuraCAD tools Claude uses to build parts: their names, descriptions
 * and input shapes (for the MCP server), and what each one does. Each tool is
 * a plain function of a Session and its input, so they're tested without any
 * MCP plumbing (tests/mcpTools.test.ts).
 */
import { loftProfiles } from "../model/loft";
import { mirrorReferenceText, patternReferenceText } from "../model/patternRefs";
import { createFeature, emptyDocument, renamePart, replaceFeature, addFeature, newId } from "../model/document";
import { readDocumentFile, serializeDocument, nameFromFileName, FILE_EXTENSION, OLD_FILE_EXTENSION } from "../model/fileFormat";
import { applyVariables, renameInFeatures, resolveVariables, checkName, type Variable } from "../model/variables";
import { describeHole } from "../model/holes";
import { describeRef, type FaceRef } from "../geometry/topoRef";
import type { Feature, JuraCADDocument } from "../model/types";
import { describeMore, LINE_HELP, POINT_HELP } from "./planeSpec";
import { CURVE_HELP } from "./curveSpec";
import { MEASURED_HELP } from "./measuredSpec";
import { FRAME_HELP, FRAME_TOOLS, GUSSET_HELP, TRIM_HELP } from "./frameSpec";
import { describeCurve } from "../model/curves";
import { SIMPLIFY_LEVELS } from "../model/simplify";
import { planeFrame, planeLabel } from "../sketch/planes";
import { holePositionsIn } from "../sketch/holePositions";
import { evaluate } from "../model/expr";
import { analyzeSketch } from "../sketch/solver";
import { DIMENSION_TYPES } from "../sketch/types";
import type { FollowedFrame, PartMesh } from "../kernel/protocol";
import { amount, bool, InputError, list, MAX_LENGTH, noExtras, object, oneOf, text, tidy, type Obj } from "./args";
import { deleteFeatures, deletePlan, listNames, outsideLines } from "../model/dependents";
import { firstStudioId } from "../model/studios";
import { followedSketch } from "../sketch/areaClicks";
import { SHEET_HELP, sheetLine, sheetSummary } from "./sheetSpec";
import { applyFeature, applySketch, describePlane, FEATURE_KINDS, KIND_OF, limitProblems, type FeatureKind, type SpecContext } from "./featureSpec";
import { describeEdge, describeFace, edgeList, faceList, facing, pickFaces, PICK_HELP } from "./picks";
import { renderViews, RENDER_VIEWS, type RenderView } from "./render";
import { Cancelled, type Session } from "./session";
import { describeChange } from "./live";
import { SHAPE_HELP } from "./sketchShapes";
import { checkFree, fileNameFor, needFolder, r1, r2, say, writeOut, type ToolDef, type ToolResult } from "./toolKit";
import { ASSEMBLY_EXTRA_TOOLS } from "./assemblyExtras";
import { ASSEMBLY_FEATURE_TOOLS } from "./assemblyFeatureTools";
import { CONTEXT_TOOLS } from "./contextTools";
import { DRAWING_EXTRA_TOOLS } from "./drawingExtras";
import { ASSEMBLY_TOOLS, assemblyViews, exportAssemblyBytes, findAssembly, instanceFaces } from "./assemblyTools";
import { DRAWING_TOOLS } from "./drawingTools";
import { LASER_TOOLS } from "./laserTools";
import { libraryTools } from "./libraryTools";
import { faceColoursForExport, faceColourWords, facesColoured, setFaceColoursIn } from "../model/faceColours";
import { chooseFinish, exportColours, finishFromWords, finishOf, FINISHES, setColourIn } from "../model/finishes";
import { colourFromWords, PART_COLOURS } from "../model/colours";
import { cornersOf } from "../geometry/vertexRef";

export type { Content, ToolDef, ToolResult } from "./toolKit";
export { fileNameFor } from "./toolKit";

export const FORMAT_GUIDE = `JuraCAD conventions (the same as Onshape):
- Units: millimetres for every length, degrees for angles. Any number may instead be maths or a variable as text: "w / 2", "1 in", "thickness * 2". Functions work too (sin cos tan asin acos atan atan2 sqrt abs min max round floor ceil log ln log10 exp pow): "w * cos(30 deg)", "sqrt(a ^ 2 + b ^ 2)", "max(2, w / 10)"; trig takes angles ("30 deg", "0.5 rad"; a plain number there is degrees, as in Onshape, so sin(30) is 0.5) and asin/acos/atan give degrees.
- Axes: Z is up. The Top plane is XY (seen from above), Front is XZ (seen from −Y, so +X is right and +Z up), Right is YZ (seen from +X).
- Building a part: add_sketch (2D shapes on a plane or on a flat face of a part) → add_feature "extrude" (or "revolve", or "sweep" along a path sketch) to make a solid ("loft" joins shapes on several sketches, faces or a point); "more_sketches" lets one extrude/revolve/sweep use areas of several sketches → then holes, fillets, chamfers, shells, patterns, mirrors. Features build in order; later ones change the result of earlier ones, and every size stays editable in the app.
- Sketches: on the Top plane sketch x/y are world X/Y. On Front, sketch x = X and sketch y = Z. On Right, sketch x = Y and sketch y = Z. On a face, add_sketch says where its axes point. Shapes are fully dimensioned from the sketch origin automatically.
- Sketching on a face ("on_face"): the sketch origin is where the world origin lands on that face, and its axes are — top face: x = +X, y = +Y; bottom: x = −X, y = +Y; front: x = +X, y = +Z; back: x = −X, y = +Z; right: x = +Y, y = +Z; left: x = −Y, y = +Z. add_sketch also says where they point. "top" (and "front"…) means the outermost flat face facing that way; for another face use its number from list_faces (F3) or {"near": [x, y, z]}.
- Extrude goes along the sketch plane's normal: up (+Z) from Top, towards −Y from Front, towards +X from Right; "flip": true goes the other way. "operation": "new" makes a new part (each separate piece its own part), "add" joins every part it touches (a piece touching none becomes a new part, as in Onshape), "remove" cuts every part it reaches (holes too), "intersect" keeps the overlap with the latest part. The first solid is new; later ones default to add.
- Cuts: "operation": "remove" on a sketch drawn on a face of the part goes into the part by default. "end": "through_all" cuts right through, both ways from the sketch. A cut or hole that misses the part (or a fillet that changes nothing) is refused with advice — usually to flip it or draw it on the right face. Every change reports how each part's volume changed.
- Holes: draw the points (or circles) on the face the holes start from (add_sketch with "on_face"), then add_feature "hole" with a screw "size" ("M4"…) and "fit" ("clearance" for the screw to pass through, "tapped" for a thread). Holes drill into the face (against the sketch's normal).
- Sheet metal (as Onshape's): add_sketch a closed outline (a flat sheet) or an open chain of lines (the side view of an L or U) → add_feature "sheet_metal" (thickness, bend_radius, k_factor) — or "sheet_metal" with "from_part" + "walls" (+ "rips") to turn a hollowed part into sheet metal → "flange"/"hem" on straight edges of the sheet (edges as {"near":[x,y,z]} or from list_edges), "tab" and "bend"/"jog" from sketches drawn on a wall's face, "corner_break" on the short edges at corners. describe_design lists each sheet's bends and flat-pattern size; export_for_laser with "flat_pattern" saves the flat pattern with its bend lines.
- Limits: sizes and positions up to 10 000 mm; patterns up to 100 copies each way (400 in all); sketches up to 100 shapes, outlines up to 100 points.
- Picking faces and edges: ${PICK_HELP.faces} ${PICK_HELP.edges} Numbers (F3, E5) change when the part changes, so list them again after changes.
- A sketch on a face stays where that face was when it was drawn. If an earlier change moves the face (say, a thicker plate), put the sketch back with edit_feature {"feature": "Sketch 2", "on_face": "top"}.
- Check your work: describe_design (volumes, sizes, validity, problems) and get_views (a picture). If something went wrong, edit_feature or undo (undo also takes back assembly and drawing steps, one at a time).
- Assemblies (parts put together, as in Onshape): create_assembly → insert_into_assembly (copies are named "Base <1>", "Base <2>"…; the first copy in is fixed; parts can come from any Part Studio) → add_mate between two copies: "first" stays put, "second" moves to meet it. On a flat face the connector is the face's centre with Z out of the face; on a round edge or face it's the centre and axis. By default the two Z directions point at each other (a lid's bottom face onto a box's top face); "flip": true points them the same way. Fasten holds solid; hinge turns; slider slides; cylindrical slides and turns; planar, pin_slot, parallel, width, tangent and ball as described in add_mate. Faces and edges of a copy are chosen as it sits in the assembly now ("top" is its face facing +Z there): list_faces / list_edges with "assembly" and "instance". A mate that can't be satisfied is refused with the reason. Then describe_assembly (where each copy is, the mates, the parts list), check_assembly (clashes, and fits: how much parts overlap or the gap where they nearly touch; mark_fit marks a pair as a press or clearance fit with the amount wanted), get_views {"assembly": …} (a picture), explode_assembly (a spread-out view; pictures and drawings only), export_model {"assembly": …} (STEP/STL/3MF with every copy in its place), and place_instance to move, fix or switch off a copy. More: edit_mate (amounts, limits on how far a movement goes, flip, switch off), add_mate_relation (gear, rack and pinion, screw, linear: one mate drives another), add_assembly_pattern (linear, circular, or mirror — across an assembly plane or a flat face, "same_part" for symmetric parts), group_parts (lock copies together), replicate_part (a part mated in one hole copied into every hole like it), add_explode_step (exploded view steps, also of parts inside sub-assemblies), and remove_assembly_item to take any of those away.
- Drawings (2D engineering drawings, as in Onshape): create_drawing of a part or an assembly (paper, scale "fit" or "1:2", views front/top/right/left/back/bottom/iso, first- or third-angle projection, title block) → auto_dimension (the usual sizes) and/or add_dimension (between two model points [x, y, z] as the view sees them — each snaps to the nearest corner, end or circle centre — or a circle's size) → add_section_view (a cut along a line on a view) and add_detail_view (a circle shown bigger) → edit_drawing to change settings and the title block → view_drawing (a picture of the sheet) → export_drawing (PDF of every sheet, or SVG/DXF of one). describe_drawing gives each view's directions (front: across = X, up = Z; top: X, Y; right: Y, Z), extent and circles. Assembly drawings get a parts list and numbered balloons; "exploded": true draws the assembly spread apart. add_dimension also does angles, chamfer callouts, arc lengths and ordinate/baseline/chain runs; add_drawing_note adds notes, datum symbols, geometric tolerance frames and surface finish marks; add_sheet / remove_sheet (a sheet can draw another part or assembly: edit_drawing {"sheet": n, "part": …}); delete_drawing_item deletes dimensions and notes by the numbers describe_drawing gives (D1, N1…). add_revision adds a row to the revision table; crop_view crops a view to a rectangle or outline; set_drawing_style sets ISO/ANSI, a decimal comma, inspection balloons and title block entries of your own.
- Cancelling: if Claude cancels a call while it's running, the call stops at its next step and nothing is changed (a file it had already finished writing stays). When live, a change already sent to the user's tab is kept as the tab decides.
- Laser cutting (e.g. Bambu Studio's laser mode): export_for_laser saves true-size SVG (or DXF) outlines of flat faces, parts (their biggest flat face), a sketch (shapes, lines, text) or a sheet metal flat pattern — red cuts (holes listed first), blue scores/bend lines, black engraving: one colour per Bambu Suite process.
- Save with save_design; the owner opens the .juracad file in JuraCAD (https://gm7dha.github.io/JuraCAD/) with Open, where every feature and dimension can be changed.
- Live with Claude: if the user clicks "Connect to Claude" in JuraCAD's top bar (in Safari it goes through a small "JuraCAD ↔ Claude" window that must stay open), the tools work on the design open in their JuraCAD tab instead — the Part Studio on show — and each change appears there straight away, as one step in its undo list. The user can keep editing and undoing; if they change something at the same moment, your change is refused with nothing lost, so look again (describe_design) and retry. Ask them to finish any dialog they have open if a change is refused as busy. live_status says whether you're connected. new_design and open_design then replace what's open in their tab (they can undo it), so only use them when asked. save_design still saves a .juracad file.`;

/** One line about a feature, for lists. */
/**
 * A pattern's direction or axis for a summary: X, Y or Z, or what was clicked in the app (a sketch line, an
 * edge or face — "edit_feature" with direction/axis replaces it), or that none is chosen yet.
 */
function patternWay(f: Feature, doc: JuraCADDocument, second: boolean): string {
  const p = f.pattern;
  if (!p) return "?";
  const key = f.type === "circularPattern" ? "axis" : second ? "direction2" : "direction";
  const text = patternReferenceText(p, doc.features, second);
  if (text === null) return `nothing yet (no ${key} chosen — set "${key}")`;
  const picked = second ? p.line2 ?? p.along2 : p.line ?? p.along;
  if (picked) return `${text.charAt(0).toLowerCase()}${text.slice(1)} (picked in the app; setting "${key}" replaces it)`;
  return (second ? p.axis2 ?? (p.axis === "y" ? "x" : "y") : p.axis).toUpperCase();
}

/** A mirror's plane for a summary: a named plane, or a sketch line or face clicked in the app, or none yet. */
function mirrorWay(f: Feature, doc: JuraCADDocument): string {
  const m = f.mirror;
  if (!m) return "?";
  const text = mirrorReferenceText(m, doc.features);
  if (text === null) return 'nothing yet (no plane chosen — set "plane")';
  if (m.line) return `the plane through ${text.charAt(0).toLowerCase()}${text.slice(1)} (picked in the app; setting "plane" replaces it)`;
  if (m.planePick) return `${text.charAt(0).toLowerCase()}${text.slice(1)} (picked in the app; setting "plane" replaces it)`;
  return planeLabel(m.plane);
}

/** ", a thin wall 2 mm thick (centred)" for a thin feature, else "". */
function thinText(f: Feature): string {
  if (!f.thin || f.surface) return "";
  const p = f.params;
  const t = p.thickness ?? "2";
  const mm = (v: string) => (/^-?[\d.]+$/.test(v) ? `${v} mm` : `"${v}"`);
  if (f.thin.midPlane) return `, a thin wall ${mm(t)} thick (centred on the lines)`;
  const other = p.thickness2 && Number(p.thickness2) !== 0 ? ` + ${mm(p.thickness2)} on the other side` : "";
  return `, a thin wall ${mm(t)} thick${other}${f.thin.flip ? " (flipped)" : ""}`;
}

/** What a pattern repeats: its features, whole parts (each copy a new part) or faces of one part. */
function patternOf(f: Feature, nameOf: (id?: string) => string): string {
  const p = f.pattern;
  const skip = p?.skip?.length ? ` (copies ${p.skip.join(", ")} left out)` : "";
  if (p?.of === "part") return `the parts ${(p.parts ?? []).join(", ")} (each copy a new part)${skip}`;
  if (p?.of === "face") return `${f.picks?.length ?? 0} face(s) of ${f.picks?.[0]?.partId ?? "a part"} (a boss or pocket, added or cut)${skip}`;
  return `${(p?.sources ?? []).map(nameOf).join(", ")}${skip}`;
}

export function summarize(f: Feature, doc: JuraCADDocument, built?: Record<string, FollowedFrame>): string {
  const nameOf = (id?: string) => doc.features.find((x) => x.id === id)?.name ?? "(missing)";
  const p = f.params;
  const op = f.operation === "new" ? "new part" : f.operation === "add" ? "added to the part" : f.operation === "remove" ? "cut from the part" : "intersected";
  const mm = (v?: string) => (v === undefined ? "?" : /^-?[\d.]+$/.test(v) ? `${v} mm` : `"${v}"`);
  switch (f.type) {
    case "sketch": {
      const d = f.sketch!.data;
      const free = analyzeSketch(d).freedom;
      const dims = d.constraints.filter((c) => DIMENSION_TYPES.has(c.type)).length;
      return `sketch on ${f.sketch!.plane ? planeLabel(f.sketch!.plane) : "no plane"}: ${d.curves.filter((c) => !c.construction).length} curves, ${d.points.filter((x) => x.standalone).length} points, ${dims} dimensions, ${free === 0 ? "fully defined" : `${free} ways still free`}`;
    }
    case "extrude": {
      const e = f.extrude!;
      const how = e.end === "throughAll" ? "through all" : e.end === "upToFace" ? "up to a face" : e.end === "symmetric" ? `${mm(p.depth)} (half each way)` : `${mm(p.depth)}${e.second ? ` + ${mm(p.depth2)} the other way` : ""}`;
      const more = (f.moreAreas ?? []).map((m) => nameOf(m.sketch));
      const what = e.faces?.length ? `${e.faces.length === 1 ? "a face" : `${e.faces.length} faces`} of ${[...new Set(e.faces.map((x) => doc.partNames?.[x.partId] ?? x.partId))].join(", ")}` : nameOf(f.sketchRef);
      return `extrude ${what}${more.length ? ` (with areas of ${more.join(", ")} too)` : ""} ${how}${e.flip ? ", flipped" : ""}${p.draft && p.draft !== "0" ? `, draft ${p.draft}°` : ""}${thinText(f)}, ${op}`;
    }
    case "revolve": {
      const more = (f.moreAreas ?? []).map((m) => nameOf(m.sketch));
      return `revolve ${nameOf(f.sketchRef)}${more.length ? ` (with areas of ${more.join(", ")} too, round the same axis)` : ""} ${p.angle ?? 360}° about ${f.revolve?.axis === "vertical" || f.revolve?.axis === "horizontal" ? `the sketch's ${f.revolve.axis} axis` : "a sketch line"}${f.revolve?.symmetric ? " (half each way)" : f.revolve?.second ? ` + ${p.angle2 ?? 90}° the other way` : ""}${thinText(f)}, ${op}`;
    }
    case "sweep": {
      if (f.surface) return `surface sweep of ${nameOf(f.sketchRef)} along ${nameOf(f.pathRef)} (made in the app)`;
      const more = (f.moreAreas ?? []).map((m) => nameOf(m.sketch));
      const twist = f.sweepControl?.lockOrientation ? ", keeping its orientation" : p.twist && p.twist !== "0" ? `, twisting ${p.twist}°` : "";
      return `sweep ${nameOf(f.sketchRef)}${more.length ? ` (with areas of ${more.join(", ")} too)` : ""} along ${f.pathEdges?.length ? `${f.pathEdges.length} part edge(s)` : nameOf(f.pathRef)}${twist}${thinText(f)}, ${op}`;
    }
    case "loft": {
      const secs = loftProfiles(f).map((x) => ("sketch" in x ? nameOf(x.sketch) : "face" in x ? `a face of ${nameOf(x.face.partId)}` : "edges" in x ? `${x.edges.length} edge(s) of ${nameOf(x.edges[0].partId)}` : "a point"));
      const curveName = (c: NonNullable<NonNullable<Feature["loft"]>["guide"]>) => ("sketch" in c ? nameOf(c.sketch) : "curve" in c ? nameOf(c.curve) : `${c.edges.length} part edge(s)`);
      const more = f.loft?.moreGuides ?? [];
      const extra = [f.loft?.start && `start ${f.loft.start.kind}`, f.loft?.end && `end ${f.loft.end.kind}`, f.loft?.guide && `with guide${more.length ? "s" : ""} ${[f.loft.guide, ...more].map(curveName).join(", ")}`, f.loft?.connections?.length && `${f.loft.connections.length} connection(s)`, f.loft?.path && `along ${curveName(f.loft.path)}`, f.loft?.periodic && "closed loop", f.loftRuled && "straight sides"].filter(Boolean);
      return `${f.surface ? "surface " : f.thin ? "thin " : ""}loft through ${secs.join(", ")}${extra.length ? ` (${extra.join(", ")})` : ""}, ${op}`;
    }
    case "hole": {
      const h = f.hole!;
      return `${describeHole(h)}${h.standard === "Custom" ? ` ⌀${p.diameter}` : ""}, ${h.end === "throughAll" ? "through all" : `${mm(p.depth)} deep`}, at the points of ${nameOf(h.sketchRef)}`;
    }
    case "boundary":
      return `boundary surface through ${(f.boundary?.u.length ?? 0) + (f.boundary?.v.length ?? 0)} curve(s) (${f.boundary?.u.length ?? 0} U, ${f.boundary?.v.length ?? 0} V), a new surface`;
    case "faceBlend":
      return `face blend radius ${mm(p.radius)} between ${f.picks?.length ?? 0} and ${f.blend?.side2.length ?? 0} face(s)${f.blend?.noTrim ? ", not trimmed" : ""}`;
    case "fillet":
      return `fillet radius ${mm(p.radius)} on ${f.picks?.length ?? 0} edge/face pick(s)`;
    case "moveFace": {
      const mv = f.moveFace;
      const n = f.picks?.length ?? 0;
      if (!mv) return `move face (pushes flat faces out) by ${mm(p.distance)} on ${n} face(s)`;
      const along = mv.along ? describeRef(mv.along.ref, true) : (mv.axis ?? "z").toUpperCase();
      if (mv.mode === "offset") return `move face (offset) ${mm(p.distance)} on ${n} face(s)`;
      if (mv.mode === "translate") return `move face (translate) ${mm(p.distance)} along ${along}${mv.flip ? " (flipped)" : ""} on ${n} face(s)`;
      return `move face (rotate) ${p.angle ?? "5"}° about ${along}${mv.flip ? " (flipped)" : ""} on ${n} face(s)`;
    }
    case "wrap": {
      if (!f.wrap) return `wrap (made in the app) of ${nameOf(f.sketchRef)}, ${f.operation === "remove" ? "engraved" : "raised"} ${mm(p.depth)}`;
      const what = f.wrap.faces ? `${f.wrap.faces.length} flat face(s)` : `${f.areas?.length ? `${f.areas.length} area(s) of ` : ""}${nameOf(f.sketchRef)}`;
      const makes = f.wrap.mode === "imprint" ? "marked on the face" : f.wrap.mode === "surface" ? "as a new surface" : `${f.operation === "remove" ? "engraved" : "raised"} ${mm(p.depth)}`;
      return `wrap of ${what} round a round face, ${makes}${f.wrap.flip ? ", turned over" : ""}`;
    }
    case "modifyFillet":
      return `modify fillet: ${f.modifyFillet?.remove ? "take off" : `new radius ${mm(p.radius)} on`} ${f.picks?.length ?? 0} rounded face(s)${f.modifyFillet?.noPropagate ? " (only those)" : ""}`;
    case "split":
      return f.splitDef?.mode === "face"
        ? `split ${f.picks?.filter((x) => x.ref.kind === "face").length ?? 0} face(s) along ${f.splitDef.tool === "sketch" ? `the lines of ${nameOf(f.sketchRef)}` : f.splitDef.tool === "edges" ? "picked edges" : planeLabel(f.splitDef.plane)}`
        : "split (made in the app)";
    case "chamfer":
      return `chamfer ${mm(p.distance)} on ${f.picks?.length ?? 0} edge/face pick(s)`;
    case "shell":
      return `shell, walls ${mm(p.thickness)}, ${f.picks?.length ? `${f.picks.length} face(s) left open` : "closed inside"}`;
    case "linearPattern":
      return `linear pattern of ${patternOf(f, nameOf)}: ${p.count} along ${patternWay(f, doc, false)}, ${mm(p.spacing)} apart${Number(p.count2 ?? 1) > 1 ? `, ${p.count2} rows along ${patternWay(f, doc, true)} ${mm(p.spacing2)} apart` : ""}`;
    case "circularPattern":
      return `circular pattern of ${patternOf(f, nameOf)}: ${p.count} round ${patternWay(f, doc, false)} over ${p.angle ?? 360}°`;
    case "mirror":
      if (f.mirror?.of === "face") return `mirror of ${f.picks?.length ?? 0} face(s) (a boss or pocket) across ${mirrorWay(f, doc)}`;
      return f.mirror?.part ? `mirror of a whole part across ${mirrorWay(f, doc)}${f.mirror.join ? ", joined on" : ""}` : `mirror of ${(f.mirror?.sources ?? []).map(nameOf).join(", ")} across ${mirrorWay(f, doc)}`;
    case "boolean":
      return `boolean ${f.booleanDef?.op}`;
    case "frame": {
      const fr = f.frame;
      const prof = fr?.profile.kind === "sketch" ? `the profile in ${nameOf(fr.profile.sketch)}` : `${fr?.profile.kind} ${fr?.profile.size}`;
      return `frame of ${prof} along ${(fr?.paths ?? []).map((x) => nameOf(x.sketch)).join(", ") || "nothing yet"}${fr?.corners?.length ? `, ${fr.corners.length} corner(s) set by hand` : ""} (one part per member; describe_cut_list for lengths)`;
    }
    case "trimFrame":
      return `trim ${(f.trimFrame?.parts ?? []).length} frame member(s) to ${f.trimFrame?.to ? `part ${f.trimFrame.to}` : f.trimFrame?.plane ? planeLabel(f.trimFrame.plane) : "nothing yet"}${f.trimFrame?.flip ? " (other side kept)" : ""}`;
    case "gusset":
      return `gusset ${mm(p.size)} × ${mm(p.thickness)} thick between ${(f.gusset?.parts ?? []).join(" and ")}${f.gusset?.chamfer ? `, corner cut ${mm(p.chamfer)}` : ""}`;
    case "composite":
      return `composite part of ${(f.compositeParts ?? []).join(", ")} (one part made of separate solids)`;
    case "box":
      return `box ${p.width} × ${p.depth} × ${p.height} mm at (${p.x}, ${p.y}, ${p.z}), ${op}`;
    case "cylinder":
      return `cylinder ⌀${p.diameter} × ${p.height} mm at (${p.x}, ${p.y}, ${p.z}), ${op}`;
    case "sphere":
      return `sphere ⌀${p.diameter} mm at (${p.x}, ${p.y}, ${p.z}), ${op}`;
    case "variable": {
      const m = f.measured;
      return m ? `measured variable "${m.name}": the ${m.kind === "distance" ? (m.along ? `distance along ${m.along.toUpperCase()}` : "shortest distance") : m.kind} of ${m.targets.length === 1 ? "1 thing" : `${m.targets.length} things`} (features after it can use "${m.name}")` : "measured variable";
    }
    case "curve":
      return `${describeCurve(f)} (a curve: sweeps and curve patterns can follow it)`;
    case "plane":
    case "mateConnector":
      return describeMore(f, (id) => doc.features.find((x) => x.id === id)?.name, built?.[f.id]);
    case "transform": {
      const t = f.transform;
      if (t?.mode !== "scale") return `${f.type} (made in the app)`;
      const about = t.triad ? `about (${t.triad.origin.map((n) => tidy(n)).join(", ")})` : t.about === "origin" ? "about the origin" : "about its centre";
      return `scale ${t.partId ?? "(no part)"} by ${p.factor ?? "1"} ${about}${t.copy ? " (a copy)" : ""}`;
    }
    case "import": {
      const units = f.importUnits ? `, its numbers read as ${f.importUnits}` : "";
      return `import of ${f.import?.fileName ?? "a file"} (made in the app), scale ${p.scale ?? "1"}${units}`;
    }
    case "sheetMetal":
    case "flange":
    case "hem":
    case "tab":
    case "bend":
    case "jog":
    case "cornerBreak":
      return sheetSummary(f, nameOf);
    default:
      return `${f.type} (made in the app)`;
  }
}

function bounds(p: PartMesh): [number[], number[]] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.vertices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p.vertices[i + k]);
      max[k] = Math.max(max[k], p.vertices[i + k]);
    }
  }
  return [min, max];
}

/** One line per part: its size and volume. */
export function partLine(p: PartMesh): string {
  const [min, max] = bounds(p);
  const size = max.map((v, k) => r2(v - min[k]));
  return `${p.name}${p.surface ? " (a surface)" : ""}: ${p.surface ? "" : `volume ${r2(p.volume ?? 0)} mm³, `}size ${size.join(" × ")} mm (X × Y × Z), from (${min.map(r2).join(", ")}) to (${max.map(r2).join(", ")}), ${p.faceRefs.length} faces, ${p.edgeRefs.length} edges`;
}

function problems(s: Session, errors: Record<string, string>): string[] {
  return Object.entries(errors).map(([id, e]) => `- ${s.doc.features.find((f) => f.id === id)?.name ?? id}: ${e}`);
}

function partsReport(s: Session): string[] {
  const b = s.build();
  return [
    b.parts.length ? `Parts now:\n${b.parts.map((p) => `- ${partLine(p)}`).join("\n")}` : "There are no parts yet.",
    ...(Object.keys(b.errors).length ? ["Problems:", ...problems(s, b.errors)] : []),
  ];
}

/** Errors that are new in `after` (or changed), compared with `before`. */
function newErrors(before: Record<string, string>, after: Record<string, string>): string[] {
  return Object.keys(after).filter((id) => before[id] !== after[id]);
}

/** Solid volume of each part, by id. */
function volumes(parts: PartMesh[]): Map<string, { name: string; volume: number }> {
  return new Map(parts.filter((p) => !p.surface).map((p) => [p.id, { name: p.name, volume: p.volume ?? 0 }]));
}

const total = (v: Map<string, { volume: number }>) => [...v.values()].reduce((n, p) => n + p.volume, 0);

/** "Part 1: 7200 → 7009.17 mm³ (−190.83)" for each part whose volume changed. */
function volumeChange(before: ReturnType<typeof volumes>, after: ReturnType<typeof volumes>): string | null {
  const lines: string[] = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) lines.push(`${a.name}: new, ${r2(a.volume)} mm³`);
    else if (Math.abs(a.volume - b.volume) > 1e-6) lines.push(`${a.name}: ${r2(b.volume)} → ${r2(a.volume)} mm³ (${a.volume > b.volume ? "+" : "−"}${r2(Math.abs(a.volume - b.volume))})`);
  }
  for (const [id, b] of before) if (!after.has(id)) lines.push(`${b.name}: gone (was ${r2(b.volume)} mm³)`);
  return lines.length ? `Volume change: ${lines.join("; ")}.` : "Volume change: none.";
}

/** Which way a sketch-based feature goes, in words ("+Z"). */
function directionOf(f: Feature, doc: JuraCADDocument): string | null {
  const sk = doc.features.find((x) => x.id === (f.sketchRef ?? f.hole?.sketchRef))?.sketch?.plane;
  if (!sk || f.type === "revolve") return null;
  const n = planeFrame(sk).n;
  const sign = f.type === "hole" ? (f.hole?.flip ? 1 : -1) : f.extrude?.flip ? -1 : 1;
  return facing([n[0] * sign, n[1] * sign, n[2] * sign]).replace(/ \(.*\)$/, "");
}

/**
 * Did the feature do something? A cut or hole that misses the part (or only
 * grazes it), or a rounding that changes nothing, is almost always a mistake
 * (usually the wrong direction), so it's refused with advice.
 */
function effectProblem(s: Session, f: Feature, doc: JuraCADDocument, before: ReturnType<typeof volumes>, after: ReturnType<typeof volumes>, toolVolume: number | null, notes: string[]): string | null {
  if (f.suppressed) return null;
  const change = total(after) - total(before);
  const dir = directionOf(f, doc);
  const going = dir ? ` It goes towards ${dir} from its sketch.` : "";
  if (f.type === "hole") {
    const sketch = doc.features.find((x) => x.id === f.hole?.sketchRef)?.sketch;
    const n = sketch ? holePositionsIn(sketch.data).length : 0;
    const d = evaluate(f.params.diameter ?? "0", s.scope(doc));
    if (!n || !d.ok) return null;
    // At least 0.2 mm deep on average at every hole.
    const least = n * Math.PI * (d.value / 2) ** 2 * 0.2;
    if (-change < least) {
      return `${f.name} would remove only ${r2(Math.max(0, -change))} mm³ — the holes miss the part (or barely touch it).${going} Draw the hole points on the face the holes start from (add_sketch with "on_face", e.g. "top"), or use "flip": true to drill the other way.`;
    }
    return null;
  }
  if (["extrude", "revolve", "box", "cylinder", "sphere"].includes(f.type)) {
    const tool = toolVolume ?? 0;
    const through = f.type === "extrude" && f.extrude?.end === "throughAll";
    if (f.operation === "remove") {
      // Nothing at all removed: it misses. A little (under 2% of the cutting shape) may be a trim, so it's kept with a note.
      if (-change < 1e-3) {
        return `${f.name} would cut nothing from the part — it misses it.${going} ${f.type === "extrude" ? 'Try "flip": true to go the other way, or end "through_all" (which cuts both ways).' : "Check its position against the part (describe_design gives the part's size and position)."}`;
      }
      if (!through && tool > 0 && -change < 0.02 * tool) {
        notes.push(`This cut removed only ${r2(-change)} mm³ (${r2((100 * -change) / tool)}% of the cutting shape)${dir ? `, going towards ${dir}` : ""}; if you meant to cut more, check its direction and position.`);
      }
    } else if (f.operation === "add" && tool > 1e-6 && change < 1e-3) {
      return `${f.name} would add nothing: it's entirely inside the part already.${going} ${f.type === "extrude" ? 'Try "flip": true to go the other way.' : "Check its position."}`;
    } else if (f.operation === "intersect" && Math.abs(change) < 1e-3) {
      return `${f.name} would change nothing: the part is already entirely inside it.`;
    }
    return null;
  }
  if ((f.type === "fillet" || f.type === "chamfer" || f.type === "shell") && Math.abs(change) < 1e-4) {
    return `${f.name} would change nothing. Check the ${f.type === "shell" ? "faces" : "edges"} chosen (list_${f.type === "shell" ? "faces" : "edges"} shows them).`;
  }
  return null;
}

/**
 * Try a changed design: keep it if it builds without new problems and the
 * feature does something, otherwise explain and change nothing. Returns the
 * report of the parts, starting with how their volumes changed.
 */
async function tryChange(s: Session, next: JuraCADDocument, featureId: string | null, verb: string): Promise<string[]> {
  const before = s.build().errors;
  const warnedBefore = s.build().warnings;
  const beforeVolumes = volumes(s.build().parts);
  // Sizes and pattern counts, worked out with the new values (variables can change them too), before any slow build.
  const limitsBefore = limitProblems(s.doc, s.scope());
  const overLimits = [...limitProblems(next, s.scope(next))].filter(([id, why]) => limitsBefore.get(id) !== why);
  if (overLimits.length) {
    throw new InputError(`Couldn't ${verb} — ${overLimits.map(([id, why]) => `${next.features.find((x) => x.id === id)?.name ?? id}: ${why}`).join("; ")}. Nothing was changed.`);
  }
  // (Between builds, a cancelled call stops: nothing has been changed yet.)
  await s.checkpoint();
  // (Built a feature at a time, so a cancelled call stops between features rather than after the whole build.)
  const after = (await s.buildAsync(next.features, next)).errors;
  const fresh = newErrors(before, after);
  const refuse = (why: string) => {
    s.build();
    throw new InputError(`Couldn't ${verb}${why}\nNothing was changed. Adjust the settings and try again${featureId && s.doc.features.some((f) => f.id === featureId) ? " (or delete_feature it)" : ""}.`);
  };
  if (fresh.length) {
    const lines = fresh.map((id) => {
      const name = next.features.find((f) => f.id === id)?.name ?? s.doc.features.find((f) => f.id === id)?.name ?? id;
      return `- ${id === featureId ? `${name} (this one)` : name}: ${after[id]}`;
    });
    refuse(` — it wouldn't build:\n${lines.join("\n")}`);
  }
  const notes: string[] = [];
  // Built, but with something to tell (not failures): new ones are passed on as notes.
  const warned = s.build(next.features, next).warnings;
  for (const [id, why] of Object.entries(warned)) if (warnedBefore[id] !== why) notes.push(`${next.features.find((x) => x.id === id)?.name ?? id}: ${why}`);
  const afterVolumes = volumes(s.build(next.features, next).parts);
  const f = featureId ? next.features.find((x) => x.id === featureId) : undefined;
  if (f) {
    // What this feature itself does: the parts just before it, and just after.
    const at = next.features.indexOf(f);
    const isLast = at === next.features.length - 1 && next.features.slice(0, at).every((x, i) => x === s.doc.features[i]) && s.doc.features.length === at;
    if (!isLast) await s.checkpoint();
    const pre = isLast ? beforeVolumes : volumes((await s.buildAsync(next.features.slice(0, at), next)).parts);
    const post = isLast ? afterVolumes : volumes((await s.buildAsync(next.features.slice(0, at + 1), next)).parts);
    // The solid it added or cut, from the build just made.
    const toolVolume = s.engineAsBuilt((e) => e.featureToolVolume(f.id));
    if (!isLast) await s.buildAsync(next.features, next);
    const problem = effectProblem(s, f, next, pre, post, toolVolume, notes);
    if (problem) refuse(`: ${problem}`);
  }
  s.throwIfCancelled();
  s.commit(next);
  return [...notes.map((n) => `Note: ${n}`), volumeChange(beforeVolumes, afterVolumes)!, ...partsReport(s)];
}

function context(s: Session, before: Feature[] | null, editing: boolean): SpecContext {
  const features = before ?? s.doc.features;
  const built = s.build(features);
  // Measured variables before it can be used by name too (as last measured).
  const measured = Object.fromEntries(Object.values(built.measured ?? {}).flatMap((v): [string, number][] => [[v.name, v.value], ...(v.angle ? ([[`°${v.name}`, 1]] as [string, number][]) : [])]));
  return { session: s, doc: s.doc, parts: built.parts, scope: { ...measured, ...s.scope() }, editing };
}

const featureLine = (f: Feature, doc: JuraCADDocument, errors: Record<string, string>, built?: Record<string, FollowedFrame>) =>
  `- ${f.name} [id ${f.id}]${f.suppressed ? " (suppressed)" : ""}: ${summarize(f, doc, built)}${errors[f.id] ? ` — PROBLEM: ${errors[f.id]}` : ""}`;

const SHAPES_SCHEMA = {
  type: "array",
  description: `The shapes to draw (in the sketch's own x, y, in mm). Shapes that touch are joined. Kinds:\n${SHAPE_HELP.join("\n")}`,
  items: {
    type: "object",
    properties: { type: { type: "string", enum: ["rectangle", "circle", "line", "arc", "slot", "polygon", "outline", "point"] } },
    required: ["type"],
    additionalProperties: true,
  },
};

const KIND_HELP: Record<FeatureKind, string> = {
  extrude: 'extrude: sketch (name; default the latest) — or face ({"part", "face"}: a flat face of a part, e.g. "top" or "F3", or a list of them; extruded itself, holes and all: out of the part for add/new, into it for remove), depth, end ("blind" default | "symmetric" | "through_all" (right through, both ways) | "up_to_face" with up_to_face, up_to_part | "up_to_vertex" with up_to_vertex: [x, y, z], a corner of up_to_part (default the latest part), followed as the part changes), flip (a "remove" cut on a face sketch goes into the part unless flip is given), second_depth (also extrude the other way), draft (°), areas ([[x,y],…] points inside the sketch areas to use; default every closed shape), more_sketches ([{"sketch": name, "areas": [[x,y],…]}, …]: areas of other sketches made with the same settings, as clicking them in the app does; null or [] for none), thin (a wall this thick along the sketch lines/arcs/circles — open or closed — instead of filling closed shapes; null to turn off), thin_other_side (thickness on the other side too, default 0), thin_centred (true: the thickness shared both sides), thin_flip (swap the sides; on a closed shape the first side is inside), operation',
  revolve: 'revolve: sketch, axis ("vertical" | "horizontal" — the sketch\'s axes through its origin — or {"from":[x,y],"to":[x,y]} naming a line drawn in the sketch), angle (° default 360), symmetric, second_angle (° the other way from the sketch too; angle + second_angle ≤ 360; 0 to turn off), flip, areas, more_sketches (spun round the same axis, which must lie in their planes), thin, thin_other_side, thin_centred, thin_flip (as extrude; the axis line is left out of the wall), operation',
  sweep: 'sweep: sketch (the closed shape, drawn on a plane across the start of the path), path (another sketch: the lines/arcs to follow — or a curve feature, e.g. a helix for a spring), or path_edges (part edges joined end to end, E-numbers) on path_part, twist (° turned along the whole path, default 0; whole turns — 360, 720… — on a closed loop), twist_turns (whole turns instead, e.g. 2) or twist_pitch (mm along the path per turn) — one of the three —, twist_opposite (true: the other way), keep_orientation (true: the shape doesn\'t turn with the path; no twist then), lock_direction (Onshape\'s Lock profile direction: the shape keeps the same angle to "x"/"y"/"z", {"part", "edge"}, {"part", "face"} — its normal — or {"connector"}; no twist then; the path mustn\'t run along it), lock_faces (Onshape\'s Lock profile faces: face choices of path_part — or {"part", "faces"} — the shape keeps the same angle to, e.g. a lip kept square to a box\'s sides; the path must be path_edges that are edges of those faces; no twist or scale then), scale (the size at the end of the path compared with the shape, e.g. 0.5; 1 at the shape, so a shape part way along a sketch path grows behind it), profile_face ({"part", "face"}: a flat face of a part as the shape instead of "sketch", holes and all), surface (true: a skin from the sketch\'s outlines, open ones too), areas, more_sketches (more shapes swept along the same path), thin, thin_other_side, thin_centred, thin_flip (as extrude: the profile curves made into a wall, then swept), operation',
  loft: 'loft (a smooth solid joining shapes on different planes, as Onshape\'s Loft): sections (in order: sketch names — each with one closed shape — or {"part": name, "face": "F3"} for a face of a part (a curved one too), or {"part": name, "edges": ["E1", …]} for part edges joined end to end), start_point / end_point ([x, y, z] mm: come to a point there — a cone or pyramid tip; null to take it off), start / end ("none" | "normal" — leave square to the shape | "tangent_to_profile" — flare out (or in) along the shape\'s own plane | "direction" — leave along start_direction / end_direction: "x" | "y" | "z" | {"part", "edge"} | {"part", "face"} | "rounded" — a point\'s tip made round, like a nose | "match_tangent" / "match_curvature" — carry on smoothly from the faces round a face section, or round the face a sketch section is drawn on), start_magnitude / end_magnitude (how far that reaches, default 1, at most 4), guide (a sketch with one curve, or a curve feature such as a fit spline, that touches every shape\'s outline: the loft is pulled out or in to follow it; or part edges {"part", "edges": ["E1", …], "continuity": "match_tangent"} — the loft leaves those edges carrying on the face beside them with no crease, the face it doesn\'t sit on, or the other with "other_face": true), guides (a list of such guide curves instead of "guide": the shapes are bent to pass through every one; shapes on planes that aren\'t parallel, or a path, may have guides too), connections (a list of connections, each a list of [x, y, z] mm points — one corner of each shape — that join along the loft: for shapes with different numbers of sides, or to set its twist; not with match_corners), path (a sketch with the curve the loft runs along, or a curve feature such as a helix), surface (true: a skin with no inside; sections may then be open part edges), thin / thin_other_side / thin_centred / thin_flip (a hollow wall of that thickness round each sketch shape, open at both ends), straight (true: straight sides between shapes), match_corners (true: line corners up by "turns" — one whole number per section, how many corners on its start is turned — when a loft twists), closed_loop (true: back round to the first shape, a ring), operation',
  hole: 'hole: sketch (whose points and circle centres mark the holes — draw it on the face the holes start from, with add_sketch "on_face"), size ("M2"…"M12") with fit ("clearance" default | "tapped"), or diameter for a custom hole; style ("simple" | "counterbore" | "countersink"), end ("through_all" default | "blind" with depth), flip. Custom holes may set counterbore_diameter/counterbore_depth/countersink_diameter/countersink_angle',
  fillet: "fillet: edges (see edge choices), radius, end_radius (optional, a radius growing along the edge), all_edges (true: every edge of the part, no edges needed), part (default the latest), variable (Onshape's Variable fillet: radius points on the picked edges, [{edge: E3, at: start | end | 0…1 (share of its length), radius: 2}]; ends without a point use radius; false or [] turns it off), variable_straight (true: straight between the points, else smooth). Fillets always follow on along edges that carry on smoothly (tangent); conic, curvature-continuous and part-way fillets aren't available",
  chamfer: "chamfer: edges, distance, and optionally second_distance or angle (°), flip_side, all_edges (equal chamfers only), part",
  shell: "shell: faces to leave open (empty list = hollow inside, closed), thickness, outside (walls grow outwards), part",
  linear_pattern: 'linear_pattern: what to repeat — one of features (names/ids of solid features such as an extrude cut or hole), parts (whole parts; each copy is a new part) or faces (face choices of one part, with "part": every face of a boss, pocket or hole on a flat face — a boss\'s copies are added, a pocket\'s or hole\'s cut); direction ("x"|"y"|"z"), count (including the original), spacing, flip, skip (copy numbers to leave out, the original is 1); for a grid also direction2, count2, spacing2, flip2',
  circular_pattern: 'circular_pattern: features, parts or faces (+ part) as for linear_pattern; axis ("x"|"y"|"z", default "z"), count, angle (° spread over, default 360), center ([x,y,z] a point on the axis), skip',
  mirror: 'mirror: features (to copy across), part (a whole part), or faces (face choices of "part": a boss, pocket or hole mirrored onto the same part); plane ("Top"|"Front"|"Right"), offset (moves the plane along its normal), join (whole part only: join the copy on)',
  boolean: 'boolean: op ("union"|"subtract"|"intersect"), parts, tools (subtract: the cutters), keep_tools',
  scale_part: 'scale_part (Onshape\'s Transform › Scale uniformly): part, scale (how many times bigger: 2 = twice the size, 0.5 = half; more than 0), about ("centre" default — the part\'s middle stays put | "origin" | [x, y, z] a point that stays put), copy (true: a scaled copy, the original kept). Works on any part, imported ones too (its holes scale with it)',
  composite_part: "composite_part: parts (two or more) grouped into one composite part — it acts as one part (picked, coloured, exported, put in assemblies as one) while they stay separate solids inside",
  box: "box: width (X), depth (Y), height (Z), x, y, z (its corner), operation",
  cylinder: "cylinder: diameter, height (Z), x, y, z (centre of its base), operation",
  sphere: "sphere: diameter, x, y, z (its centre), operation",
  plane: `plane (a construction plane to sketch on, mirror across or use in assemblies; Onshape's types): plane_type ("offset" default — from + distance; "angle" — from + angle + tilt_about "across"|"up"; "point" — through point, parallel to from; "point_normal" — through point, square to line; "line_angle" — through line, turned by angle from the upright plane holding it; "three_point" — through points (3); "curve_point" — square to line (an edge) at position 0…1 along it; "fit" — best fit through points (3 or more)), from ("Top"|"Front"|"Right" or a Plane / mate connector name), point, points, line, angle (°), distance, position, flip (turn it over). ${POINT_HELP} ${LINE_HELP} Points and lines on parts follow them when the design changes`,
  modify_fillet: 'modify_fillet (Onshape\'s Modify fillet — also works on imported or simplified parts): faces (the rounded faces of fillets, cylinder or ring pieces from list_faces), radius (the new radius), or remove: true (take the fillets off, putting the sharp edges back); propagate (default true: also the rounded faces of the same radius that carry on smoothly from them), part',
  move_face: 'move_face (Onshape\'s Move face): faces (of one part), move ("offset" default — each face straight out from itself by distance, or in with a minus distance; works on round faces too: a hole\'s wall offset -0.2 makes the hole 0.4 mm bigger across, a boss\'s wall +1 makes it 2 mm bigger | "translate" — faces moved by distance along direction (round faces — a hole\'s wall with its floor/countersink, a boss\'s wall and top — move as a whole hole or boss: filled where it was, made again where it goes): "x"|"y"|"z" or {"edge": "E3"} (a straight edge) or {"face": "F2"} (a flat face: square to it), with "part" | "rotate" — faces turned by angle (°) about axis (a hole or boss as a whole, about an axis square to the face it opens onto): "x"|"y"|"z" through the origin, or {"edge": "E3"} (a straight or round edge) or {"face": "F2"} (a round face\'s axis)), flip (the other way), part. The faces round them stretch to meet; a warning says where they can\'t',
  draft: 'draft (Onshape\'s Draft: tapers faces so a cast or a printed master pulls out of its mould): faces (side faces of one part, see list_faces), angle (°, under 45; + leans in towards the pull), draft_type ("neutral_plane" default — the faces pivot where they meet neutral, the part pulls out along its normal | "parting_line" — the part is split where the neutral plane runs through it and the faces above lean in going up, those below lean in going down: widest at the line, for a two-part mould), neutral ("Top" default | "Front" | "Right") with offset (mm along its normal, e.g. the parting line\'s height), pull_down (true: pull the other way; neutral plane only), tangent_propagation (default true for new drafts: faces running smoothly on from the picked ones — a filleted box\'s rounds and the sides beyond — are tapered too; a draft can\'t tilt a rounded top edge, so draft before rounding those), every_side_face (true: every face of the part running along the pull, so "faces" may be left out — give "part"), part',
  split_face: 'split_face (Onshape\'s Split, type Face: the part keeps its shape, the faces are divided so part of a face can be picked — e.g. Draft only the top half): faces (of one part), plane ("Top"|"Front"|"Right") with offset, or sketch (its lines and curves pushed straight through, square to the sketch), part',
  mate_connector: 'mate_connector (a point with its own X/Y/Z that belongs to a part: mate to it in assemblies with add_mate\'s "connector", sketch on it with add_sketch "plane", move parts by it): at (a point — see plane; or {"edge": "E3", "part": name}: an edge\'s middle with Z along it, a round edge\'s centre with Z along its axis; or {"face": "F2", "part": name}: a flat face\'s centre, Z out of it), or on_plane ("Top"|"Front"|"Right" or a Plane name: at its origin), spot ("start"|"end"|"middle" on an edge), owner (the part it belongs to; default the part it\'s on), flip_z, move ([x, y, z] mm along its own axes), turn ([x, y, z]° about its own axes)',
  curve: CURVE_HELP,
  measured_variable: MEASURED_HELP,
  wrap: 'wrap (Onshape\'s Wrap: flat shapes rolled exactly onto a round face, lengths kept round it — words or a logo round a rod, boss or inside a hole; onto a cone too (a lamp shade, a cup), unrolled exactly as a cone unrolls flat, up the drawing running up the slant): face (the round face to wrap onto — a cylinder or a cone, e.g. "F2") on part; sketch (its closed shapes — words too; default the latest) with areas ([[x,y],…] points inside the areas to use; default all), or faces (flat face choices of faces_part) instead; makes ("raised" default, by depth | "engraved", by depth | "marked" — the face split along the outlines | "surface" — a new surface part); depth (mm, default 1); a sketch on a plane along the rod lands where it\'s drawn over the rod (on the side the plane is on; a plane through the axis: the face\'s middle, or its front), any other sketch\'s origin where the face is nearest it, across running round the face and up along it — round / along (mm) move the shapes from there, turn (°) turns them, flip: true turns them over (mirrored). Refused when the shapes are wider than the way round, or deeper than the radius (on a cone: past its tip, or deeper than where it meets the middle)',
  frame: FRAME_HELP,
  trim_frame: TRIM_HELP,
  gusset: GUSSET_HELP,
  boundary_surface: 'boundary_surface (Onshape\'s Boundary surface — a new surface part through curves round its edges): u (two opposite sides) and optionally v (the two sides joining their ends; leave it out and straight lines join them), each a list of {"part": name, "edge": "E3", "match": "none"|"tangent"|"curvature", "other_face": true} (a part\'s edge; match = carry on the face beside it smoothly, or bending the same too; a solid\'s edge has a face each side — other_face uses the second, and the build note says which face was used), {"curve": name} (a curve feature) or {"sketch": name} (its curves, one run). At most two each way',
  ...SHEET_HELP,
  face_blend: 'face_blend (Onshape\'s Face blend — a rounded blend rolled between two sets of faces, as by a ball of that radius touching both): faces (side 1, of "part") and faces2 (side 2, of "part2", default the same part), radius, flip1 / flip2 (roll on the other side of that side\'s faces; the side is found by itself otherwise), trim (default true: surfaces are cut back and joined to it as one surface; faces of one solid that meet along an edge are rounded there like a fillet; false: the blend is a surface of its own). Works between planes, cylinders and other faces; refused plainly when a ball that size can\'t touch both',
};

/** A part (list_faces / list_edges), or with "assembly" and "instance", a copy of one as it sits in an assembly. */
function partOrInstance(s: Session, a: Obj) {
  if (a.instance !== undefined) {
    if (a.part !== undefined) throw new InputError('Give either "part" or "instance" (a copy in an assembly), not both.');
    return instanceFaces(s, a.assembly, a.instance);
  }
  if (a.assembly !== undefined) throw new InputError('With "assembly", say which copy: "instance", e.g. "Bracket <1>" (describe_assembly lists them).');
  return s.part(s.build().parts, a.part, "part");
}

export const TOOLS: ToolDef[] = [
  {
    name: "format_guide",
    title: "How JuraCAD designs work",
    description: "Read this first: JuraCAD's units, axes, planes, and how sketches, features and face/edge choices work.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: () => say(FORMAT_GUIDE),
  },
  {
    name: "live_status",
    title: "Live with JuraCAD?",
    description:
      "Is Claude connected live to the user's open JuraCAD tab (they click \"Connect to Claude\" in JuraCAD's top bar)? When connected, every tool works on the design open there and changes appear in it straight away; otherwise the tools work on Claude's own copy and save_design saves a file.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: (s, a) => {
      noExtras(a, [], "live_status");
      return say(s.live ? s.live.status().text : "Live: this copy of the extension has no live link; the tools work on Claude's own copy of the design.");
    },
  },
  {
    name: "new_design",
    title: "Start a new design",
    description: "Start a new, empty design (the current one is dropped, so save it first if it matters). When live, this replaces the design open in the user's JuraCAD tab (they can undo it there), so only do it when they ask.",
    destructive: true,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'The design\'s name, e.g. "Mounting bracket". Also the default file name.' },
        units: { type: "string", enum: ["mm", "in"], description: "Units the app shows (the tools always take millimetres unless you write e.g. \"1 in\"). Default mm." },
      },
      required: ["name"],
    },
    run: (s, a) => {
      noExtras(a, ["name", "units"], "new_design");
      const name = text(a.name, "name").slice(0, 80);
      const units = oneOf(a.units, ["mm", "in"] as const, "units", "mm");
      const doc = emptyDocument(name);
      if (units === "in") doc.units = "in";
      const wasUnsaved = s.unsaved;
      s.reset(doc, null);
      return say(`Started a new design, "${name}" (${units === "in" ? "shown in inches; sizes here are still millimetres unless written like \"1 in\"" : "millimetres"}).`, wasUnsaved && "(The previous design had unsaved changes; they were dropped.)", "Next: add_sketch, then add_feature.");
    },
  },
  {
    name: "add_sketch",
    title: "Draw a sketch",
    description:
      'Draw a 2D sketch on a plane ("Top" = XY, "Front" = XZ, "Right" = YZ, optionally moved by "offset" mm along its normal) or on a flat face of a part ("on_face": "top" = the outermost face facing +Z, likewise "bottom", "front", "back", "left", "right"; or "F3" from list_faces, or {"near":[x,y,z]}; with "part"). On a face the sketch origin is where the world origin lands on it and its axes are: top x=+X y=+Y; bottom x=−X y=+Y; front x=+X y=+Z; back x=−X y=+Z; right x=+Y y=+Z; left x=−Y y=+Z. Shapes are placed in the sketch\'s own x, y (mm) and dimensioned from its origin, so the sketch is fully defined and editable in the app. Then use add_feature (extrude, revolve, hole). ' +
      SHAPE_HELP.join("; "),
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'Optional name, e.g. "Base outline".' },
        plane: { type: "string", enum: ["Top", "Front", "Right"], description: "Default Top." },
        offset: { description: "Move the plane this far along its normal (mm). Top +10 = 10 mm up." },
        on_face: { description: 'Sketch on a flat face of a part instead: "top", "front"… or "F3" (see list_faces), or {"near":[x,y,z]}.' },
        part: { type: "string", description: "The part whose face it's on (default the latest part)." },
        shapes: SHAPES_SCHEMA,
      },
      required: ["shapes"],
    },
    run: async (s, a) => {
      const ctx = context(s, null, false);
      const f = createFeature(s.doc, "sketch");
      const r = applySketch(f, a, ctx);
      if (a.name !== undefined) f.name = text(a.name, "name").slice(0, 80);
      const report = await tryChange(s, addFeature(s.doc, f), f.id, "add the sketch");
      const free = r?.freedom ?? 0;
      return say(
        `Added ${f.name} [id ${f.id}] on ${planeLabel(f.sketch!.plane!)}: ${f.sketch!.data.curves.filter((c) => !c.construction).length} curves, ${f.sketch!.data.points.filter((p) => p.standalone).length} points.`,
        r && !r.dimensioned
          ? "It has too many points to dimension them all, so it isn't fully defined (fine for building; the app shows it in blue)."
          : free === 0
            ? "It's fully defined (every size and position is dimensioned)."
            : `It has ${free} way(s) still free to move (fine for building, but the app shows it in blue).`,
        `On this plane ${describePlane(followedSketch(f, s.build().links ?? {})?.plane ?? f.sketch!.plane!)}.`,
        ...report,
      );
    },
  },
  {
    name: "add_feature",
    title: "Add a feature",
    description:
      `Add a feature to the design (built in order after the existing ones). "type" is one of ${Object.keys(FEATURE_KINDS).join(", ")}. "name" is optional. Settings by type:\n${Object.values(KIND_HELP).join("\n")}\n` +
      `merge_with (extrude, revolve, sweep, loft with operation add/remove/intersect, hole, and linear_pattern/circular_pattern/mirror of features — Onshape's Merge scope): a list of part names; only those parts are joined (add — a piece touching none of them becomes a new part), cut (remove, hole) or intersected, the rest left alone. Leave it out (or "all") for every part it reaches, the usual.\n` +
      `Edge choices: ${PICK_HELP.edges}\nFace choices: ${PICK_HELP.faces}\nIf the feature fails to build, nothing is added and the reason is given.`,
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: Object.keys(FEATURE_KINDS) },
        name: { type: "string" },
        operation: { type: "string", enum: ["new", "add", "remove", "intersect"] },
      },
      required: ["type"],
      additionalProperties: true,
    },
    run: async (s, a) => {
      const kind = oneOf(a.type, Object.keys(FEATURE_KINDS) as FeatureKind[], "type");
      const ctx = context(s, null, false);
      const f = createFeature(s.doc, FEATURE_KINDS[kind], undefined);
      if ((kind === "box" || kind === "cylinder" || kind === "sphere") && a.operation === undefined) {
        f.operation = s.build().parts.some((p) => !p.surface) ? "add" : "new";
      }
      applyFeature(f, kind, a, ctx);
      const report = await tryChange(s, addFeature(s.doc, f), f.id, `add the ${kind.replace("_", " ")}`);
      const value = f.type === "variable" ? s.build().measured?.[f.id] : undefined;
      return say(`Added ${f.name} [id ${f.id}]: ${summarize(f, s.doc, s.build().followed)}.${value ? ` It measures ${value.value}${value.angle ? "°" : " mm"} now.` : ""}`, ...report);
    },
  },
  {
    name: "edit_feature",
    title: "Change a feature",
    description:
      'Change settings of an existing feature, given by "feature" (its name or id). Pass only what changes, using the same settings as add_feature (or, for a sketch, add_sketch: a new "shapes" list replaces the drawing; "plane"/"on_face" move it). Also "name" to rename it and "suppressed": true/false to switch it off/on. An import made in the app takes \"scale\" (2 = twice the size) and \"units\" (\"file\" = as the file says, or \"mm\" | \"cm\" | \"m\" | \"in\" | \"ft\": what the numbers in the file are taken to be). Faces and edges are chosen on the part as it is just before this feature. If the change would break the design, nothing changes and the reason is given.',
    inputSchema: {
      type: "object",
      properties: { feature: { type: "string", description: "Name or id, e.g. \"Extrude 1\"." }, name: { type: "string" }, suppressed: { type: "boolean" } },
      required: ["feature"],
      additionalProperties: true,
    },
    run: async (s, a) => {
      const old = s.feature(a.feature, "feature");
      const at = s.doc.features.indexOf(old);
      const ctx = context(s, s.doc.features.slice(0, at), true);
      const f: Feature = structuredClone(old);
      if (f.type === "sketch") {
        applySketch(f, a, ctx);
        if (a.name !== undefined) f.name = text(a.name, "name").slice(0, 80);
        if (a.suppressed !== undefined) f.suppressed = !!a.suppressed;
      } else {
        const kind = KIND_OF[f.type];
        if (f.type === "import") {
          // An import (made in the app): its Scale and File units can be changed here.
          noExtras(a, ["feature", "name", "suppressed", "scale", "units"], `edit_feature (${old.name} is an import, made in the app; only these can be changed here)`);
          if (a.name !== undefined) f.name = text(a.name, "name").slice(0, 80);
          if (a.suppressed !== undefined) f.suppressed = !!a.suppressed;
          if (a.scale !== undefined) f.params = { ...f.params, scale: amount(a.scale, "scale", s.scope(), { positive: true, unit: "" }).text };
          if (a.units !== undefined) {
            const u = oneOf(a.units, ["file", "mm", "cm", "m", "in", "ft"] as const, "units");
            if (u === "file") delete f.importUnits;
            else f.importUnits = u;
          }
        } else if (!kind) {
          const allowed = ["feature", "name", "suppressed"];
          noExtras(a, allowed, `edit_feature (${old.name} is a ${old.type}, made in the app; only these can be changed here)`);
          if (a.name !== undefined) f.name = text(a.name, "name").slice(0, 80);
          if (a.suppressed !== undefined) f.suppressed = !!a.suppressed;
        } else applyFeature(f, kind, a, ctx);
      }
      if (JSON.stringify(f) === JSON.stringify(old)) return say(`${old.name} already has those settings; nothing changed.`);
      // A measured variable renamed: the features using it follow (as in the app).
      const replaced = replaceFeature(s.doc, f);
      const from = old.measured?.name;
      const to = f.measured?.name;
      const next = from && to && from !== to ? { ...replaced, features: renameInFeatures(replaced.features, from, to) } : replaced;
      const report = await tryChange(s, next, f.id, `change ${old.name}`);
      // Sketches on faces stay where the face was when they were drawn (as in the app).
      const onFaces = s.doc.features.slice(at + 1).filter((x) => x.type === "sketch" && x.sketch?.plane?.kind === "face" && !x.sketch.plane.planeRef && / face of /.test(x.sketch.plane.label));
      return say(
        `Changed ${f.name}: ${summarize(f, s.doc, s.build().followed)}.`,
        f.type === "sketch" && f.sketch?.plane && `On its plane ${describePlane(followedSketch(f, s.build().links ?? {})?.plane ?? f.sketch.plane)}.`,
        onFaces.length > 0 && f.type !== "sketch" && `Note: ${onFaces.map((x) => x.name).join(", ")} ${onFaces.length > 1 ? "are" : "is"} drawn where a face was. If this change moved that face, put the sketch back on it with edit_feature {"feature": "<sketch>", "on_face": …}.`,
        ...report,
      );
    },
  },
  {
    name: "delete_feature",
    title: "Delete a feature",
    description:
      'Delete a feature (by name or id). Refused, with the reason, if later features depend on it — unless `with_dependents` is true, which (like Onshape\'s Delete) also deletes every later feature that uses it, directly or through another (an extrude of a deleted sketch, a fillet on its edges, a sketch on its face, a pattern of it…), in one undo step. Features that only lose some of what they use (a fillet with edges on two parts) are kept and named.',
    inputSchema: {
      type: "object",
      properties: {
        feature: { type: "string" },
        with_dependents: { type: "boolean", description: "Also delete every later feature that uses it (default false)." },
      },
      required: ["feature"],
    },
    run: async (s, a) => {
      noExtras(a, ["feature", "with_dependents"], "delete_feature");
      const f = s.feature(a.feature, "feature");
      const withDependents = bool(a.with_dependents, "with_dependents");
      const studio = s.outer?.studio ?? firstStudioId(s.doc);
      const plan = deletePlan(s.wholeDoc(), studio, [f.id]);
      const name = (id: string) => s.doc.features.find((x) => x.id === id)?.name ?? id;
      const users = plan.dependents.map(name);
      if (users.length && !withDependents)
        throw new InputError(
          `${f.name} is used by ${listNames(users)}. Delete ${users.length > 1 ? "those" : "that"} first (or change ${users.length > 1 ? "them" : "it"} to use something else), or delete them all with {"feature": ${JSON.stringify(f.name)}, "with_dependents": true}. Nothing was changed.`,
        );
      const report = await tryChange(s, deleteFeatures(s.doc, plan.going, withDependents), null, `delete ${f.name}${users.length ? ` and ${users.length} feature${users.length > 1 ? "s" : ""} using it` : ""}`);
      const outside = outsideLines(plan.outside);
      return say(
        users.length ? `Deleted ${f.name} and the ${users.length === 1 ? "feature" : `${users.length} features`} that used it: ${listNames(users)}.` : `Deleted ${f.name}.`,
        withDependents && plan.partial.length > 0 && `Kept, with what they used from it taken out: ${plan.partial.map((p) => `${p.name} (lost ${p.loses.join(", ")})`).join("; ")}.`,
        outside.length > 0 && `Used elsewhere (left as they are, showing the missing parts): ${outside.join(" ")}`,
        ...report,
      );
    },
  },
  {
    name: "undo",
    title: "Undo",
    description: "Undo your last change to the design (one step each time). When live, only your own changes since the user last edited in JuraCAD can be undone here; the user can undo anything in the app.",
    inputSchema: { type: "object", properties: {} },
    run: (s) => {
      const undone = s.doc;
      if (s.undo()) {
        const what = describeChange("undo_step", s.doc, undone, false).replace(/^Claude: /, "");
        return say(`Undone — took back: ${what}. The design is back as it was before that change.`, ...partsReport(s));
      }
      if (s.live?.status().connected) return say("There's nothing of yours to undo since the user last changed the design in JuraCAD. (They can undo anything there with Undo, Ctrl+Z / ⌘Z.)");
      return say("There's nothing to undo.");
    },
  },
  {
    name: "set_variables",
    title: "Set variables",
    description:
      'Create or change named sizes (variables), e.g. [{"name":"thickness","value":"3"}]. Use them in any size as text, e.g. "thickness * 2". Changing one updates everything that uses it. Values may use earlier variables.',
    inputSchema: {
      type: "object",
      properties: { variables: { type: "array", items: { type: "object", properties: { name: { type: "string" }, value: {} }, required: ["name", "value"] } } },
      required: ["variables"],
    },
    run: async (s, a) => {
      noExtras(a, ["variables"], "set_variables");
      const vars: Variable[] = [...(s.doc.variables ?? [])];
      list(a.variables, "variables").forEach((raw, i) => {
        const o = object(raw, `variables[${i}]`);
        noExtras(o, ["name", "value"], `variables[${i}]`);
        const name = text(o.name, `variables[${i}].name`);
        const value = typeof o.value === "number" ? String(o.value) : text(o.value, `variables[${i}].value`);
        const at = vars.findIndex((v) => v.name === name);
        if (at >= 0) vars[at] = { ...vars[at], value };
        else {
          const bad = checkName(name, vars.map((v) => v.name));
          if (bad) throw new InputError(`variables[${i}].name "${name}": ${bad}.`);
          vars.push({ id: newId("v"), name, value });
        }
      });
      const { errors, values: worked } = resolveVariables(vars);
      const huge = vars.filter((v) => worked[v.name] !== undefined && Math.abs(worked[v.name]) > MAX_LENGTH);
      if (huge.length) throw new InputError(`${huge.map((v) => `${v.name} would be ${r2(worked[v.name])}`).join("; ")} — too big. Sizes are in millimetres and can be at most ${MAX_LENGTH} mm (10 m). Nothing was changed.`);
      const bad = Object.entries(errors).map(([id, e]) => `${vars.find((v) => v.id === id)?.name}: ${e}`);
      if (bad.length) throw new InputError(`Those variables don't work out: ${bad.join("; ")}. Nothing was changed.`);
      const next = applyVariables(s.doc, vars);
      const report = await tryChange(s, next, null, "change the variables");
      const values = resolveVariables(vars).values;
      return say(`Variables: ${vars.map((v) => `${v.name} = ${v.value}${String(values[v.name]) !== v.value ? ` (${r2(values[v.name])})` : ""}`).join(", ")}.`, ...report);
    },
  },
  {
    name: "rename_part",
    title: "Name a part",
    description: 'Give a part a name (shown in the app and in exported files), e.g. {"part":"Part 1","name":"Bracket"}.',
    inputSchema: { type: "object", properties: { part: { type: "string" }, name: { type: "string" } }, required: ["name"] },
    run: (s, a) => {
      noExtras(a, ["part", "name"], "rename_part");
      const p = s.part(s.build().parts, a.part, "part");
      const name = text(a.name, "name");
      s.commit(renamePart(s.doc, p.id, p.name, name));
      return say(`${p.name} is now called "${name}".`);
    },
  },
  {
    name: "simplify_part",
    title: "Tidy a part into real faces",
    description:
      'For a part made of triangles (an imported STL, or a STEP file made from a mesh) or one whose faces are split into pieces: finds its real flat faces, holes, fillets, cones and balls, so they can be picked, filleted and measured (a hole then measures its true diameter). Adds a "Simplify part" feature and says what it found, e.g. "4,812 faces → 38 faces: 22 flat, 12 round (holes Ø5, Ø8, rounded edges R2), 4 left as mesh". {"part":"Part 1","level":"normal"}; leave out "part" for the latest part. "level": "fine" (the triangles\' corners within 0.01 mm of a face), "normal" (0.05 mm, the default) or "coarse" (0.2 mm, for rough files); very detailed meshes (over 50,000 triangles) and organic shapes are left as they are. Shapes it can\'t fit stay as small flat pieces; the part stays a sound solid.',
    inputSchema: {
      type: "object",
      properties: {
        part: { type: "string", description: "The part's name; leave it out for the latest part." },
        level: { type: "string", enum: [...SIMPLIFY_LEVELS] },
      },
    },
    run: async (s, a) => {
      noExtras(a, ["part", "level"], "simplify_part");
      const p = s.part(s.build().parts, a.part, "part");
      const level = a.level === undefined ? "normal" : oneOf(a.level, SIMPLIFY_LEVELS, "level");
      const f: Feature = { ...createFeature(s.doc, "simplify"), simplifyParts: [p.id], simplify: level };
      const report = await tryChange(s, addFeature(s.doc, f), f.id, `simplify ${p.name}`);
      const note = s.build().notes?.[f.id];
      return say(`${f.name} (${p.name}): ${note ?? "done."}`, ...report);
    },
  },
  {
    name: "set_appearance",
    title: "Colour and finish of a part",
    description: `Choose how a part looks in the app and in pictures: its colour (a hex colour like "#d64545", or one of ${PART_COLOURS.map((c) => c.name.replace(/ \(default\)$/, "")).join(", ")}; "default" = the usual grey) and/or its finish (${FINISHES.map((f) => `${f.id} = ${f.label}`).join(", ")}; "default" = matte). E.g. {"part":"Part 1","colour":"red","finish":"glossy"}; leave out "part" for the latest part. Colours (and see-through for "clear") go into STEP and 3MF exports; drawings stay line drawings. A grey part given wood or metal also gets a colour that suits it. With "faces" (as list_faces numbers them: ["F3", "top"]) only those faces get the colour ("default" = back to the part's own colour), for multi-colour prints: a 3MF of a part with coloured faces is painted for Bambu Studio, one filament per colour.`,
    inputSchema: {
      type: "object",
      properties: {
        part: { type: "string", description: "The part's name; leave it out for the latest part." },
        colour: { type: "string" },
        finish: { type: "string", description: `A finish's id or name (${FINISHES.map((f) => `"${f.id}" or "${f.label}"`).join(", ")}), or "default".` },
        faces: { type: "array", items: {}, description: `Colour just these faces of the part (with "colour"; not with "finish"). ${PICK_HELP.faces}` },
      },
    },
    run: (s, a) => {
      noExtras(a, ["part", "colour", "finish", "faces"], "set_appearance");
      if (a.colour === undefined && a.finish === undefined && a.faces === undefined) throw new InputError('set_appearance: give a "colour", a "finish", or both.');
      const p = s.part(s.build().parts, a.part, "part");
      let doc = s.doc;
      if (a.faces !== undefined) {
        if (!Array.isArray(a.faces) || !a.faces.length) throw new InputError('faces: give a list of faces, e.g. ["F3", "top"] (list_faces shows them).');
        if (a.finish !== undefined) throw new InputError('set_appearance: a finish is for the whole part — leave out "finish" when colouring faces.');
        if (a.colour === undefined) throw new InputError('set_appearance: give the faces a "colour" (or "default" to give them back the part\'s own colour).');
        const c = colourFromWords(text(a.colour, "colour"));
        if (c === undefined) throw new InputError(`colour: "${String(a.colour)}" isn't a colour I know. Use a hex colour like "#3d7fd9", or one of ${PART_COLOURS.map((x) => x.name.replace(/ \(default\)$/, "")).join(", ")}, or "default".`);
        const indices = pickFaces(p, a.faces, "faces").map((f) => p.faceRefs.indexOf(f.ref as FaceRef)).filter((i) => i >= 0);
        doc = setFaceColoursIn(doc, p.id, indices, c, p);
        if (JSON.stringify(doc.faceAppearance ?? null) === JSON.stringify(s.doc.faceAppearance ?? null)) return say(`Those faces of ${p.name} already look like that.`);
        s.commit(doc);
        const n = facesColoured(doc.faceAppearance?.[p.id], p).colours.size;
        const what = indices.length === 1 ? "1 face" : `${indices.length} faces`;
        return say(`${p.name}: ${what} ${c ? `coloured ${c}` : "back to the part's own colour"} (${n ? faceColourWords(n) : "no face colours"} on it now).`);
      }
      if (a.colour !== undefined) {
        const c = colourFromWords(text(a.colour, "colour"));
        if (c === undefined) throw new InputError(`colour: "${String(a.colour)}" isn't a colour I know. Use a hex colour like "#3d7fd9", or one of ${PART_COLOURS.map((x) => x.name.replace(/ \(default\)$/, "")).join(", ")}, or "default".`);
        doc = setColourIn(doc, p.id, c);
      }
      if (a.finish !== undefined) {
        const word = text(a.finish, "finish");
        const f = word.trim().toLowerCase() === "default" ? null : finishFromWords(word);
        if (f === undefined) throw new InputError(`finish: "${word}" isn't a finish. Use one of ${FINISHES.map((x) => x.id).join(", ")}, or "default".`);
        doc = chooseFinish(doc, [p.id], f);
      }
      const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
      // Nothing changes: no undo step.
      if (same(doc.appearance?.[p.id], s.doc.appearance?.[p.id]) && same(doc.finishes?.[p.id], s.doc.finishes?.[p.id])) return say(`${p.name} already looks like that.`);
      s.commit(doc);
      const colour = doc.appearance?.[p.id] ?? "the usual grey";
      return say(`${p.name}: ${colour}, ${finishOf(doc.finishes?.[p.id]).label.toLowerCase()}.`);
    },
  },
  {
    name: "describe_design",
    title: "Describe the design",
    description: "The design as it is now (when live, the one open in the user's JuraCAD tab): every feature (with ids and any problems in plain English), the variables, and each part's volume, size, position, face and edge counts, and whether it's a sound, closed solid.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: (s) => {
      const b = s.build();
      const doc = s.doc;
      const checks = b.parts.length ? s.withEngine((e) => e.check("coarse")) : { parts: [], overlaps: [] };
      const live = s.live?.status();
      const lines = [
        live?.connected
          ? `Design "${doc.name}", open live in the user's JuraCAD tab (the Part Studio on show there).`
          : `Design "${doc.name}"${s.file ? `, file ${s.file}` : ", not saved yet"}${s.unsaved && s.file ? " (unsaved changes)" : ""}.`,
        doc.variables?.length ? `Variables: ${doc.variables.map((v) => `${v.name} = ${v.value}`).join(", ")}.` : null,
        doc.features.length ? `Features, in build order:\n${doc.features.map((f) => featureLine(f, doc, b.errors, b.followed)).join("\n")}` : "No features yet.",
        (s.outer ? s.outer.doc.partStudios?.length : doc.partStudios?.length) ? `(The design also has ${s.outer ? `${s.outer.doc.partStudios!.length + 1} Part Studios in all; these tools work on the one on show and leave the others` : `${doc.partStudios!.length} more Part Studio(s), which these tools leave`} as they are.)` : null,
        b.parts.length ? "Parts:" : "No parts yet.",
        ...b.parts.map((p) => {
          const c = checks.parts.find((x) => x.partId === p.id);
          const sound = c ? (c.geometryValid === false ? "INVALID geometry" : c.surface ? "a surface (no inside)" : c.mesh.watertight ? `valid closed solid${c.mesh.pieces > 1 ? `, but in ${c.mesh.pieces} separate pieces` : ""}` : "NOT closed (has gaps)") : "";
          return `- ${partLine(p)}; ${sound}${c?.thinnest ? `; thinnest wall about ${r2(c.thinnest.thickness)} mm` : ""}${p.flat ? `; ${sheetLine(p.flat)}` : ""}`;
        }),
        checks.overlaps?.length ? `Overlapping parts: ${checks.overlaps.map((o) => `${o.a} and ${o.b} (${r1(o.volume)} mm³)`).join("; ")}.` : null,
        doc.assemblies?.length ? `Assemblies: ${doc.assemblies.map((x) => `"${x.name}" (${x.instances.length} copies, ${(x.mates ?? []).length} mates)`).join(", ")} — describe_assembly for more.` : null,
        doc.drawings?.length ? `Drawings: ${doc.drawings.map((x) => `"${x.name}"`).join(", ")} — describe_drawing for more.` : null,
        Object.keys(b.errors).length ? `Problems:\n${problems(s, b.errors).join("\n")}` : "No problems.",
      ];
      return say(...lines);
    },
  },
  {
    name: "list_faces",
    title: "List a part's faces",
    description: 'Every face of a part, numbered F1, F2… with its kind, which way it faces, centre and area — to choose faces for sketches, shells and extrudes. Numbers change when the part changes. With "assembly" and "instance" (a copy\'s name): that copy\'s faces where it sits in the assembly (same numbers as its part), to choose faces for add_mate.',
    inputSchema: {
      type: "object",
      properties: {
        part: { type: "string", description: "Default the latest part." },
        assembly: { type: "string", description: "With instance: a copy's faces as it sits in this assembly (for add_mate)." },
        instance: { type: "string", description: 'A copy in the assembly, e.g. "Bracket <1>".' },
      },
    },
    readOnly: true,
    run: (s, a) => {
      noExtras(a, ["part", "assembly", "instance"], "list_faces");
      const p = partOrInstance(s, a);
      return say(`${p.name} has ${p.faceRefs.length} faces:`, ...faceList(p).map(describeFace));
    },
  },
  {
    name: "list_edges",
    title: "List a part's edges",
    description: 'Every edge of a part, numbered E1, E2… with its kind, ends and length — to choose edges for fillets and chamfers. Optionally only those along an axis ("along": "x"|"y"|"z") or round ones ("along": "round"). Numbers change when the part changes. With "assembly" and "instance": that copy\'s edges where it sits in the assembly, for add_mate. "corners": true lists the part\'s corners instead (where edges meet), for points given as {"vertex": [x, y, z]} and extrudes "up_to_vertex".',
    inputSchema: {
      type: "object",
      properties: { part: { type: "string" }, along: { type: "string", enum: ["x", "y", "z", "round"] }, corners: { type: "boolean" }, assembly: { type: "string" }, instance: { type: "string", description: "A copy in an assembly: its edges as it sits there." } },
    },
    readOnly: true,
    run: (s, a) => {
      noExtras(a, ["part", "along", "corners", "assembly", "instance"], "list_edges");
      const p = partOrInstance(s, a);
      if (a.corners === true) {
        const corners = cornersOf(p);
        const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
        return say(`${p.name} has ${corners.length} corners:`, ...corners.slice(0, 300).map((c, i) => `V${i + 1}: (${c.p.map(r2).join(", ")}), where ${c.dirs?.length ?? 0} edges meet`), corners.length > 300 && `…and ${corners.length - 300} more.`);
      }
      const along = a.along === undefined ? null : oneOf(a.along, ["x", "y", "z", "round"] as const, "along");
      const edges = edgeList(p).filter((e) => {
        if (!along) return true;
        if (along === "round") return e.kind === "circle" || e.kind === "arc";
        if (e.kind !== "straight") return false;
        const k = "xyz".indexOf(along);
        const d = [0, 1, 2].map((i) => e.ref.b[i] - e.ref.a[i]);
        return Math.abs(d[k]) / (Math.hypot(...d) || 1) > 0.999;
      });
      const shown = edges.slice(0, 300);
      return say(`${p.name} has ${p.edgeRefs.length} edges${along ? `; ${edges.length} ${along === "round" ? "round" : `along ${along.toUpperCase()}`}` : ""}:`, ...shown.map(describeEdge), edges.length > shown.length && `…and ${edges.length - shown.length} more.`);
    },
  },
  {
    name: "get_views",
    title: "Look at the part",
    description: `A picture (PNG) of the parts from several directions, shaded with edges, to check the shape. Views: ${RENDER_VIEWS.join(", ")} (default iso, top, front, right). Each view has small X (red), Y (green), Z (blue) arrows. With "assembly": that assembly, each copy where its mates put it (spread apart if its exploded view is on), in different colours. For a drawing, use view_drawing.`,
    inputSchema: {
      type: "object",
      properties: {
        views: { type: "array", items: { type: "string", enum: [...RENDER_VIEWS] } },
        part: { type: "string", description: "Only this part (default all)." },
        assembly: { type: "string", description: "Look at this assembly instead." },
        size: { type: "number", description: "Pixels per view, 200–600 (default 360)." },
      },
    },
    readOnly: true,
    run: (s, a) => {
      noExtras(a, ["views", "part", "assembly", "size"], "get_views");
      const views = (a.views === undefined ? ["iso", "top", "front", "right"] : list(a.views, "views")).map((v, i) => oneOf(v, RENDER_VIEWS, `views[${i}]`)) as RenderView[];
      if (views.length > 6) throw new InputError("Ask for at most 6 views at a time.");
      const size = a.size === undefined ? 360 : Math.round(Number(a.size));
      if (!(size >= 200 && size <= 600)) throw new InputError("size must be between 200 and 600 pixels.");
      if (a.assembly !== undefined) {
        if (a.part !== undefined) throw new InputError('Give either "part" or "assembly", not both.');
        return assemblyViews(s, a.assembly, views, size);
      }
      const b = s.build();
      if (!b.parts.length) throw new InputError("There's nothing to look at yet: no parts. Add a sketch and extrude it first.");
      const parts = a.part !== undefined ? [s.part(b.parts, a.part, "part")] : b.parts;
      const colours: [number, number, number][] = [[176, 196, 222], [222, 190, 150], [170, 210, 170], [215, 170, 200]];
      const img = renderViews(parts.map((p, i) => ({ vertices: p.vertices, triangles: p.triangles, lines: p.lines, colour: colours[i % colours.length] })), views, size);
      return {
        content: [
          { type: "image", data: Buffer.from(img.png).toString("base64"), mimeType: "image/png" },
          { type: "text", text: `Views: ${img.layout}. All views share one scale; exact sizes are in describe_design. ${parts.map((p) => p.name).join(", ")}.` },
        ],
      };
    },
  },
  {
    name: "list_designs",
    title: "List saved designs",
    description: "The .juracad designs in the JuraCAD folder (newest first).",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    run: (s) => {
      const folder = needFolder(s);
      const files = folder.list([FILE_EXTENSION, OLD_FILE_EXTENSION]);
      return say(`Folder: ${folder.root}`, files.length ? files.map((f) => `- ${f.name} (${Math.max(1, Math.round(f.bytes / 1024))} KB, ${f.modified.toISOString().slice(0, 16).replace("T", " ")})`).join("\n") : "No designs saved there yet.");
    },
  },
  {
    name: "save_design",
    title: "Save the design",
    description: 'Save the design as a .juracad file in the JuraCAD folder (the owner opens it in JuraCAD with Open). "filename" defaults to the design\'s name. An existing file other than the one this design came from is only replaced with "overwrite": true. When connected live to the user\'s JuraCAD tab, the file has the design only, not the versions the user saved in JuraCAD (those stay there, and in the files they save themselves).',
    destructive: true,
    inputSchema: { type: "object", properties: { filename: { type: "string" }, overwrite: { type: "boolean" } } },
    run: (s, a) => {
      noExtras(a, ["filename", "overwrite"], "save_design");
      const folder = needFolder(s);
      const name = a.filename === undefined ? fileNameFor(s.doc.name) : text(a.filename, "filename");
      const path = folder.pathFor(name, [FILE_EXTENSION], "file");
      if (folder.exists(path) && path !== s.file && a.overwrite !== true) {
        throw new InputError(`There's already a file called "${path.split(/[\\/]/).pop()}" in ${folder.root}. Choose another filename, or pass "overwrite": true to replace it.`);
      }
      const b = s.build();
      // When live, the whole design open in JuraCAD (every Part Studio), not just the one worked on.
      writeOut(s, path, serializeDocument(s.wholeDoc()));
      s.file = path;
      s.saved = s.doc;
      const errs = Object.keys(b.errors).length;
      return say(`Saved to ${path}.`, errs ? `Note: ${errs} feature(s) have problems (see describe_design); they're saved as they are and show in red in the app.` : null, "Open it in JuraCAD (https://gm7dha.github.io/JuraCAD/) with Open in the top bar; every feature and dimension can be changed there.");
    },
  },
  {
    name: "open_design",
    title: "Open a design",
    description: "Open a .juracad (or older .partsmith) design from the JuraCAD folder, to look at or change it. The current design is replaced (save it first if it matters). When live, it opens in the user's JuraCAD tab, replacing what's there (they can undo it).",
    destructive: true,
    inputSchema: { type: "object", properties: { filename: { type: "string" } }, required: ["filename"] },
    run: (s, a) => {
      noExtras(a, ["filename"], "open_design");
      const folder = needFolder(s);
      const raw = text(a.filename, "filename");
      let path = folder.pathFor(raw, [FILE_EXTENSION, OLD_FILE_EXTENSION], "file");
      if (!folder.exists(path) && !/\.(juracad|partsmith)$/i.test(raw)) {
        const old = folder.pathFor(raw, [OLD_FILE_EXTENSION], "file");
        if (folder.exists(old)) path = old;
      }
      const name = path.split(/[\\/]/).pop()!;
      const r = readDocumentFile(folder.read(path), name);
      if (!r.ok) throw new InputError(r.error);
      if (!r.doc.name) r.doc.name = nameFromFileName(name);
      s.reset(r.doc, path);
      const b = s.build();
      return say(`Opened ${name}: "${r.doc.name}", ${r.doc.features.length} features.`, `Features:\n${r.doc.features.map((f) => featureLine(f, r.doc, b.errors, b.followed)).join("\n") || "(none)"}`, ...partsReport(s));
    },
  },
  {
    name: "export_model",
    title: "Export for printing or making",
    description:
      'Export to the JuraCAD folder: "stl" or "3mf" for 3D printing, "step" (exact shapes) for other CAD programs and manufacturers, "obj" (writes a .obj and its .mtl colour file beside it) or "glb" (glTF binary: colours and finishes as PBR materials) for 3D programs, web viewers and rendering. By default the parts of the Part Studio; optionally only one "part". With "assembly" (its name), the assembly\'s parts instead, each where its mates put it (one body per copy, named after the copy).',
    destructive: true,
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["stl", "3mf", "step", "obj", "glb"] },
        filename: { type: "string" },
        part: { type: "string" },
        assembly: { type: "string", description: "Export this assembly instead (its name, e.g. \"Assembly 1\")." },
        overwrite: { type: "boolean" },
      },
      required: ["format"],
    },
    run: async (s, a) => {
      noExtras(a, ["format", "filename", "part", "assembly", "overwrite"], "export_model");
      const folder = needFolder(s);
      const format = oneOf(a.format, ["stl", "3mf", "step", "obj", "glb"] as const, "format");
      const ext = format === "step" ? ".step" : `.${format}`;
      /** An OBJ's .mtl goes beside it, with the same name. */
      const mtlPathOf = (path: string) => path.replace(/\.obj$/i, "") + ".mtl";
      const mtlNameOf = (path: string) => mtlPathOf(path).split(/[\\/]/).pop()!;
      if (a.assembly !== undefined) {
        if (a.part !== undefined) throw new InputError('Give either "part" or "assembly", not both.');
        const asm = findAssembly(s, a.assembly);
        const path = folder.pathFor(a.filename === undefined ? fileNameFor(`${s.doc.name} ${asm.name}`) : text(a.filename, "filename"), [ext], "file");
        checkFree(s, path, a.overwrite);
        if (format === "obj") checkFree(s, mtlPathOf(path), a.overwrite);
        const { bytes, count, notes, mtl } = await exportAssemblyBytes(s, asm, format, format === "obj" ? mtlNameOf(path) : undefined);
        writeOut(s, path, bytes);
        if (mtl) writeOut(s, mtlPathOf(path), mtl);
        return say(`Exported ${asm.name} (${count} part${count === 1 ? "" : "s"}, each in its place) to ${path} (${Math.max(1, Math.round(bytes.length / 1024))} KB).`, ...notes);
      }
      const b = s.build();
      if (!b.parts.length) throw new InputError("There's nothing to export yet: no parts.");
      const ids = a.part !== undefined ? [s.part(b.parts, a.part, "part").id] : [];
      const path = folder.pathFor(a.filename === undefined ? fileNameFor(s.doc.name) : text(a.filename, "filename"), [ext], "file");
      checkFree(s, path, a.overwrite);
      if (format === "obj") checkFree(s, mtlPathOf(path), a.overwrite);
      await s.checkpoint();
      let mtl = null as Uint8Array | null;
      const bytes = await s.withEngine(async (e) => {
        if (format === "stl") return new Uint8Array(e.exportStl(ids, "normal").stl);
        if (format === "obj") {
          const r = e.exportObj(ids, "normal", s.doc.name, mtlNameOf(path), exportColours(s.doc), s.doc.finishes ?? {}, undefined, faceColoursForExport(s.doc));
          mtl = new TextEncoder().encode(r.mtl);
          return new TextEncoder().encode(r.obj);
        }
        if (format === "glb") return new Uint8Array(e.exportGlb(ids, "normal", s.doc.name, exportColours(s.doc), s.doc.finishes ?? {}, undefined, faceColoursForExport(s.doc)).data);
        if (format === "3mf") return new Uint8Array(e.export3mf(ids, "normal", s.doc.name, exportColours(s.doc), undefined, faceColoursForExport(s.doc)).data);
        return new Uint8Array((await e.exportStep(ids, exportColours(s.doc), undefined, undefined, faceColoursForExport(s.doc))).step);
      });
      writeOut(s, path, bytes);
      if (mtl) writeOut(s, mtlPathOf(path), mtl);
      return say(`Exported ${ids.length ? "the part" : `${b.parts.length} part(s)`} to ${path} (${Math.max(1, Math.round(bytes.length / 1024))} KB)${mtl ? `, with its colours in ${mtlPathOf(path)}` : ""}.`);
    },
  },
  ...LASER_TOOLS,
  ...FRAME_TOOLS,
  ...ASSEMBLY_TOOLS,
  ...ASSEMBLY_EXTRA_TOOLS,
  ...ASSEMBLY_FEATURE_TOOLS,
  ...CONTEXT_TOOLS,
  ...DRAWING_TOOLS,
  ...DRAWING_EXTRA_TOOLS,
  ...libraryTools(tryChange),
];

/** Run a tool by name: problems with the input come back as a plain-English error for Claude to fix. */
export async function callTool(s: Session, name: string, args: unknown, signal?: AbortSignal): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: "text", text: `There's no tool called "${name}". The tools are: ${TOOLS.map((t) => t.name).join(", ")}.` }], isError: true };
  const run = async (): Promise<ToolResult> => {
    // Cancelled while waiting its turn: don't start.
    if (signal?.aborted) return cancelledResult();
    const snap = s.snapshot();
    s.signal = signal ?? null;
    s.wroteFile = false;
    try {
      const a = args === undefined || args === null ? {} : object(args, "The input");
      const result = await tool.run(s, a);
      // Cancelled at the very end: the change is taken back too (unless a file was already written).
      if (signal?.aborted && !s.wroteFile) {
        s.restore(snap);
        return cancelledResult();
      }
      return result;
    } catch (e) {
      if (e instanceof Cancelled || (signal?.aborted && !s.wroteFile)) {
        s.restore(snap);
        return cancelledResult();
      }
      if (e instanceof InputError) return { content: [{ type: "text", text: e.message }], isError: true };
      const msg = e instanceof Error ? e.message : String(e);
      return { content: [{ type: "text", text: `Something went wrong inside JuraCAD (${msg}). The design wasn't changed by this. Try describe_design, or a different approach.` }], isError: true };
    } finally {
      s.signal = null;
    }
  };
  // One call at a time. Live: on the design open in the user's JuraCAD tab, with any change sent back to it.
  return s.serial(() => (s.live ? s.live.call(s, name, run, signal) : run()));
}

/** What a cancelled call says (Claude has stopped waiting, so it's mostly for logs and tests). */
export function cancelledResult(): ToolResult {
  return { content: [{ type: "text", text: "Cancelled: the call was stopped before it finished, and nothing was changed." }], isError: true };
}
