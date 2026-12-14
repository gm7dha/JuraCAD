import { hasLength } from "./fasteners";
import { transformKeys } from "./transformMath";
import { evaluate, type Scope } from "./expr";
import type { Feature, FeatureType, Operation } from "./types";
import { curveParamKeys } from "./curves";
import { sweepParamKeys } from "./sweepOptions";

export interface ParamDef {
  key: string;
  label: string;
  /** Default expression for new features. */
  defaultValue: string;
  /** Must be greater than zero (sizes). Positions may be any value. */
  positive?: boolean;
  /** Grouping in the dialog. */
  group: "size" | "position" | "thin";
  /** Unit shown beside the box (millimetres unless it's an angle or a count). */
  unit?: "mm" | "°" | "";
  /** Must be a whole number. */
  integer?: boolean;
  /** Smallest allowed value. */
  min?: number;
  /** Largest allowed value. */
  max?: number;
  /**
   * Not put into a new feature's params (nor into one read from a file) until it's typed: a newer setting of a
   * feature type that only some of its kinds use, so older features save exactly as before. Missing = the default.
   */
  lazy?: boolean;
}

export interface FeatureDef {
  type: FeatureType;
  label: string;
  /** Prefix for automatic names: "Box" → "Box 1", "Box 2"… */
  namePrefix: string;
  description: string;
  params: ParamDef[];
}

