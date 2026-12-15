import type { ReactNode } from "react";

import { activeFeatures, activeStudioId, cornerPickFor, pickFor, studioParts, useStore } from "../model/store";
import { connectorFromClick, type GeomClick } from "../model/geomClicks";
import { planeFrame } from "../sketch/planes";
import type { FeatureType } from "../model/types";
import { planeForFace, viewportApi } from "../viewport/Viewport";
import { Icons } from "./icons";
import { ToolGroupButton, type GroupItem } from "./ToolGroupButton";
import { STUDIO_TOOLBAR, STUDIO_TOUCH_TOOLBAR, type StudioTool } from "./toolbarLayout";
import { useNarrowTouch } from "./narrowTouch";
import { CURVE_KINDS, curveName, newCurveDef } from "../model/curves";
import type { CurveKind } from "../model/types";
import { detectPlatform, shortcut } from "./platform";
import { startSection } from "./SectionPanel";
import { startPrintBed } from "./PrintBedPanel";
import { togglePrintPanel, usePrintPanel } from "./printState";
import { toggleLaser, useLaserPanel } from "./laserState";
import { toggleStrength, useStrengthPanel } from "./strengthState";
import { chooseImportFile } from "./fileActions";
import { NamedViewsButton, SelectFilterButton } from "./ViewTools";

