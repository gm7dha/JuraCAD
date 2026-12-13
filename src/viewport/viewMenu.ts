/**
 * The 3D view's right-click menus (Onshape's): what a face's menu offers to DO with it, and the menu on empty space.
 * Pure: the rows, in order, with their words — src/app/ViewTools.tsx's SelectOtherMenu runs them with the app's own
 * actions (Sketch, View normal to, Hide, Show only this part, Fit, planes, views). Also Ctrl/⌘ + A's parts.
 */

export type ViewMenuId =
  | "sketchOnFace"
  | "extrudeFace"
  | "viewNormal"
  | "hidePart"
  | "isolatePart"
  | "showAllParts"
  | "fit"
  | "showPlanes"
  | "hidePlanes"
  | "view:front"
  | "view:top"
  | "view:right"
  | "view:iso";

export interface ViewMenuItem {
  id: ViewMenuId;
  label: string;
  title?: string;
  /** A line above it. */
  divider?: boolean;
}

export interface FaceMenuContext {
  /** The face is flat (a sketch, View normal to and Extrude need one). */
  flat: boolean;
  /** The part's name, for the words. */
  part: string;
  /** Some parts are hidden now (Show all parts is offered). */
  someHidden: boolean;
  /** A feature dialog or sketch is open: only looking, no new features. */
  busy: boolean;
}

/** What to do with the face under the pointer (shown above Select other's list). */
export function faceMenuItems(c: FaceMenuContext): ViewMenuItem[] {
  const out: ViewMenuItem[] = [];
  if (!c.busy && c.flat) {
    out.push({ id: "sketchOnFace", label: "New sketch on this face", title: "Start a sketch on this flat face (Shift+S with it selected)" });
    out.push({ id: "extrudeFace", label: "Extrude this face…", title: "Extrude the face itself into a boss — or, with Remove, a pocket (Shift+E with it selected)" });
  }
  if (c.flat) out.push({ id: "viewNormal", label: "View normal to", title: "Look straight at this face (N with it selected)" });
  out.push({ id: "hidePart", label: `Hide ${c.part}`, title: "Hide the part (the eye in the Parts list shows it again)" });
  out.push({ id: "isolatePart", label: "Show only this part", title: "Hide every other part" });
  if (c.someHidden) out.push({ id: "showAllParts", label: "Show all parts" });
  out.push({ id: "fit", label: "Fit (F)", title: "Zoom to show everything" });
  return out;
}

export interface SpaceMenuContext {
  /** Any parts are hidden now. */
  someHidden: boolean;
  /** Any plane (Top, Front, Right or a Plane feature) is shown now: offer to hide them, else to show them. */
  planesShown: boolean;
}

/** Right-click on empty space: looking round and showing things (Onshape's). */
export function spaceMenuItems(c: SpaceMenuContext): ViewMenuItem[] {
  return [
    { id: "fit", label: "Fit (F)", title: "Zoom to show everything" },
    ...(c.someHidden ? [{ id: "showAllParts" as const, label: "Show all parts" }] : []),
    c.planesShown ? { id: "hidePlanes" as const, label: "Hide planes (P)" } : { id: "showPlanes" as const, label: "Show planes (P)" },
    { id: "view:front", label: "Front view (Shift+1)", divider: true },
    { id: "view:top", label: "Top view (Shift+5)" },
    { id: "view:right", label: "Right view (Shift+4)" },
    { id: "view:iso", label: "Isometric view (Shift+7)" },
  ];
}

/** Ctrl/⌘ + A in a Part Studio: every part on show (hidden ones stay unpicked). */
export function selectAllParts(parts: readonly { id: string }[], hidden: readonly string[]): string[] {
  const off = new Set(hidden);
  return parts.filter((p) => !off.has(p.id)).map((p) => p.id);
}