export const FEATURE_DEFS: Record<FeatureType, FeatureDef> = {
  box: {
    type: "box",
    label: "Box",
    namePrefix: "Box",
    description: "A rectangular block. Its corner sits at the position you give.",
    params: [
      { key: "width", label: "Width (X)", defaultValue: "40", positive: true, group: "size" },
      { key: "depth", label: "Depth (Y)", defaultValue: "30", positive: true, group: "size" },
      { key: "height", label: "Height (Z)", defaultValue: "20", positive: true, group: "size" },
      { key: "x", label: "Corner X", defaultValue: "0", group: "position" },
      { key: "y", label: "Corner Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Corner Z", defaultValue: "0", group: "position" },
    ],
  },
  cylinder: {
    type: "cylinder",
    label: "Cylinder",
    namePrefix: "Cylinder",
    description: "An upright cylinder. Its base centre sits at the position you give.",
    params: [
      { key: "diameter", label: "Diameter", defaultValue: "20", positive: true, group: "size" },
      { key: "height", label: "Height (Z)", defaultValue: "30", positive: true, group: "size" },
      { key: "x", label: "Base centre X", defaultValue: "0", group: "position" },
      { key: "y", label: "Base centre Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Base centre Z", defaultValue: "0", group: "position" },
    ],
  },
  sketch: {
    type: "sketch",
    label: "Sketch",
    namePrefix: "Sketch",
    description: "A 2D drawing on a plane or flat face, used by Extrude.",
    params: [],
  },
  extrude: {
    type: "extrude",
    label: "Extrude",
    namePrefix: "Extrude",
    description: "Pushes the closed shapes of a sketch out into a solid.",
    params: [
      { key: "depth", label: "Depth", defaultValue: "10", positive: true, group: "size" },
      { key: "depth2", label: "Depth the other way", defaultValue: "10", positive: true, group: "size" },
      { key: "draft", label: "Draft (taper)", defaultValue: "0", group: "size", unit: "°" },
      { key: "offset", label: "Offset (past it, or short of it with a minus amount)", defaultValue: "0", group: "size" },
      { key: "thickness", label: "Wall thickness", defaultValue: "2", positive: true, group: "thin" },
      { key: "thickness2", label: "Wall thickness on the other side", defaultValue: "0", min: 0, group: "thin" },
    ],
  },
  revolve: {
    type: "revolve",
    label: "Revolve",
    namePrefix: "Revolve",
    description: "Spins the closed shapes of a sketch around a line, for round parts.",
    params: [
      { key: "angle", label: "Angle", defaultValue: "360", positive: true, group: "size", unit: "°" },
      { key: "angle2", label: "Angle the other way", defaultValue: "90", positive: true, group: "size", unit: "°" },
      { key: "thickness", label: "Wall thickness", defaultValue: "2", positive: true, group: "thin" },
      { key: "thickness2", label: "Wall thickness on the other side", defaultValue: "0", min: 0, group: "thin" },
    ],
  },
  shell: {
    type: "shell",
    label: "Shell",
    namePrefix: "Shell",
    description: "Hollows out a part, leaving walls of the thickness you choose — open at the faces you pick, or closed inside if you pick none (or every face, as on a ball).",
    params: [{ key: "thickness", label: "Wall thickness", defaultValue: "2", positive: true, group: "size" }],
  },
  hole: {
    type: "hole",
    label: "Hole",
    namePrefix: "Hole",
    description: "Drills holes at a sketch's points and circle centres — plain, counterbored, countersunk or tapped.",
    params: [
      { key: "diameter", label: "Hole diameter", defaultValue: "3.4", positive: true, group: "size" },
      { key: "depth", label: "Depth", defaultValue: "10", positive: true, group: "size" },
      { key: "cboreDiameter", label: "Counterbore diameter", defaultValue: "6.5", positive: true, group: "size" },
      { key: "cboreDepth", label: "Counterbore depth", defaultValue: "3.4", positive: true, group: "size" },
      { key: "cskDiameter", label: "Countersink diameter", defaultValue: "6.3", positive: true, group: "size" },
      { key: "cskAngle", label: "Countersink angle", defaultValue: "90", positive: true, group: "size", unit: "°" },
      { key: "threadDepth", label: "Thread depth (0 = all the way)", defaultValue: "0", min: 0, group: "size" },
    ],
  },
  transform: {
    type: "transform",
    label: "Move / copy",
    namePrefix: "Transform",
    description: "Moves and/or turns a part, or a copy of it: drag the triad on it, or type the amounts. Turns are about X, then Y, then Z.",
    params: [
      { key: "rx", label: "Turn about X (red)", defaultValue: "0", group: "size", unit: "°" },
      { key: "ry", label: "Turn about Y (green)", defaultValue: "0", group: "size", unit: "°" },
      { key: "rz", label: "Turn about Z (blue)", defaultValue: "0", group: "size", unit: "°" },
      { key: "dx", label: "Move X (red)", defaultValue: "0", group: "position" },
      { key: "dy", label: "Move Y (green)", defaultValue: "0", group: "position" },
      { key: "dz", label: "Move Z (blue)", defaultValue: "0", group: "position" },
      { key: "turn", label: "Angle", defaultValue: "0", group: "size", unit: "°" },
      { key: "distance", label: "Distance", defaultValue: "0", group: "position" },
      { key: "factor", label: "Scale", defaultValue: "1", positive: true, group: "size", unit: "", lazy: true },
    ],
  },
  mirror: {
    type: "mirror",
    label: "Mirror",
    namePrefix: "Mirror",
    description: "Makes a mirror-image copy of features — or of a whole part — across a plane.",
    params: [],
  },
  linearPattern: {
    type: "linearPattern",
    label: "Linear pattern",
    namePrefix: "Linear pattern",
    description: "Repeats features, whole parts or faces in a straight line, evenly spaced — or in a grid of rows.",
    params: [
      { key: "count", label: "How many (including the original)", defaultValue: "3", positive: true, integer: true, min: 2, group: "size", unit: "" },
      { key: "spacing", label: "Spacing", defaultValue: "20", positive: true, group: "size" },
      { key: "count2", label: "Rows in the second direction (1 = just one row)", defaultValue: "1", positive: true, integer: true, min: 1, group: "size", unit: "" },
      { key: "spacing2", label: "Spacing between rows", defaultValue: "20", positive: true, group: "size" },
    ],
  },
  circularPattern: {
    type: "circularPattern",
    label: "Circular pattern",
    namePrefix: "Circular pattern",
    description: "Repeats features, whole parts or faces around an axis, evenly spaced. The axis can go through any point.",
    params: [
      { key: "count", label: "How many (including the original)", defaultValue: "6", positive: true, integer: true, min: 2, group: "size", unit: "" },
      { key: "angle", label: "Spread over", defaultValue: "360", positive: true, group: "size", unit: "°" },
      { key: "cx", label: "Axis goes through X", defaultValue: "0", group: "position" },
      { key: "cy", label: "Axis goes through Y", defaultValue: "0", group: "position" },
      { key: "cz", label: "Axis goes through Z", defaultValue: "0", group: "position" },
    ],
  },
  curvePattern: {
    type: "curvePattern",
    label: "Curve pattern",
    namePrefix: "Curve pattern",
    description: "Repeats features, whole parts or faces along a path drawn in a sketch, evenly spaced.",
    params: [{ key: "count", label: "How many (including the original)", defaultValue: "5", positive: true, integer: true, min: 2, group: "size", unit: "" }],
  },
  sweep: {
    type: "sweep",
    label: "Sweep",
    namePrefix: "Sweep",
    description: "Carries a sketch's closed shape along a path drawn in another sketch — for pipes, handles and rails.",
    params: [
      { key: "twist", label: "Twist (turn along the whole path)", defaultValue: "0", group: "size", unit: "°" },
      { key: "turns", label: "Twist (whole turns along the path)", defaultValue: "1", min: 0, group: "size", unit: "", lazy: true },
      { key: "pitch", label: "Twist pitch (along the path per turn)", defaultValue: "10", positive: true, group: "size", lazy: true },
      { key: "scale", label: "Scale at the end (1 = the same size)", defaultValue: "1", positive: true, max: 100, group: "size", unit: "", lazy: true },
      { key: "thickness", label: "Wall thickness", defaultValue: "2", positive: true, group: "thin" },
      { key: "thickness2", label: "Wall thickness on the other side", defaultValue: "0", min: 0, group: "thin" },
    ],
  },
  loft: {
    type: "loft",
    label: "Loft",
    namePrefix: "Loft",
    description: "Makes a smooth solid joining shapes drawn on different sketches — for example a square base blending into a round top.",
    // Thin loft's wall (lazy: older lofts are saved without them).
    params: [
      { key: "thickness", label: "Wall thickness", defaultValue: "2", positive: true, group: "thin", lazy: true },
      { key: "thickness2", label: "Wall thickness on the other side", defaultValue: "0", min: 0, group: "thin", lazy: true },
    ],
  },
  text: {
    type: "text",
    label: "Text",
    namePrefix: "Text",
    description: "Raised or engraved lettering on a plane or flat face.",
    params: [
      { key: "size", label: "Letter size", defaultValue: "10", positive: true, group: "size" },
      { key: "depth", label: "Depth", defaultValue: "2", positive: true, group: "size" },
      { key: "angle", label: "Turn", defaultValue: "0", group: "size", unit: "°" },
      { key: "x", label: "Start X (on the plane)", defaultValue: "0", group: "position" },
      { key: "y", label: "Start Y (on the plane)", defaultValue: "0", group: "position" },
    ],
  },
  fill: {
    type: "fill",
    label: "Fill",
    namePrefix: "Fill",
    description: "A surface spanning a ring of edges — flat if they lie in a plane, else a smooth patch — to close an opening or make a skin (a new surface part).",
    params: [],
  },
  boundary: {
    type: "boundary",
    label: "Boundary surface",
    namePrefix: "Boundary surface",
    description: "A surface through curves round its edges, in two directions: two opposite sides (joined by straight lines), or the curves all round. A part edge's side can meet the face beside it smoothly. A new surface part.",
    params: [],
  },
  faceBlend: {
    type: "faceBlend",
    label: "Face blend",
    namePrefix: "Face blend",
    description: "A rounded blend rolled between two sets of faces, on any parts or surfaces, as if by a ball of the radius touching both. Surfaces are trimmed back and joined to it; faces of one solid that meet are rounded like a fillet.",
    params: [{ key: "radius", label: "Radius", defaultValue: "2", positive: true, group: "size" }],
  },
  enclose: {
    type: "enclose",
    label: "Enclose",
    namePrefix: "Enclose",
    description: "Closes surfaces up into one solid: click a face of each surface. They must meet at their edges all the way round.",
    params: [],
  },
  offsetSurface: {
    type: "offsetSurface",
    label: "Offset surface",
    namePrefix: "Offset surface",
    description: "A copy of a surface moved a set distance along its normal everywhere (minus for the other side), as a new surface part.",
    params: [{ key: "distance", label: "Distance", defaultValue: "2", group: "size" }],
  },
  extendSurface: {
    type: "extendSurface",
    label: "Extend surface",
    namePrefix: "Extend",
    description: "Grows a surface out past its edges: click the edges to extend and how far (straight on, along the surface).",
    params: [{ key: "distance", label: "Distance", defaultValue: "5", positive: true, group: "size" }],
  },
  ruled: {
    type: "ruled",
    label: "Ruled surface",
    namePrefix: "Ruled surface",
    description: "Straight strips swept from edges in one direction (square to a plane), optionally tilted by an angle, as a new surface part. For walls, drafted sides or a guide for Split.",
    params: [
      { key: "distance", label: "Distance", defaultValue: "10", positive: true, group: "size" },
      { key: "angle", label: "Tilt", defaultValue: "0", group: "size", unit: "°" },
    ],
  },
  wrap: {
    type: "wrap",
    label: "Wrap",
    namePrefix: "Wrap",
    description: "Wraps a sketch's closed shapes (words too) or flat faces round a round face — a logo or pattern on a rod, boss or the inside of a hole — raised, engraved, marked on the face or as a surface. Lengths are kept round the face.",
    params: [
      { key: "depth", label: "Depth", defaultValue: "1", positive: true, group: "size" },
      { key: "angle", label: "Turn", defaultValue: "0", group: "size", unit: "°" },
      { key: "x", label: "Move round the face", defaultValue: "0", group: "position" },
      { key: "y", label: "Move along the face", defaultValue: "0", group: "position" },
    ],
  },
  fillet: {
    type: "fillet",
    label: "Fillet",
    namePrefix: "Fillet",
    description: "Rounds off sharp edges — the same all along, growing from one radius to another, or (Variable) with radii you set at points along the edges.",
    params: [
      { key: "radius", label: "Radius", defaultValue: "2", positive: true, group: "size" },
      { key: "endRadius", label: "Radius at the far end (0 = the same all along)", defaultValue: "0", min: 0, group: "size" },
    ],
  },
  fullRound: {
    type: "fullRound",
    label: "Full round",
    namePrefix: "Full round",
    description: "Rounds the top of a rib or wall right over, from one side to the other: click its flat top face.",
    params: [],
  },
  chamfer: {
    type: "chamfer",
    label: "Chamfer",
    namePrefix: "Chamfer",
    description: "Bevels sharp edges with a flat cut — the same distance both ways, two different distances, or a distance and an angle.",
    params: [
      { key: "distance", label: "Distance", defaultValue: "1", positive: true, group: "size" },
      { key: "distance2", label: "Second distance", defaultValue: "2", positive: true, group: "size" },
      { key: "angle", label: "Angle", defaultValue: "30", positive: true, group: "size", unit: "°" },
    ],
  },
  import: {
    type: "import",
    label: "Import",
    namePrefix: "Import",
    description: "A STEP, STL, 3MF or OBJ file from another program, brought in as a part.",
    params: [{ key: "scale", label: "Scale", defaultValue: "1", positive: true, group: "size", unit: "", lazy: true }],
  },
  draft: {
    type: "draft",
    label: "Draft",
    namePrefix: "Draft",
    description: "Tapers faces by an angle so the part pulls out of a mould: the faces pivot where they meet the neutral plane.",
    params: [{ key: "angle", label: "Angle", defaultValue: "3", group: "size", unit: "°" }],
  },
  moveFace: {
    type: "moveFace",
    label: "Move face",
    namePrefix: "Move face",
    description: "Moves faces: Offset pushes each face straight out (or in, with a minus distance) — round ones too, so a hole can be made a little bigger; Translate slides flat faces along a direction; Rotate turns flat faces about an axis.",
    params: [
      { key: "distance", label: "Distance", defaultValue: "2", group: "size" },
      { key: "angle", label: "Angle", defaultValue: "5", group: "size", unit: "°", lazy: true },
    ],
  },
  replaceFace: {
    type: "replaceFace",
    label: "Replace face",
    namePrefix: "Replace face",
    description: "Moves flat faces onto another flat face or plane that's parallel to them — to line a part up with another, or level it with a face.",
    params: [{ key: "offset", label: "Offset (past the face, or short of it with a minus amount)", defaultValue: "0", group: "size" }],
  },
  thread: {
    type: "thread",
    label: "Thread",
    namePrefix: "Thread",
    description: "Cuts a screw thread (60°, metric) round a rod for a bolt, or inside a hole for a nut.",
    params: [
      { key: "pitch", label: "Pitch", defaultValue: "1.25", positive: true, group: "size" },
      { key: "length", label: "Length (0 = whole face)", defaultValue: "0", group: "size" },
      { key: "depth", label: "Groove depth (0 = standard)", defaultValue: "0", min: 0, group: "size" },
    ],
  },
  deleteFace: {
    type: "deleteFace",
    label: "Delete face",
    namePrefix: "Delete face",
    description: "Removes faces and closes the gap — takes away fillets, chamfers, holes and bosses.",
    params: [],
  },
  modifyFillet: {
    type: "modifyFillet",
    label: "Modify fillet",
    namePrefix: "Modify fillet",
    description: "Click rounded edges (fillets) to give them a new radius, or to take them off and put the sharp edge back — on any part, imported ones too.",
    params: [{ key: "radius", label: "New radius", defaultValue: "2", positive: true, group: "size" }],
  },
  split: {
    type: "split",
    label: "Split",
    namePrefix: "Split",
    description: "Cuts a part in two along a plane or flat face, making two parts (or keeping one side) — or divides faces of a part along a plane, a sketch or edges, so you can pick part of a face.",
    params: [],
  },
  sheetMetal: {
    type: "sheetMetal",
    label: "Sheet metal",
    namePrefix: "Sheet metal",
    description:
      "A sheet metal part from a sketch: a closed shape makes a flat sheet; connected lines (the side view of an L, U or Z…) make a bent sheet, its corners becoming bends. Or turn a part into sheet metal: click its flat faces as the walls. Then bend flanges off its edges.",
    params: [
      { key: "thickness", label: "Thickness", defaultValue: "1.5", positive: true, group: "size" },
      { key: "depth", label: "Depth (for an outline of lines)", defaultValue: "30", positive: true, group: "size" },
      { key: "radius", label: "Bend radius (inside)", defaultValue: "1.5", positive: true, group: "size" },
      { key: "kFactor", label: "K-factor (0.45 is usual)", defaultValue: "0.45", min: 0, group: "size", unit: "" },
      { key: "ripGap", label: "Gap at rips", defaultValue: "0.2", positive: true, group: "size" },
    ],
  },
  flange: {
    type: "flange",
    label: "Flange",
    namePrefix: "Flange",
    description: "Bends a wall up (or down) off straight edges of a sheet metal part.",
    params: [
      { key: "length", label: "Length (outside, to the tip)", defaultValue: "20", positive: true, group: "size" },
      { key: "angle", label: "Bend angle", defaultValue: "90", positive: true, group: "size", unit: "°" },
      { key: "inset", label: "Shorten each end by (a relief is cut so it can bend)", defaultValue: "0", min: 0, group: "size" },
      { key: "cornerGap", label: "Gap at mitred corners", defaultValue: "0.2", positive: true, group: "size" },
    ],
  },
  bend: {
    type: "bend",
    label: "Bend",
    namePrefix: "Bend",
    description: "Bends a flat sheet metal wall along a line sketched on its face. The flat pattern stays the shape you drew, with the line down the middle of the bend.",
    params: [
      { key: "angle", label: "Bend angle", defaultValue: "90", positive: true, group: "size", unit: "°" },
      { key: "radius", label: "Bend radius (inside; 0 = the sheet's)", defaultValue: "0", min: 0, group: "size" },
    ],
  },
  jog: {
    type: "jog",
    label: "Jog",
    namePrefix: "Jog",
    description: "Steps a flat sheet metal wall up (or down) along a line sketched on its face: two bends, one each way, so the far side stays parallel.",
    params: [
      { key: "height", label: "Height of the step (face to face)", defaultValue: "10", positive: true, group: "size" },
      { key: "angle", label: "Bend angle", defaultValue: "90", positive: true, group: "size", unit: "°" },
      { key: "radius", label: "Bend radius (inside; 0 = the sheet's)", defaultValue: "0", min: 0, group: "size" },
    ],
  },
  cornerBreak: {
    type: "cornerBreak",
    label: "Corner break",
    namePrefix: "Corner break",
    description: "Rounds off (or cuts off) outside corners of a sheet metal part's walls — click the short edge through the sheet at each corner. The flat pattern follows.",
    params: [{ key: "size", label: "Radius", defaultValue: "5", positive: true, group: "size" }],
  },
  tab: {
    type: "tab",
    label: "Tab",
    namePrefix: "Tab",
    description: "Joins flat shapes onto a sheet metal wall: sketch them on the wall's face, overlapping or meeting its edge.",
    params: [],
  },
  hem: {
    type: "hem",
    label: "Hem",
    namePrefix: "Hem",
    description: "Folds straight edges of a sheet metal part right back on themselves, for a safe, stiff edge.",
    params: [
      { key: "length", label: "Length", defaultValue: "8", positive: true, group: "size" },
      { key: "gap", label: "Gap inside the fold (0 = folded flat)", defaultValue: "0", min: 0, group: "size" },
      { key: "radius", label: "Inner radius", defaultValue: "1", positive: true, group: "size", lazy: true },
      { key: "rollAngle", label: "Roll angle (more than 180°)", defaultValue: "270", positive: true, max: 359, group: "size", unit: "°", lazy: true },
      { key: "inset", label: "Shorten each end by (a relief is cut so it can fold)", defaultValue: "0", min: 0, group: "size" },
      { key: "cornerGap", label: "Gap at mitred corners", defaultValue: "0.2", positive: true, group: "size" },
    ],
  },
  thicken: {
    type: "thicken",
    label: "Thicken",
    namePrefix: "Thicken",
    description: "Grows flat faces into a solid of a set thickness (a new part, or added to or cut from the part).",
    params: [{ key: "thickness", label: "Thickness", defaultValue: "2", positive: true, group: "size" }],
  },
  rib: {
    type: "rib",
    label: "Rib",
    namePrefix: "Rib",
    description: "A thin strengthening wall from the lines of a sketch, filling the space up to the part (gussets, webs).",
    params: [{ key: "thickness", label: "Thickness", defaultValue: "3", positive: true, group: "size" }],
  },
  derived: {
    type: "derived",
    label: "Derived",
    namePrefix: "Derived",
    description: "A part from another Part Studio brought into this one, where it was made (moved by X, Y, Z if you like). It updates when the original changes.",
    params: [
      { key: "x", label: "Move X", defaultValue: "0", group: "position" },
      { key: "y", label: "Move Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Move Z", defaultValue: "0", group: "position" },
    ],
  },
  fastener: {
    type: "fastener",
    label: "Fastener",
    namePrefix: "Fastener",
    description: "A standard metric bolt, screw (socket cap, button head, countersunk, pan head, grub), nut or washer (M3–M12), as a new part — optionally with its thread modelled.",
    params: [
      { key: "length", label: "Length", defaultValue: "20", positive: true, group: "size" },
      { key: "x", label: "X", defaultValue: "0", group: "position" },
      { key: "y", label: "Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Z", defaultValue: "0", group: "position" },
    ],
  },
  deletePart: {
    type: "deletePart",
    label: "Delete part",
    namePrefix: "Delete part",
    description: "Removes whole parts from the Part Studio (from this point on in the feature list).",
    params: [],
  },
  frame: {
    type: "frame",
    label: "Frame",
    namePrefix: "Frame",
    description: "Makes a frame from sketch lines and arcs: a profile (aluminium extrusion, box section, angle, tube, flat bar, timber or your own sketch) runs along each, with the corners mitred or butted. Each length is its own part.",
    params: [
      { key: "angle", label: "Profile angle (turned about the path)", defaultValue: "0", group: "size", unit: "°" },
      { key: "gap", label: "Gap at the corners", defaultValue: "0", min: 0, group: "size" },
      { key: "width", label: "Width", defaultValue: "40", positive: true, group: "size" },
      { key: "height", label: "Height", defaultValue: "40", positive: true, group: "size" },
      { key: "wall", label: "Wall thickness", defaultValue: "2", positive: true, group: "size" },
    ],
  },
  trimFrame: {
    type: "trimFrame",
    label: "Trim frame",
    namePrefix: "Trim frame",
    description: "Cuts frame members back to a plane, a flat face or another part.",
    params: [],
  },
  gusset: {
    type: "gusset",
    label: "Gusset",
    namePrefix: "Gusset",
    description: "A triangular plate in the inside corner between two frame members, to stiffen the joint.",
    params: [
      { key: "size", label: "Size (along each member)", defaultValue: "60", positive: true, group: "size" },
      { key: "thickness", label: "Thickness", defaultValue: "5", positive: true, group: "size" },
      { key: "chamfer", label: "Corner cut off", defaultValue: "5", positive: true, group: "size" },
    ],
  },
  composite: {
    type: "composite",
    label: "Composite part",
    namePrefix: "Composite part",
    description: "Groups parts into one composite part: it's picked, coloured, exported and put in assemblies as one, while the parts stay separate solids inside.",
    params: [],
  },
  simplify: {
    type: "simplify",
    label: "Simplify part",
    namePrefix: "Simplify",
    description: "Tidies a part that's made of triangles (or has faces split into pieces) into real flat and round faces you can pick, fillet and measure.",
    params: [],
  },
  boolean: {
    type: "boolean",
    label: "Boolean",
    namePrefix: "Boolean",
    description: "Join parts into one, cut some parts with others, or keep just where parts overlap.",
    params: [],
  },
  plane: {
    type: "plane",
    label: "Plane",
    namePrefix: "Plane",
    description: "A flat construction plane to sketch on: set a distance away from a plane or flat face, tilted, or halfway between two faces.",
    params: [
      { key: "distance", label: "Distance", defaultValue: "20", group: "size" },
      { key: "angle", label: "Tilt", defaultValue: "30", group: "size", unit: "°" },
    ],
  },
  variable: {
    type: "variable",
    label: "Measured variable",
    namePrefix: "Variable",
    description: "A variable whose value is measured from the model here: a distance, a length, a diameter or radius, or an angle. Features after it can use it by name, and it updates when the model changes.",
    params: [],
  },
  mateConnector: {
    type: "mateConnector",
    label: "Mate connector",
    namePrefix: "Mate connector",
    description: "A point with its own X, Y and Z directions, on a face, edge, corner or sketch point, that belongs to a part: mate to it in assemblies, move parts by it, or sketch on it.",
    params: [
      { key: "dx", label: "Move X", defaultValue: "0", group: "position" },
      { key: "dy", label: "Move Y", defaultValue: "0", group: "position" },
      { key: "dz", label: "Move Z", defaultValue: "0", group: "position" },
      { key: "rx", label: "Turn about X", defaultValue: "0", group: "position", unit: "°" },
      { key: "ry", label: "Turn about Y", defaultValue: "0", group: "position", unit: "°" },
      { key: "rz", label: "Turn about Z", defaultValue: "0", group: "position", unit: "°" },
    ],
  },
  curve: {
    type: "curve",
    label: "Curve",
    namePrefix: "Curve",
    description: "A curve (not a part): a helix, a projected, bridging or composite curve, a spline through points, or where faces meet. Sweeps and patterns can follow it.",
    params: [
      { key: "height", label: "Height", defaultValue: "30", positive: true, group: "size" },
      { key: "turns", label: "Turns", defaultValue: "5", positive: true, group: "size", unit: "" },
      { key: "pitch", label: "Pitch (rise per turn)", defaultValue: "6", positive: true, group: "size" },
      { key: "diameter", label: "Diameter", defaultValue: "20", positive: true, group: "size" },
      { key: "startAngle", label: "Start angle", defaultValue: "0", group: "position", unit: "°" },
      { key: "taper", label: "Taper (widening as it rises)", defaultValue: "0", group: "size", unit: "°" },
      { key: "bulge", label: "Bulge", defaultValue: "1", positive: true, group: "size", unit: "" },
      { key: "distance", label: "Distance across the face", defaultValue: "5", positive: true, group: "size", lazy: true },
      { key: "angle", label: "Slope angle", defaultValue: "45", min: 0, max: 90, group: "size", unit: "°", lazy: true },
    ],
  },
  coil: {
    type: "coil",
    label: "Coil",
    namePrefix: "Coil",
    description: "A spring or coil: round wire wound in a helix. Its bottom sits at the position you give, winding up.",
    params: [
      { key: "diameter", label: "Coil diameter", defaultValue: "20", positive: true, group: "size" },
      { key: "wire", label: "Wire thickness", defaultValue: "2", positive: true, group: "size" },
      { key: "pitch", label: "Pitch (rise per turn)", defaultValue: "5", positive: true, group: "size" },
      { key: "turns", label: "Turns", defaultValue: "5", positive: true, group: "size" },
      { key: "x", label: "Centre X", defaultValue: "0", group: "position" },
      { key: "y", label: "Centre Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Bottom Z", defaultValue: "0", group: "position" },
    ],
  },
  sphere: {
    type: "sphere",
    label: "Sphere",
    namePrefix: "Sphere",
    description: "A ball. Its centre sits at the position you give.",
    params: [
      { key: "diameter", label: "Diameter", defaultValue: "20", positive: true, group: "size" },
      { key: "x", label: "Centre X", defaultValue: "0", group: "position" },
      { key: "y", label: "Centre Y", defaultValue: "0", group: "position" },
      { key: "z", label: "Centre Z", defaultValue: "0", group: "position" },
    ],
  },
};