/** A plain toolbar button; `iconOnly` ones (Undo, Fit…) show just their icon, the name being in the tooltip. */
function ToolButton({
  label,
  icon,
  onClick,
  disabled,
  active,
  title,
  iconOnly,
}: {
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  title?: string;
  iconOnly?: boolean;
}) {
  return (
    <button
      className={`tool-button${iconOnly ? " icon-only" : ""}${active ? " active" : ""}`}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
    >
      {icon}
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

const SOLIDS: { type: FeatureType; label: string; icon: ReactNode }[] = [
  { type: "box", label: "Box", icon: <Icons.Box /> },
  { type: "cylinder", label: "Cylinder", icon: <Icons.Cylinder /> },
  { type: "sphere", label: "Sphere", icon: <Icons.Sphere /> },
  { type: "coil", label: "Coil", icon: <Icons.Coil /> },
];

/** Shown as just their icon (Onshape's look for these); their names are in the tooltips. */
const ICON_ONLY: ReadonlySet<string> = new Set(["undo", "redo", "section", "fit"]);

/** Start a sketch on the selected plane or flat face (or ask for one). */
export function startSketchFromSelection() {
  const s = useStore.getState();
  const faces = s.selection.filter((x) => x.kind === "face");
  if (faces.length === 1 && !s.selectedPlane) {
    const plane = planeForFace(faces[0]);
    if (plane) return s.startSketch(plane);
    s.showToast("That face is curved — sketches need a flat face or a plane.", "error");
    return s.startSketch(null);
  }
  s.startCreate("sketch");
}

/** A curve feature of a kind (Helix, Fit spline…), named for it. */
export function startCurve(kind: CurveKind) {
  const s = useStore.getState();
  s.startCreate("curve");
  s.setDraftField({ curve: newCurveDef(kind), name: curveName(activeFeatures(useStore.getState()), kind) });
}

/** Plane: from the selected flat face, plane or Plane feature (or Top, to change in the dialog). */
export function startPlaneFromSelection() {
  const s = useStore.getState();
  const faces = s.selection.filter((x) => x.kind === "face");
  const face = faces.length === 1 && !s.selectedPlane ? planeForFace(faces[0]) : null;
  s.startCreate("plane");
  const draft = useStore.getState().editing?.draft;
  if (face && draft?.planeDef) useStore.getState().setDraftField({ planeDef: { ...draft.planeDef, ref: face } });
}

/** Mate connector: on the selected face or edge (or the selected plane), else placed by clicking once the dialog is open. */
export function startMateConnectorFromSelection() {
  const s = useStore.getState();
  const item = s.selection.length === 1 ? s.selection[0] : null;
  const plane = s.selectedPlane;
  s.startCreate("mateConnector");
  const st = useStore.getState();
  const draft = st.editing?.draft;
  if (!draft?.connector) return;
  const pick = item ? pickFor(st.parts, item) : null;
  const corner = item ? cornerPickFor(st.parts, item) : null;
  const click: GeomClick | null = corner
    ? { kind: "corner", pick: corner }
    : pick
    ? { kind: "part", pick, ...(item?.kind === "edge" ? { points: viewportApi.current?.edgePoints(item.partId, item.index) ?? [] } : {}) }
    : plane
      ? { kind: "plane", plane: { kind: "default", name: plane }, frame: planeFrame({ kind: "default", name: plane }) }
      : null;
  const placed = click ? connectorFromClick(click) : null;
  if (placed && typeof placed !== "string") {
    const { plane: _p, ...rest } = draft.connector;
    st.setDraftField({ connector: { ...rest, ...placed } });
  }
}

export function Toolbar() {
  // A touch screen up to 1300 px wide: icons only (styles.css) and the rarer groups joined, so the tools fit.
  const narrowTouch = useNarrowTouch();
  const editing = useStore((s) => s.editing !== null);
  const canUndo = useStore((s) => s.history.past.length > 0) && !editing;
  const canRedo = useStore((s) => s.history.future.length > 0) && !editing;
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const startCreate = useStore((s) => s.startCreate);
  const editingType = useStore((s) => (s.editing?.mode === "create" ? s.editing.draft.type : null));
  const editingCurve = useStore((s) => (s.editing?.mode === "create" && s.editing.draft.type === "curve" ? s.editing.draft.curve?.kind ?? null : null));
  const editingHollow = useStore((s) => !!s.editing?.draft.hollow);
  const setDraftField = useStore((s) => s.setDraftField);
  const startHollow = () => {
    startCreate("shell");
    const name = useStore.getState().editing?.draft.name ?? "";
    setDraftField({ hollow: true, name: name.replace(/^Shell/, "Hollow") });
  };
  const ready = useStore((s) => s.kernelStatus === "ready");
  const hasSketch = useStore((s) => activeFeatures(s).some((f) => f.type === "sketch"));
  // A flat face selected in the 3D view can be extruded itself (Onshape's).
  const flatFacePicked = useStore((s) => s.selection.some((x) => x.kind === "face" && s.parts.find((p) => p.id === x.partId)?.faceRefs?.[x.index]?.surface === "PLANE"));
  const sketchCount = useStore((s) => activeFeatures(s).filter((f) => f.type === "sketch").length);
  const hasPart = useStore((s) => studioParts(s).length > 0);
  const hasSurface = useStore((s) => studioParts(s).some((p) => p.surface));
  const hasSheet = useStore((s) => studioParts(s).some((p) => !!p.flat));
  const showFlat = useStore((s) => s.showFlat);
  const partCount = useStore((s) => studioParts(s).length);
  const otherStudioParts = useStore((s) => s.parts.some((p) => !p.configuration && p.studioId !== undefined && p.studioId !== activeStudioId(s)));
  const sectionOn = useStore((s) => s.section !== null);
  const printBedOn = useStore((s) => s.printBed !== null);
  const printPanelOn = usePrintPanel((s) => s.open);
  const laserPanelOn = useLaserPanel((s) => s.open);
  const strengthOn = useStrengthPanel((s) => s.open);
  const platform = detectPlatform();
  const finishFirst = "Finish or cancel the open feature first";

  /** A tool that starts a feature of its own type. */
  const feature = (type: FeatureType, label: string, icon: ReactNode, can: boolean, title: string, cannot: string, short?: string): GroupItem => ({
    key: type,
    label,
    short,
    icon,
    onClick: () => startCreate(type),
    disabled: !ready || !can,
    active: editingType === type,
    title: can ? title : cannot,
  });
  const curveItems = Object.fromEntries(
    CURVE_KINDS.map((k): [string, GroupItem] => [
      `curve:${k.kind}`,
      {
        key: `curve:${k.kind}`,
        label: k.label,
        short: k.label.replace(/ curve$/, ""),
        icon: k.kind === "helix" ? <Icons.Coil /> : <Icons.Curve />,
        onClick: () => startCurve(k.kind),
        disabled: !ready,
        active: editingCurve === k.kind,
        title: `${k.label} — ${k.description}`,
      },
    ]),
  ) as Record<`curve:${CurveKind}`, GroupItem>;
  const shapeItems = Object.fromEntries(
    SOLIDS.map((x): [string, GroupItem] => [
      x.type,
      { key: x.type, label: x.label, icon: x.icon, title: `${x.label} — add a ${x.label.toLowerCase()} (a new part, or added to or cut from one)`, onClick: () => startCreate(x.type), disabled: !ready, active: editingType === x.type },
    ]),
  ) as Record<"box" | "cylinder" | "sphere" | "coil", GroupItem>;
  const madePart = "Make a part first";
  const madeSheet = "Make a sheet metal part first";
  const madeSurface = "Make a surface first";

  const tools: Record<Exclude<StudioTool, "namedViews" | "selectFilter">, GroupItem> = {
    undo: { key: "undo", label: "Undo", icon: <Icons.Undo />, onClick: undo, disabled: !canUndo, title: editing ? finishFirst : `Undo (${shortcut(platform, "Z")})` },
    redo: {
      key: "redo",
      label: "Redo",
      icon: <Icons.Redo />,
      onClick: redo,
      disabled: !canRedo,
      title: editing ? finishFirst : `Redo (${shortcut(platform, platform === "mac" ? "Z" : "Y", { shift: platform === "mac" })})`,
    },
    sketch: { key: "sketch", label: "Sketch", icon: <Icons.Sketch />, onClick: startSketchFromSelection, disabled: !ready, title: "Sketch (Shift+S) — select a plane or flat face first, or pick one after" },
    extrude: {
      ...feature("extrude", "Extrude", <Icons.Extrude />, hasSketch || flatFacePicked, "Extrude (Shift+E) — turn a sketch's closed shapes, or a part's flat face, into a solid", "Draw a sketch first (or select a flat face of a part), then extrude it"),
      shortcut: "Shift+E",
    },
    revolve: { ...feature("revolve", "Revolve", <Icons.Revolve />, hasSketch, "Revolve (Shift+W) — spin a sketch's closed shapes around a line, for round parts", "Draw a sketch first, then revolve it"), shortcut: "Shift+W" },
    sweep: feature(
      "sweep",
      "Sweep",
      <Icons.Sweep />,
      sketchCount >= 1,
      "Sweep — carry a sketch's shape along a path: another sketch, a curve (a helix for a spring) or part edges",
      "Draw a sketch of the shape first (and a path: another sketch, a curve or part edges)",
    ),
    loft: feature("loft", "Loft", <Icons.Loft />, sketchCount >= 2, "Loft — a smooth solid joining shapes on different sketches", "Draw shapes on two or more sketches (on different planes) first"),
    fillet: { ...feature("fillet", "Fillet", <Icons.Fillet />, hasPart, "Fillet (Shift+F) — round off edges. Select edges first, or pick them after", "Make a part first, then round its edges"), shortcut: "Shift+F" },
    chamfer: feature("chamfer", "Chamfer", <Icons.Chamfer />, hasPart, "Chamfer — bevel edges with a flat cut. Select edges first, or pick them after", "Make a part first, then bevel its edges"),
    fullRound: feature("fullRound", "Full round", <Icons.FullRound />, hasPart, "Full round — round the top of a rib or wall right over, from side to side: click its flat top face", madePart),
    faceBlend: feature("faceBlend", "Face blend", <Icons.Fillet />, hasPart, "Face blend — a rounded blend rolled between two sets of faces, on any parts or surfaces", madePart),
    hole: feature(
      "hole",
      "Hole",
      <Icons.Hole />,
      hasPart,
      "Hole — drill plain, counterbored, countersunk or tapped holes: click a flat face where each goes, or use a sketch's points",
      "Make a part first, then click a face where the holes go",
    ),
    thread: feature("thread", "Thread", <Icons.Thread />, hasPart, "Thread — cut a screw thread round a rod (bolt) or inside a hole (nut)", madePart),
    shell: { ...feature("shell", "Shell", <Icons.Shell />, hasPart, "Shell — hollow out a part, leaving the faces you click open (usually the top)", "Make a part first, then hollow it out"), active: editingType === "shell" && !editingHollow },
    hollow: {
      key: "hollow",
      label: "Hollow",
      icon: <Icons.Hollow />,
      onClick: startHollow,
      disabled: !ready || !hasPart,
      active: editingType === "shell" && editingHollow,
      title: hasPart ? "Hollow — hollow out a part with every face kept, sealed inside (a set wall thickness all round)" : "Make a part first, then hollow it out",
    },
    rib: feature("rib", "Rib", <Icons.Rib />, hasPart && hasSketch, "Rib — a thin strengthening wall along a sketch's lines, filling the space up to the part", "Make a part, then sketch the rib's line(s)"),
    draft: feature("draft", "Draft", <Icons.Draft />, hasPart, "Draft — taper faces so the part pulls out of a mould", madePart),
    moveFace: feature("moveFace", "Move face", <Icons.MoveFace />, hasPart, "Move face — push faces out or in (round ones too), slide them along, or turn them", madePart),
    replaceFace: feature("replaceFace", "Replace face", <Icons.ReplaceFace />, hasPart, "Replace face — move flat faces onto another face or plane parallel to them (to line parts up)", madePart),
    deleteFace: feature("deleteFace", "Delete face", <Icons.DeleteFace />, hasPart, "Delete face — remove fillets, chamfers, holes or bosses and close the gap", madePart),
    modifyFillet: feature("modifyFillet", "Modify fillet", <Icons.ModifyFillet />, hasPart, "Modify fillet — give rounded edges a new radius, or take them off (on imported parts too)", madePart),
    transform: feature(
      "transform",
      "Move",
      <Icons.Move />,
      hasPart,
      "Move / copy — move or turn a part, or a copy of it. Select the part first, or pick it after",
      "Make a part first, then move it",
    ),
    linearPattern: feature("linearPattern", "Linear pattern", <Icons.LinearPattern />, hasPart, "Linear pattern — repeat features, faces or parts in a row, evenly spaced", "Make a part first, then repeat its features", "Pattern"),
    circularPattern: feature("circularPattern", "Circular pattern", <Icons.CircularPattern />, hasPart, "Circular pattern — repeat features, faces or parts around an axis, e.g. a ring of holes", "Make a part first, then repeat its features", "Circular"),
    curvePattern: feature("curvePattern", "Curve pattern", <Icons.CurvePattern />, hasPart && hasSketch, "Curve pattern — repeat features along a path drawn in a sketch", "Make a part and sketch a path first", "Curve"),
    mirror: feature("mirror", "Mirror", <Icons.Mirror />, hasPart, "Mirror — copy features to the other side of a plane", "Make a part first, then mirror its features"),
    boolean: feature("boolean", "Boolean", <Icons.Boolean />, partCount >= 2, "Boolean — join parts into one, cut parts with others, or keep just where they overlap", "Make at least two parts first"),
    split: feature("split", "Split", <Icons.Split />, hasPart, "Split — cut a part in two along a plane, a flat face or a surface, or split faces into pieces", madePart),
    composite: feature(
      "composite",
      "Composite part",
      <Icons.Composite />,
      partCount >= 2,
      "Composite part — group parts into one that's picked, coloured, exported and put in assemblies together (they stay separate pieces inside)",
      "Make two or more parts first",
      "Composite",
    ),
    simplify: feature(
      "simplify",
      "Simplify part",
      <Icons.Simplify />,
      partCount >= 1,
      "Simplify part — tidy a part made of triangles (an STL, say) into real flat and round faces you can pick, fillet and measure",
      "Make or import a part first",
      "Simplify",
    ),
    deletePart: feature("deletePart", "Delete part", <Icons.Trash />, partCount >= 1, "Delete part — remove whole parts from here on (select them in the Parts list first, or click them)", madePart),
    plane: {
      key: "plane",
      label: "Plane",
      icon: <Icons.Plane />,
      onClick: startPlaneFromSelection,
      disabled: !ready,
      active: editingType === "plane",
      title: "Plane — a construction plane to sketch on: a distance from a plane or flat face, tilted, halfway between two faces, through points, square to an edge…",
    },
    mateConnector: {
      key: "mateConnector",
      label: "Mate connector",
      short: "Connector",
      icon: <Icons.MateConnector />,
      onClick: startMateConnectorFromSelection,
      disabled: !ready,
      active: editingType === "mateConnector",
      title: "Mate connector — a point with its own directions on a face, edge or corner, belonging to a part: mate to it in assemblies, move parts by it, or sketch on it",
    },
    ...curveItems,
    fill: feature(
      "fill",
      "Fill",
      <Icons.Fill />,
      hasPart,
      "Fill — a surface spanning a ring of edges (flat, or a smooth patch), as a new surface part. Tick Surface in Extrude, Revolve, Sweep or Loft for other surfaces",
      madePart,
    ),
    boundary: feature(
      "boundary",
      "Boundary surface",
      <Icons.Fill />,
      hasPart || hasSketch,
      "Boundary surface — a surface through curves round its edges in two directions (part edges, curves or sketches); an edge's side can meet its face smoothly",
      "Make a part, a sketch or a curve first",
      "Boundary",
    ),
    thicken: feature("thicken", "Thicken", <Icons.Thicken />, hasPart, "Thicken — grow flat faces, or a whole surface, into a solid of a set thickness", madePart),
    enclose: feature(
      "enclose",
      "Enclose",
      <Icons.Enclose />,
      hasSurface,
      "Enclose — close surfaces up into one solid (they must meet all the way round)",
      "Make a surface first (tick Surface in Extrude, Revolve, Sweep or Loft, or use Fill)",
    ),
    extendSurface: feature("extendSurface", "Extend surface", <Icons.ExtendSurface />, hasSurface, "Extend surface — grow a surface out past its edges, straight on. To trim a surface, use Split with a plane", madeSurface, "Extend"),
    ruled: feature("ruled", "Ruled surface", <Icons.Ruled />, hasPart, "Ruled surface — straight strips swept from edges, square to a plane (or tilted), as a new surface part", madePart, "Ruled"),
    offsetSurface: feature("offsetSurface", "Offset surface", <Icons.OffsetSurface />, hasSurface, "Offset surface — a copy of a surface moved a set distance along its normal, as a new surface part", madeSurface, "Offset"),
    frame: feature(
      "frame",
      "Frame",
      <Icons.Frame />,
      hasSketch,
      "Frame — aluminium extrusion, box section, angle, tube or timber along sketch lines, one part per length, corners mitred or butted",
      "Sketch the frame's lines first (each line or arc becomes a length)",
    ),
    trimFrame: feature("trimFrame", "Trim frame", <Icons.TrimFrame />, hasPart, "Trim frame — cut frame members back to a plane, a flat face or another part", "Make a frame first"),
    gusset: feature("gusset", "Gusset", <Icons.Gusset />, hasPart, "Gusset — a triangular plate in the corner between two frame members", "Make a frame first"),
    cutList: {
      key: "cutList",
      label: "Cut list",
      icon: <Icons.CutList />,
      onClick: () => useStore.getState().openDialog("cutList"),
      title: "Cut list — every frame length to cut, its end angles, how many, and the total of each profile to buy (save as CSV)",
    },
    sheetMetal: feature(
      "sheetMetal",
      "Sheet metal",
      <Icons.SheetMetal />,
      hasSketch || hasPart,
      "Sheet metal — a sheet of one thickness from a sketch (or from a part's flat faces), ready to bend flanges off",
      "Sketch the sheet's shape first (a closed outline), or make a part to turn into sheet metal",
    ),
    flange: feature("flange", "Flange", <Icons.Flange />, hasPart, "Flange — bend a wall up (or down) off straight edges of a sheet metal part", madeSheet),
    tab: feature("tab", "Tab", <Icons.Tab />, hasSheet && hasSketch, "Tab — join flat shapes onto a sheet metal wall: sketch them on its face, overlapping its edge", madeSheet),
    bend: feature("bend", "Bend", <Icons.Bend />, hasSheet && hasSketch, "Bend — bend a flat wall along a line sketched on its face (the flat pattern keeps its shape)", madeSheet),
    jog: feature("jog", "Jog", <Icons.Jog />, hasSheet && hasSketch, "Jog — step a flat wall up (or down) along a line sketched on its face: two bends, one each way", madeSheet),
    hem: feature("hem", "Hem", <Icons.Hem />, hasSheet, "Hem — fold straight edges of a sheet metal part back on themselves, for a safe, stiff edge", madeSheet),
    cornerBreak: feature(
      "cornerBreak",
      "Corner break",
      <Icons.CornerBreak />,
      hasSheet,
      "Corner break — round off (or cut off) outside corners of a sheet metal part: click the short edge through the sheet at each corner",
      madeSheet,
    ),
    unfold: {
      key: "unfold",
      label: "Unfold",
      icon: <Icons.Unfold />,
      onClick: () => useStore.getState().setShowFlat(!showFlat),
      disabled: !hasSheet,
      active: showFlat,
      title: hasSheet ? "Unfold — show the sheet metal parts laid out flat in the 3D view (click again to fold them back up)" : madeSheet,
    },
    flatPattern: {
      key: "flatPattern",
      label: "Flat pattern",
      icon: <Icons.FlatPattern />,
      onClick: () => useStore.getState().openDialog("flatPattern"),
      disabled: !hasSheet,
      title: hasSheet ? "Flat pattern — see the sheet metal part laid out flat, and save it as DXF for laser cutting" : madeSheet,
    },
    ...shapeItems,
    fastener: feature(
      "fastener",
      "Fastener",
      <Icons.Bolt />,
      true,
      "Fastener — a standard bolt, screw (socket cap, button head, countersunk, pan head, grub), nut or washer (M3–M12) as a new part, optionally with its thread",
      "",
    ),
    text: feature("text", "Text", <Icons.Text />, true, "Text — raised or engraved lettering on a plane or face (it wraps round round faces)", ""),
    wrap: feature("wrap", "Wrap", <Icons.Wrap />, hasPart, "Wrap — wrap a sketch's shapes (a logo, a pattern) round a round face, raised or engraved", madePart),
    library: {
      key: "library",
      label: "Library",
      icon: <Icons.Library />,
      onClick: () => useStore.getState().openLibrary({ mode: "browse" }),
      disabled: !ready || editing,
      title: editing ? finishFirst : "Design library — ready-made designs (a finger-joint box, a tray, a bracket…) to size and insert as editable features",
    },
    import: {
      key: "import",
      label: "Import",
      icon: <Icons.Import />,
      onClick: () => chooseImportFile(),
      disabled: !ready || editing,
      active: editingType === "import",
      title: editing ? finishFirst : "Import — bring in a STEP, STL, 3MF or OBJ file from another program as a part",
    },
    derived: feature(
      "derived",
      "Derived",
      <Icons.Derived />,
      otherStudioParts,
      "Derived — bring a part from another Part Studio into this one (it updates when the original changes)",
      "Make a part in another Part Studio first",
    ),
    variables: {
      key: "variables",
      label: "Variables",
      icon: <Icons.Variables />,
      onClick: () => useStore.getState().openDialog("variables"),
      disabled: editing,
      title: editing ? finishFirst : "Variables — name sizes (like wall = 2) and use them in any box",
    },
    measuredVariable: {
      key: "measuredVariable",
      label: "Measured variable",
      short: "Measured",
      icon: <Icons.Variables />,
      onClick: () => useStore.getState().startCreate("variable"),
      disabled: !ready,
      active: editingType === "variable",
      title: "Measured variable — a variable whose value is measured from the model (a distance, length, diameter or angle); features after it can use it by name",
    },
    configurations: {
      key: "configurations",
      label: "Configurations",
      short: "Configs",
      icon: <Icons.Configurations />,
      onClick: () => useStore.getState().openDialog("configurations"),
      disabled: editing,
      title: editing ? finishFirst : "Configurations — keep different versions of the design (e.g. Small and Large) and switch between them",
    },
    printCheck: {
      key: "printCheck",
      label: "3D print",
      icon: <Icons.PrintCheck />,
      onClick: togglePrintPanel,
      disabled: !hasPart,
      active: printPanelOn,
      title: "3D print — check for overhangs, thin walls and small holes, choose the face to print on, and save a 3MF for your slicer",
    },
    printBed: {
      key: "printBed",
      label: "Print bed",
      icon: <Icons.PrintBed />,
      onClick: () => (useStore.getState().printBed ? useStore.getState().setPrintBed(null) : startPrintBed()),
      disabled: !hasPart,
      active: printBedOn,
      title: "Print bed — show your 3D printer's bed and build volume under the parts, to check they fit",
    },
    strength: {
      key: "strength",
      label: "Strength",
      icon: <Icons.Strength />,
      onClick: () => toggleStrength(),
      disabled: !hasPart,
      active: strengthOn,
      title: "Strength check — hold faces still, push on others and see how far the part bends and whether it will hold",
    },
    laser: {
      key: "laser",
      label: "Laser",
      icon: <Icons.Laser />,
      onClick: toggleLaser,
      active: laserPanelOn,
      title: "Export for laser — save true-size outlines of faces, parts, sketches or flat patterns to cut, score and engrave, as SVG (for Bambu Studio's laser mode) or DXF",
    },
    picture: {
      key: "picture",
      label: "Picture",
      icon: <Icons.Picture />,
      onClick: () => useStore.getState().openDialog("picture"),
      disabled: !hasPart,
      title: "Save picture — a PNG of the view as it is now, with studio lighting and a soft shadow, to share or show off",
    },
    section: {
      key: "section",
      label: "Section",
      icon: <Icons.Section />,
      onClick: () => (useStore.getState().section ? useStore.getState().setSection(null) : startSection()),
      disabled: !hasPart,
      active: sectionOn,
      title: "Section view — slice the view open to see inside (doesn't change the part)",
    },
    fit: { key: "fit", label: "Fit", icon: <Icons.Fit />, onClick: () => viewportApi.current?.fit(), title: "Zoom to fit (F)" },
  };

  const groups: ReactNode[] = [];
  let run: ReactNode[] = [];
  const endRun = () => {
    if (run.length) groups.push(<div className="tool-group" key={`g${groups.length}`}>{run}</div>);
    run = [];
  };
  for (const entry of narrowTouch ? STUDIO_TOUCH_TOOLBAR : STUDIO_TOOLBAR) {
    if (entry === "|" || entry === "~") {
      endRun();
      groups.push(<div className={entry === "|" ? "tool-divider" : "toolbar-spacer"} key={`d${groups.length}`} />);
      continue;
    }
    const [first] = entry.tools;
    if (entry.tools.length === 1 && first === "namedViews") run.push(<NamedViewsButton key={first} compact />);
    else if (entry.tools.length === 1 && first === "selectFilter") run.push(<SelectFilterButton key={first} compact />);
    else if (entry.tools.length === 1) {
      const t = tools[first as keyof typeof tools];
      run.push(<ToolButton key={first} label={t.label} icon={t.icon} onClick={t.onClick} disabled={t.disabled} active={t.active} title={t.title} iconOnly={ICON_ONLY.has(first)} />);
    } else {
      const breaks = new Set(entry.breaks ?? []);
      run.push(
        <ToolGroupButton
          key={entry.id}
          id={entry.id}
          name={entry.name}
          items={entry.tools.map((k) => ({ ...tools[k as keyof typeof tools], key: k, divider: breaks.has(k) }))}
        />,
      );
    }
  }
  endRun();

  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {groups}
    </div>
  );
}