export const OPERATION_LABELS: Record<Operation, string> = {
  new: "New",
  add: "Add",
  remove: "Remove",
  intersect: "Intersect",
};

/** Features that round or bevel edges. */
export function isEdgeFeature(type: FeatureType): type is "fillet" | "chamfer" {
  return type === "fillet" || type === "chamfer";
}

/** Features that change faces or edges picked on an existing part, rather than adding a solid (no New/Add/Remove). */
export function isPickFeature(type: FeatureType): type is "fillet" | "chamfer" | "shell" {
  return type === "fillet" || type === "chamfer" || type === "shell";
}

/** Features that repeat earlier features (no New/Add/Remove of their own: each copy does what the original did). */
export function isPatternFeature(type: FeatureType): type is "mirror" | "linearPattern" | "circularPattern" | "curvePattern" {
  return type === "mirror" || type === "linearPattern" || type === "circularPattern" || type === "curvePattern";
}

/** Features that build a solid of their own, so they can be patterned or mirrored. */
export function isSolidFeature(type: FeatureType): boolean {
  return (
    type === "box" ||
    type === "cylinder" ||
    type === "sphere" ||
    type === "extrude" ||
    type === "revolve" ||
    type === "hole" ||
    type === "import" ||
    type === "sweep" ||
    type === "loft" ||
    type === "text"
  );
}

/** A fillet's "Radius at the far end" set to something (not 0 or empty, which mean "the same all along"). */
export function hasEndRadius(value: string | undefined): boolean {
  return !!value && !/^\s*[+]?0*(\.0*)?\s*(mm)?\s*$/i.test(value);
}

/** The size boxes worth showing for a feature as it's set up now (e.g. no depth for "through all"). */
export function visibleParamKeys(f: Pick<Feature, "type" | "extrude" | "hole" | "planeDef" | "fastener" | "surface"> & Partial<Pick<Feature, "pattern" | "chamferType" | "mitreCorners" | "extendTo" | "sweepControl" | "sheetConvert" | "transform" | "thin" | "revolve" | "modifyFillet" | "curve" | "frame" | "gusset" | "moveFace" | "variableFillet" | "wrap" | "hemDef" | "params">>): Set<string> {
  const keys = new Set(FEATURE_DEFS[f.type].params.map((p) => p.key));
  // Curves: only the boxes their kind uses.
  if (f.type === "curve") return new Set(curveParamKeys(f.curve));
  // Sheet metal from a part's faces has rips but no depth; from a sketch, the other way round.
  if (f.type === "sheetMetal") keys.delete(f.sheetConvert ? "depth" : "ripGap");
  // A profile kept facing one way (or locked to a direction) can't also twist; one box for how the twist is given; the scale when on.
  if (f.type === "sweep") sweepParamKeys(f, keys);
  // Thin walls: their thicknesses only when Thin is on (one when centred); a revolve's second angle only for two directions.
  // (Only the Thin boxes, group "thin": Shell, Thicken, Rib, Sheet metal and Gusset have a "thickness" of their own.)
  const thinKeys = FEATURE_DEFS[f.type].params.filter((p) => p.group === "thin").map((p) => p.key);
  if (!f.thin || f.surface) thinKeys.forEach((k) => keys.delete(k));
  if (f.thin?.midPlane && thinKeys.includes("thickness2")) keys.delete("thickness2");
  // A thin wall doesn't taper.
  if (f.type === "extrude" && f.thin && !f.surface) keys.delete("draft");
  if (f.type === "revolve" && !(f.revolve?.second && !f.revolve.symmetric)) keys.delete("angle2");
  if ((f.type === "flange" || f.type === "hem") && !f.mitreCorners) keys.delete("cornerGap");
  // Hems: a gap when folded flat, else an inner radius; a rolled hem has a roll angle and no flat part.
  if (f.type === "hem") hemParamKeys(f.hemDef, keys);
  if (f.type === "extendSurface" && f.extendTo) keys.delete("distance");
  if (f.type === "modifyFillet" && f.modifyFillet?.remove) keys.delete("radius");
  // Wrap's Imprint and Surface have no thickness.
  if (f.type === "wrap" && (f.wrap?.mode === "imprint" || f.wrap?.mode === "surface")) keys.delete("depth");
  // Move face: a distance to move, or (Rotate) an angle to turn.
  if (f.type === "moveFace") keys.delete(f.moveFace?.mode === "rotate" ? "distance" : "angle");
  // A variable fillet's radii are its points (the main radius is for edges and ends without one).
  if (f.type === "fillet" && f.variableFillet) keys.delete("endRadius");
  // The plain fillet shows just its radius (as Onshape's): "Variable" does different radii. The older far-end box only
  // for a fillet that already has one set, so old files still show (and build) what they have.
  if (f.type === "fillet" && !hasEndRadius(f.params?.endRadius)) keys.delete("endRadius");
  // Frames: width / height / wall only for a custom size (a tube has no height, a flat bar or timber no wall).
  if (f.type === "frame") {
    const pr = f.frame?.profile;
    const custom = !!pr && pr.kind !== "sketch" && pr.size === "custom";
    if (!custom) ["width", "height", "wall"].forEach((k) => keys.delete(k));
    if (pr?.kind === "tube") keys.delete("height");
    if (pr?.kind === "flat" || pr?.kind === "timber") keys.delete("wall");
  }
  if (f.type === "gusset" && !f.gusset?.chamfer) keys.delete("chamfer");
  const end = f.extrude?.end ?? "blind";
  if (f.type === "extrude" && end !== "blind" && end !== "symmetric") keys.delete("depth");
  if (f.type === "extrude" && !(end === "blind" && f.extrude?.second && !f.surface)) keys.delete("depth2");
  // Up to next / up to a part stop on whatever shape they meet, so a taper can't be kept.
  if (f.type === "extrude" && (f.surface || end === "upToNext" || end === "upToPart")) keys.delete("draft");
  if (f.type === "extrude" && end !== "upToFace" && end !== "upToVertex") keys.delete("offset");
  // A circular pattern's axis: where along it doesn't matter, so that box is hidden.
  // An axis clicked in the 3D view says where it goes, so none of those boxes are needed.
  // Nothing chosen yet, or a sketch line: none of them either.
  if (f.type === "circularPattern") (f.pattern?.along || f.pattern?.line || f.pattern?.unset ? ["cx", "cy", "cz"] : [`c${f.pattern?.axis ?? "z"}`]).forEach((k) => keys.delete(k));
  if (f.type === "chamfer") {
    if (f.chamferType !== "twoDistances") keys.delete("distance2");
    if (f.chamferType !== "distanceAngle") keys.delete("angle");
  }
  // Line angle turns by the angle too; the newer types (through points, square to a line…) have no distance.
  if (f.type === "plane" && f.planeDef?.mode !== "angle" && f.planeDef?.mode !== "lineAngle") keys.delete("angle");
  if (f.type === "plane" && f.planeDef && !["offset", "angle", "midplane"].includes(f.planeDef.mode)) keys.delete("distance");
  // Move / copy: only the boxes its way of moving uses.
  if (f.type === "transform") {
    const used = new Set(transformKeys(f.transform));
    for (const k of [...keys]) if (!used.has(k)) keys.delete(k);
  }
  if (f.type === "fastener" && f.fastener && !hasLength(f.fastener.kind)) keys.delete("length");
  if (f.type === "hole" && f.hole) {
    if (f.hole.end !== "blind") keys.delete("depth");
    if (f.hole.fit !== "tapped" || f.hole.standard === "Custom") keys.delete("threadDepth");
    if (f.hole.kind !== "counterbore") ["cboreDiameter", "cboreDepth"].forEach((k) => keys.delete(k));
    if (f.hole.kind !== "countersink") ["cskDiameter", "cskAngle"].forEach((k) => keys.delete(k));
  }
  return keys;
}

/** Revolve's ways round: one way, symmetric, or two ways (a second angle the other way). */
export type RevolveWay = "one" | "symmetric" | "two";

/**
 * The settings for a revolve switched to `way`. For two ways the angles are kept to a full turn together: when
 * they'd add up to more than 360° (a new revolve's 360° + 90°) the first is brought down to 180° (or to what's
 * left of the turn) and the second, if more than half a turn, to 90°. `params` holds only the boxes changed.
 */
export function revolveWay(f: Pick<Feature, "revolve" | "params">, way: RevolveWay): { revolve: NonNullable<Feature["revolve"]>; params: Record<string, string> } {
  const { symmetric: _s, second: _t, ...rest } = f.revolve ?? { axis: "vertical", flip: false };
  const revolve = { ...rest, ...(way === "symmetric" ? { symmetric: true } : way === "two" ? { second: true } : {}) };
  const params: Record<string, string> = {};
  if (way === "two") {
    const value = (key: string, fallback: string) => {
      const r = evaluate(f.params[key] ?? fallback);
      return r.ok ? r.value : null;
    };
    const one = value("angle", "360");
    const two = value("angle2", "90");
    if (one !== null && two !== null && one + two > 360 + 1e-9) {
      const second = two > 180 ? 90 : two;
      const first = Math.min(one, 180, 360 - second);
      params.angle = String(first);
      if (second !== two) params.angle2 = String(second);
    }
  }
  return { revolve, params };
}

/** Features made from a sketch (they have New/Add/Remove and a sketch to choose). */
export function isSketchSolid(type: FeatureType): type is "extrude" | "revolve" {
  return type === "extrude" || type === "revolve";
}

export interface ResolvedParams {
  values: Record<string, number>;
  /** Per-parameter problems, in plain English. Empty when all is well. */
  errors: Record<string, string>;
}

/**
 * Turn a feature's typed expressions into millimetre values, checking each one.
 * A box that isn't shown as the feature is set up now (see visibleParamKeys)
 * can't be fixed by the user, so a problem in it is ignored and its default used.
 */
export function resolveParams(feature: Pick<Feature, "type" | "params"> & Partial<Feature>, scope?: Scope): ResolvedParams {
  const def = FEATURE_DEFS[feature.type];
  const values: Record<string, number> = {};
  const errors: Record<string, string> = {};
  const shown = visibleParamKeys(feature);
  for (const p of def.params) {
    const typed = feature.params[p.key] ?? p.defaultValue;
    const check = (src: string): string | number => {
      const r = scope ? evaluate(src, scope) : evaluate(src);
      if (!r.ok) return r.error;
      if (r.angle && p.unit !== "°") return "That's an angle (deg or rad) — this box doesn't take one";
      if (p.positive && r.value <= 0) return `${p.label} must be more than 0`;
      if (p.integer && !Number.isInteger(r.value)) return "Must be a whole number";
      if (p.min !== undefined && r.value < p.min) return `Must be at least ${p.min}`;
      if (p.max !== undefined && r.value > p.max) return `Must be at most ${p.max}`;
      return r.value;
    };
    let out = check(typed);
    if (typeof out === "string" && !shown.has(p.key)) out = check(p.defaultValue);
    if (typeof out === "string") errors[p.key] = out;
    else values[p.key] = out;
  }
  return { values, errors };
}

/** A one-line summary of a feature's problems, for the feature list tooltip. */
export function describeParamErrors(feature: Feature): string | null {
  const { errors } = resolveParams(feature);
  const def = FEATURE_DEFS[feature.type];
  const first = def.params.find((p) => errors[p.key]);
  if (!first) return null;
  return `${first.label}: ${errors[first.key]}`;
}

/**
 * Starting values for a feature's boxes. In an inch design, sizes start at a
 * round number of inches near the usual millimetre default (and are saved with
 * "in", see units.ts).
 */
export function defaultParams(type: FeatureType, unit: "mm" | "in" = "mm"): Record<string, string> {
  return Object.fromEntries(
    FEATURE_DEFS[type].params.filter((p) => !p.lazy).map((p) => {
      const isLength = p.unit === undefined || p.unit === "mm";
      const mm = Number(p.defaultValue);
      if (unit === "mm" || !isLength || !mm) return [p.key, p.defaultValue];
      const inches = mm / 25.4;
      const step = inches >= 1 ? 4 : 16;
      const nice = Math.max(1 / 16, Math.round(inches * step) / step);
      return [p.key, `${nice} in`];
    }),
  );
}

/** The size boxes a hem of this type shows (an older hem, with no type: length and gap, as before). */
export function hemParamKeys(def: Feature["hemDef"], keys: Set<string>): void {
  if (!def) {
    keys.delete("radius");
    keys.delete("rollAngle");
    return;
  }
  if (def.kind === "rolled") {
    keys.delete("length");
    keys.delete("gap");
    return;
  }
  keys.delete("rollAngle");
  keys.delete(def.flattened ? "radius" : "gap");
}
