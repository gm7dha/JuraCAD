/**
 * The drawing tab: a sheet with views of a part (or an assembly) and a title
 * block, its settings panel and toolbar, and saving it as PDF or SVG.
 */
import { putShortening, removeShortening, withShortenings } from "../drawing/shorten";
import { additive, addHeld, shiftHeld } from "../viewport/touchKeys";
import { dimTextOutlines, itemsInBox, rightClickFlip, toggled } from "../drawing/select";
import { withBendTable } from "../drawing/bendTable";
import { guardZoom, sheetWheelFactor, SHEET_MIN_WIDTH, zoomBox } from "../viewport/zoomGuard";
import { eventTime, GestureTracker, gestureOptions, type Gesture } from "../viewport/gestures";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { create } from "zustand";
import { addPage, changePage, FIRST_PAGE, knownPage, missingPartMessage, nextLetterOnAnySheet, pageIds, pageNumber, pageOf, removePage, addedSheetMessage, sameSource } from "../drawing/pages";

import { chooseProjections } from "./projectionChoice";
import { arrangeViews, withProjection, withoutFit, nextRevision, PLACES, projectionKinds, putDimension, putNote, removeDimension, removeNote, SHEET_LABELS, SHEET_SIZES, toggleView, VIEW_KINDS, VIEW_LABELS } from "../drawing/drawing";
import { sheetDxf, sheetsPdf, sheetSvg } from "../drawing/export";
import { autoDimensionSheet } from "../drawing/autoDimension";
import { holeOfCircle, tapSizes } from "../drawing/holeCallouts";
import { describeSymbol, GDT_CHARACTERISTICS, nextDatumLetter, symbolPrims } from "../drawing/symbols";
import { advanceRun, nextLinear, startRun, type LinearKind, type LinearRun } from "../drawing/linearDims";
import { dimStyle, drawingViewKeys, fitDrawing, layoutSheet, offSheetMessage, resizedScale, scaleView, type Projections, type SheetInfo, scaleLabel, STANDARD_SCALES, SHEETS, LINE_STYLES, toSheet as toSheetPoint, fromSheet as fromSheetPoint, type PlacedDim, type Prim, type SheetLayout } from "../drawing/sheet";
import { angleGeometry, arcOf, ARROWABLE, chamferSize, flipArrows, dimPoint, dimensionPaperScale, dragDimension, dragDimensionLabel, FITTABLE, fitOf, placeAngle, drawDimension, withDimPatch, type DimPatch, measureDim, pairFor, placeLength, resolveDim, sameTarget, snapPoints, type DimTarget } from "../drawing/dimensions";
import { newId } from "../model/document";
import { getKernel } from "../kernel/connect";
import type { InstanceInput, PartMesh, ViewProjection } from "../kernel/protocol";
import { activeDrawing, partsInStudio, useLengthUnit, useStore } from "../model/store";
import { fromUnit, lengthNumber } from "../model/units";
import { studiosOf } from "../model/studios";
import { cropRel, MAX_CROP_POINTS, withoutCrop } from "../drawing/crop";
import { addBendTable, addCutListTable, CropsList, DrawingStyleFields, pickCsvTable, TemplatesSection, TitleFieldsEditor } from "./DrawingExtrasPanel";
import type { ViewCrop } from "../model/types";
import type { Shortening, BreakOut, DetailView, Dimension, Drawing, DrawingNote, DrawingRevision, DrawingSymbol, GdtCharacteristic, JuraCADDocument, SectionCut, ViewHost } from "../model/types";
import { addSection, breakOutRequests, hostKindOf, missedSections, viewKey, putBreakOut, removeBreakOut, removeSection, SECTION_HOSTS, sectionRequests, toRel, updateSection } from "../drawing/sections";
import { addDetail, DETAIL_ZOOMS, removeDetail, updateDetail, withDetails } from "../drawing/details";
import { balloonsFor, drawingDate, sheetInfo, sheetParts, viewScales, withViewParts, type DrawingSubject, type SheetPart } from "../drawing/sheetSource";
import { addViewOf, PROJECTED_KINDS, rekeyed, removeViewOf, setViewSource, toggleProjected, viewPartName, viewParts, withoutDimensionsOf } from "../drawing/viewParts";
import { drawingBom } from "../assembly/drawingBom";
import { downloadFile, safeFileName } from "./download";
import { Icons } from "./icons";
import { ToolGroupButton } from "./ToolGroupButton";
import { detectPlatform, shortcut } from "./platform";
import { inPopup } from "./popupGuard";
import { hatchNote, hatchRegion, hatchSources, pathSnapPoints, sketchKeyPoints, sketchNote, sketchPrims, snapSketch, type SketchSnap } from "../drawing/sheetSketch";
import { resizedImage } from "../drawing/sheetImage";
import { ImageNoteProperties, insertSheetImage, SketchNoteProperties, useSketchLook } from "./DrawingSketchPanel";


/** What a drawing sheet can show: each Part Studio's parts, then the assemblies (sub-assemblies are assemblies too). */
function sourceGroups(doc: JuraCADDocument, parts: PartMesh[]): { label: string; items: { value: string; name: string; source: NonNullable<Drawing["source"]> }[] }[] {
  const out: ReturnType<typeof sourceGroups> = [];
  for (const st of studiosOf(doc)) {
    const mine = partsInStudio(parts, st.id);
    if (mine.length) out.push({ label: st.name, items: mine.map((p) => ({ value: `part:${p.id}`, name: p.name, source: { kind: "part", id: p.id } })) });
  }
  const asms = doc.assemblies ?? [];
  if (asms.length) out.push({ label: "Assemblies", items: asms.map((a) => ({ value: `assembly:${a.id}`, name: a.name, source: { kind: "assembly", id: a.id } })) });
  return out;
}

/** The name of what a sheet shows (null when nothing's chosen or it's gone). */
function sourceName(src: Drawing["source"], doc: JuraCADDocument, parts: PartMesh[]): string | null {
  if (!src) return null;
  return src.kind === "part" ? (parts.find((p) => p.id === src.id)?.name ?? null) : (doc.assemblies?.find((a) => a.id === src.id)?.name ?? null);
}

/** Projections already worked out, by drawing sheet (kept while switching tabs). */
const projectionCache = new Map<string, { key: unknown[]; result: Projections }>();
const inFlight = new Map<string, { key: unknown[]; promise: Promise<Projections> }>();
const sameKey = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Which sheet of each drawing is on show (not saved: switching sheets isn't an undo step). */
const useSheetPage = create<{ pages: Record<string, string>; show: (drawingId: string, pageId: string) => void }>((set) => ({
  pages: {},
  show: (drawingId, pageId) => set((s) => ({ pages: { ...s.pages, [drawingId]: pageId } })),
}));
/** The sheet of `d` on show. */
const usePageId = (d: Drawing) => useSheetPage((s) => knownPage(d, s.pages[d.id]));
const pageIdOf = (d: Drawing) => knownPage(d, useSheetPage.getState().pages[d.id]);
/** Where a sheet's views are kept in the cache. */
const cacheIdOf = (d: Drawing, pageId: string) => (pageId === FIRST_PAGE ? d.id : `${d.id}#${pageId}`);

/** Change the sheet of the drawing on show (one undo step). */
function changeShownPage(fn: (d: Drawing) => Drawing) {
  const s = useStore.getState();
  const d = activeDrawing(s);
  if (d) s.changeDrawing((x) => changePage(x, pageIdOf(d), fn));
}

/** What to ask the geometry engine for one part (or assembly) drawn on a sheet. */
function partRequest(drawing: Drawing, subject: DrawingSubject): { key: unknown[]; run: (kernel: ReturnType<typeof getKernel>) => Promise<ViewProjection[]> } {
  // (Sections are asked for separately; details are worked out here from their host views.)
  const kinds = projectionKinds(drawing);
  const sections = sectionRequests(drawing);
  const breakouts = breakOutRequests(drawing);
  const tangent = drawing.tangentEdges !== false;
  const key = [...subject.key, kinds.join(","), drawing.hiddenLines, tangent, JSON.stringify(sections), JSON.stringify(breakouts)];
  return { key, run: (kernel) => kernel.project(subject.partIds, subject.instances, kinds, drawing.hiddenLines, sections, breakouts, tangent) };
}

/**
 * What to ask the geometry engine for a drawing sheet's views (null when its
 * part has gone): its own part's, then each view of another part's (whose
 * views come back under their keys on the sheet; one whose part has gone is
 * left out, and the panel says so).
 */
function projectionRequest(
  drawing: Drawing,
  doc: JuraCADDocument,
  parts: PartMesh[],
): { key: unknown[]; subject: DrawingSubject; drawn: SheetPart[]; run: () => Promise<Projections> } | null {
  const drawn = sheetParts(drawing, doc, parts);
  const subject = drawn[0].subject;
  if (!subject) return null;
  const asks = drawn.filter((p) => p.subject).map((p) => ({ group: p.group, ...partRequest(p.drawing, p.subject!) }));
  const key = asks.length === 1 ? asks[0].key : asks.flatMap((a) => [a.group, ...a.key]);
  const run = () => {
    const kernel = getKernel();
    return kernel.whenIdle().then(async () => {
      const result: Projections = {};
      for (const a of asks) for (const p of rekeyed(await a.run(kernel), a.group)) result[p.kind] = p;
      return result;
    });
  };
  return { key, subject, drawn, run };
}

/** A sheet's views, from the cache or the geometry engine (shared with any request already running). */
function fetchProjections(cacheId: string, req: NonNullable<ReturnType<typeof projectionRequest>>): Promise<Projections> {
  const hit = projectionCache.get(cacheId);
  if (hit && sameKey(hit.key, req.key)) return Promise.resolve(hit.result);
  let job = inFlight.get(cacheId);
  if (!job || !sameKey(job.key, req.key)) {
    const key = req.key;
    const promise = req.run().then((result) => {
      projectionCache.set(cacheId, { key, result });
      return result;
    });
    promise.finally(() => inFlight.get(cacheId)?.promise === promise && inFlight.delete(cacheId)).catch(() => {});
    job = { key, promise };
    inFlight.set(cacheId, job);
  }
  return job.promise;
}

/** The drawing sheet's views from the geometry engine, refreshed when the part or the chosen views change. */
function useProjections(drawing: Drawing, cacheId: string): { projections: Projections | null; subject: string | null; instances?: InstanceInput[]; drawn: SheetPart[]; busy: boolean; error: string | null; upToDate: boolean } {
  const doc = useStore((s) => s.history.present);
  const parts = useStore((s) => s.parts);
  const ready = useStore((s) => s.kernelStatus === "ready");
  const req = projectionRequest(drawing, doc, parts);
  const subject = req?.subject ?? null;
  // The same key object while nothing it's made of changes, so the effect below only runs on real changes.
  const rawKey = req ? req.key : null;
  const keyRef = useRef<unknown[] | null>(null);
  if (!rawKey) keyRef.current = null;
  else if (!keyRef.current || !sameKey(keyRef.current, rawKey)) keyRef.current = rawKey;
  const key = keyRef.current;
  const cached = key ? projectionCache.get(cacheId) : undefined;
  const fresh = cached && key && sameKey(cached.key, key) ? cached.result : null;
  // (Tagged with the sheet it's for: see chooseProjections.)
  const [state, setState] = useState<{ cacheId: string; result: Projections | null; error: string | null; busy: boolean }>({ cacheId, result: fresh, error: null, busy: false });

  useEffect(() => {
    if (!key || !req || !ready) return;
    const hit = projectionCache.get(cacheId);
    if (hit && sameKey(hit.key, key)) {
      setState({ cacheId, result: hit.result, error: null, busy: false });
      return;
    }
    let live = true;
    setState((s) => (s.cacheId === cacheId ? { ...s, busy: true } : { cacheId, result: null, error: null, busy: true }));
    // Share one request between the panel and the sheet.
    fetchProjections(cacheId, { ...req, key }).then(
      (result) => {
        if (live) setState({ cacheId, result, error: null, busy: false });
      },
      (e: unknown) => live && setState({ cacheId, result: null, error: e instanceof Error ? e.message : String(e), busy: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, cacheId]);

  // Never another sheet's views (the sheet stays mounted when switching sheets).
  const shown = chooseProjections(state, cacheId, fresh);
  const base = shown.base;
  const own = state.cacheId === cacheId;
  const detailsKey = JSON.stringify(drawing.details ?? []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shortKey = JSON.stringify(drawing.shortened ?? []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const projections = useMemo(() => (base ? withShortenings(withDetails(base, drawing), drawing) : null), [base, detailsKey, shortKey]);
  // True once the views shown are the ones for the drawing as it is now (not the last ones, kept while new ones are worked out).
  const upToDate = shown.upToDate;
  return { projections, subject: subject?.name ?? null, instances: subject?.instances, drawn: req?.drawn ?? NO_PARTS, busy: own ? state.busy : !fresh, error: own ? state.error : null, upToDate };
}

const NO_PARTS: SheetPart[] = [];

/**
 * A sheet's details with what its views of other parts need (see
 * withViewParts), kept the same object while those don't change.
 */
function useViewPartsInfo(info: SheetInfo, drawn: SheetPart[], bomWeights: boolean | undefined): SheetInfo {
  const doc = useStore((s) => s.history.present);
  const parts = useStore((s) => s.parts);
  const others = drawn.filter((p) => p.group !== null);
  const key = others.length ? JSON.stringify(others.map((p) => [p.group, p.drawing.source, p.subject ? (p.subject.instances ?? p.subject.partIds) : null])) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (key ? withViewParts(info, doc, parts, drawn, bomWeights) : info), [info, key, doc, parts, bomWeights]);
}

/** The sheet as last laid out on screen (for saving). */
let shownSheet: { drawingId: string; pageId: string; layout: SheetLayout; name: string; projections: Projections; info: SheetInfo } | null = null;

/** For the browser smoke test (?smoke): a view's corner and end points on the sheet on show, and its bounds. */
export const drawingSmokeApi = {
  viewPoints(view: string): { points: number[]; bounds: [number, number, number, number] | null } | null {
    const p = shownSheet?.projections[view];
    return p ? { points: [...p.points], bounds: p.bounds } : null;
  },
};

/** The sheet on show, if it's of the drawing `d` and the sheet of it on show. */
const shownFor = (d: Drawing | null) => (d && shownSheet?.drawingId === d.id && shownSheet.pageId === pageIdOf(d) ? shownSheet : null);

/**
 * Which way a dimension's arrows are drawn on the sheet now (for Flip arrows):
 * as the sheet on show drew them, else as set, else as Automatic usually draws
 * them (lengths inside, circles outside).
 */
function arrowsShown(dim: Dimension, d: Pick<Drawing, "dimArrows">): "inside" | "outside" {
  const drawn = shownSheet?.layout.dims.find((x) => x.id === dim.id)?.arrows;
  return drawn ?? dim.arrows ?? d.dimArrows ?? (dim.type === "diameter" || dim.type === "radius" ? "outside" : "inside");
}

/** A view's name as the user knows it: "Front", "3D (isometric)", "Section A", "Auxiliary B", "Detail C". */
function viewName(d: Pick<Drawing, "sections" | "details" | "views">, v: { kind: Drawing["views"][number]["kind"]; key: string }): string {
  if (v.kind === "section") {
    const c = d.sections?.find((x) => `section:${x.id}` === v.key);
    return c?.aux ? `Auxiliary ${c.letter}` : `Section ${c?.letter ?? ""}`;
  }
  if (v.kind === "detail") return `Detail ${d.details?.find((c) => `detail:${c.id}` === v.key)?.letter ?? ""}`;
  return viewPartName(d, v.key, VIEW_LABELS[v.kind], partNameNow);
}

/** The name of a part or assembly in the design now (for naming views of other parts). */
function partNameNow(src: Drawing["source"]): string | null {
  const s = useStore.getState();
  return sourceName(src, s.history.present, s.parts);
}

/** The view a section, cut or detail is drawn on, as the panel names it: "Front", or "Front (Bracket)". */
function hostLabel(d: Pick<Drawing, "sections" | "details" | "views">, host: ViewHost): string {
  return viewPartName(d, host, VIEW_LABELS[hostKindOf(host)], partNameNow);
}

/**
 * A drawing with Fit to sheet's room for its dimensions worked out again (see
 * planFit): done when the user asks — Auto dimension, Arrange, or choosing Fit
 * to sheet — so the sheet never rearranges itself while a dimension is dragged.
 */
function withFit(d: Drawing, projections: Projections | undefined, info: SheetInfo | undefined): Drawing {
  return projections && info ? fitDrawing(d, projections, info) : d;
}

/** Arrange: every view back in its standard place, with room made for the dimensions. */
export function arrangeDrawing() {
  const sheet = shownFor(activeDrawing(useStore.getState()));
  changeShownPage((x) => withFit(arrangeViews(x), sheet?.projections, sheet?.info));
}

const today = () => drawingDate();

/** Auto dimension: add the sizes the drawing sheet needs (see autoDimension.ts). One undo step. */
export function autoDimensionDrawing() {
  const s = useStore.getState();
  const whole = activeDrawing(s);
  const sheet = shownFor(whole);
  if (!whole || !sheet) {
    s.showToast("The drawing isn't ready yet — wait for its views to appear, then try again.", "error");
    return;
  }
  const d = pageOf(whole, sheet.pageId);
  const added = autoDimensionSheet(sheet.projections, d, d.dimensions ?? [], viewScales(d, sheet.layout.scale), () => newId("dm"), d.projection === "third");
  if (!added.length) {
    const hasViews = drawingViewKeys(d).some((k) => k !== "iso" && !k.startsWith("section:"));
    s.showToast(hasViews ? "Nothing more to add — it's already dimensioned." : "Auto dimension needs a front, top or side view.", "info");
    return;
  }
  // Room for the new dimensions round the views: more space beside the 3D view, or one scale
  // smaller (the new rows are spaced for the scale they end up at).
  const existing = d.dimensions ?? [];
  const next = fitDrawing(d, sheet.projections, sheet.info, (scale) => [...existing, ...autoDimensionSheet(sheet.projections, d, existing, viewScales(d, scale), () => newId("dm"), d.projection === "third")]);
  const count = (next.dimensions?.length ?? 0) - existing.length;
  s.changeDrawing((x) => changePage(x, sheet.pageId, () => next));
  s.showToast(`Added ${count} dimension${count === 1 ? "" : "s"}. Drag a number to move it, or select one and press Delete.`, "success");
}

/**
 * Every sheet of a drawing laid out, in order (for a PDF of them all): the
 * one on show as it is, the others from their views (worked out if need be).
 */
async function allSheets(whole: Drawing): Promise<SheetLayout[]> {
  const s = useStore.getState();
  const doc = s.history.present;
  const ids = pageIds(whole);
  const out: SheetLayout[] = [];
  for (const [i, id] of ids.entries()) {
    const shown = shownSheet?.drawingId === whole.id && shownSheet.pageId === id ? shownSheet : null;
    if (shown) {
      out.push(shown.layout);
      continue;
    }
    const page = pageOf(whole, id);
    const req = projectionRequest(page, doc, s.parts);
    if (!req) throw new MissingPart(missingPartMessage(whole, id, !!page.source));
    const base = await fetchProjections(cacheIdOf(whole, id), req);
    const projections = withShortenings(withDetails(base, page), page);
    out.push(layoutSheet(page, projections, withViewParts(sheetInfo(page, doc, s.parts, req.subject.name, req.subject.instances, i + 1, ids.length), doc, s.parts, req.drawn, page.bomWeights)));
  }
  return out;
}

/** A sheet whose part or assembly has gone (its message names the sheet). */
class MissingPart extends Error {}

/**
 * Save the drawing on show: PDF has every sheet (a page each); SVG and DXF
 * hold one picture, so they save the sheet on show.
 */
export async function exportDrawing(format: "pdf" | "svg" | "dxf") {
  const s = useStore.getState();
  const d = activeDrawing(s);
  const sheet = shownFor(d);
  if (!d || !sheet) {
    s.showToast("The drawing isn't ready yet — wait for its views to appear, then try again.", "error");
    return;
  }
  const count = pageIds(d).length;
  const no = pageNumber(d, sheet.pageId);
  const docName = s.history.present.name;
  const base = safeFileName(`${docName} ${d.name}`, "drawing");
  const title = `${docName} — ${d.name}`;
  if (format === "pdf") {
    if (count > 1) s.showToast(`Getting all ${count} sheets ready…`, "info");
    let layouts: SheetLayout[];
    try {
      layouts = await allSheets(d);
    } catch (e) {
      if (e instanceof MissingPart) s.showToast(`Couldn't save the PDF. ${e.message}.`, "error");
      else s.showToast(`Couldn't save the PDF: ${e instanceof Error ? e.message : String(e)}. Check each sheet shows its views, then try again.`, "error");
      return;
    }
    downloadFile(new Blob([sheetsPdf(layouts.map((l) => ({ prims: l.prims, size: l.size })), title) as BlobPart], { type: "application/pdf" }), `${base}.pdf`);
    s.showToast(count > 1 ? `Saved ${base}.pdf (all ${count} sheets, a page each)` : `Saved ${base}.pdf`, "success");
    return;
  }
  // One sheet per SVG or DXF file: named after the sheet when there are several.
  const file = count > 1 ? safeFileName(`${docName} ${d.name} sheet ${no}`, "drawing") : base;
  if (format === "svg") downloadFile(new Blob([sheetSvg(sheet.layout.prims, sheet.layout.size, count > 1 ? `${title} — sheet ${no}` : title)], { type: "image/svg+xml" }), `${file}.svg`);
  else downloadFile(new Blob([sheetDxf(sheet.layout.prims)], { type: "application/dxf" }), `${file}.dxf`);
  s.showToast(count > 1 ? `Saved ${file}.${format} (sheet ${no} of ${count} — switch sheets to save another, or save a PDF for them all)` : `Saved ${file}.${format}`, "success");
}

/** `iconOnly`: Undo and Redo show just their icon, as on the other toolbars (the name is in the tooltip). */
function ToolButton({ label, icon, onClick, disabled, title, iconOnly }: { label: string; icon: ReactNode; onClick?: () => void; disabled?: boolean; title?: string; iconOnly?: boolean }) {
  return (
    <button className={`tool-button${iconOnly ? " icon-only" : ""}`} onClick={onClick} disabled={disabled} title={title ?? label} aria-label={label}>
      {icon}
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

export function DrawingToolbar() {
  const tool = useStore((s) => s.drawingTool);
  const canUndo = useStore((s) => s.history.past.length > 0);
  const canRedo = useStore((s) => s.history.future.length > 0);
  const platform = detectPlatform();
  return (
    <div className="toolbar" role="toolbar" aria-label="Drawing tools">
      <div className="tool-group">
        <ToolButton label="Undo" icon={<Icons.Undo />} onClick={() => useStore.getState().undo()} disabled={!canUndo} title={`Undo (${shortcut(platform, "Z")})`} iconOnly />
        <ToolButton label="Redo" icon={<Icons.Redo />} onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Redo" iconOnly />
      </div>
      <div className="tool-divider" />
      <div className="tool-group">
        <ToolButton label="PDF" icon={<Icons.Export />} onClick={() => exportDrawing("pdf")} title="Save the drawing as a PDF, ready to print or send (true size)" />
        <ToolButton label="SVG" icon={<Icons.Export />} onClick={() => exportDrawing("svg")} title="Save the drawing as an SVG picture (true size, opens in drawing programs)" />
        <ToolButton label="DXF" icon={<Icons.Export />} onClick={() => exportDrawing("dxf")} title="Save the drawing as a DXF file (for other CAD programs, laser cutters and CNC)" />
      </div>
      <div className="tool-divider" />
      <div className="tool-group">
        <ToolGroupButton
          id="drawing-dimensions"
          name="dimension"
          items={(
            [
              ["dimension", "Dimension", <Icons.Dimension key="d" />, "Dimension (D) — click two corners, an edge, or a circle. Drag a dimension's number to move it (hold Shift to move just the number, anywhere); Delete removes it", "D"],
              ["baseline", "Baseline", <Icons.BaselineDim key="b" />, "Baseline — click a datum corner, then the next point, the next… each measured from the datum, stacked outwards. Esc to finish", ""],
              ["chain", "Chain", <Icons.ChainDim key="c" />, "Chain — click a starting corner, then the next point, the next… each measured from the one before, end to end. Esc to finish", ""],
              ["ordinate", "Ordinate", <Icons.OrdinateDim key="o" />, "Ordinate — click a datum corner (0), then the points to label with their distance from it. Esc to finish", ""],
              ["holeCallout", "Hole callout", <Icons.HoleCallout key="h" />, "Hole callout — click a hole to label it with its size, depth, counterbore or countersink, thread and how many there are (e.g. 4× Ø6.6 THRU)", ""],
              ["chamfer", "Chamfer", <Icons.ChamferCallout key="ch" />, "Chamfer — click a chamfer's slanted edge to label its size and angle (e.g. 1 × 45°)", ""],
              ["arcLength", "Arc length", <Icons.ArcLength key="al" />, "Arc length — click an arc (part of a circle) to give the length round it", ""],
            ] as const
          ).map(([t, label, icon, title, key]) => ({
            key: t,
            label,
            icon,
            title,
            shortcut: key || undefined,
            active: tool === t,
            onClick: () => useStore.getState().setDrawingTool(tool === t ? "select" : t),
          }))}
        />
        <ToolGroupButton
          id="drawing-notes"
          name="note"
          items={(
            [
              ["note", "Note", <Icons.Note key="n" />, "Note — click on the sheet to add text (edit it in the panel; drag to move)"],
              ["datum", "Datum", <Icons.Datum key="d" />, "Datum — click the edge or surface it marks, then where the lettered box goes"],
              ["fcf", "Tolerance frame", <Icons.Fcf key="f" />, "Feature control frame (GD&T) — click what it applies to, then where the frame goes; set flatness, position… in the panel"],
              ["finish", "Surface finish", <Icons.SurfaceFinish key="s" />, "Surface finish — click the surface, then where the mark goes; set the roughness (Ra) in the panel"],
            ] as const
          ).map(([t, label, icon, title]) => ({
            key: t,
            label,
            icon,
            title,
            active: tool === t,
            onClick: () => useStore.getState().setDrawingTool(tool === t ? "select" : t),
          }))}
        />
        <ToolGroupButton
          id="drawing-sketch"
          name="sketch"
          items={[
            ...(
              [
                ["sketchLine", "Line", <Icons.Line key="l" />, "Line — click its two ends on the sheet. Ends snap to the views' corners and middles and to other lines (Shift: no snapping); it lines up level or upright with the last point"],
                ["sketchRect", "Rectangle", <Icons.Rectangle key="r" />, "Rectangle — click two opposite corners on the sheet"],
                ["sketchCircle", "Circle", <Icons.Circle key="c" />, "Circle — click its centre, then a point on it"],
                ["sketchArc", "Arc", <Icons.Arc key="a" />, "Arc — click where it starts, where it ends, then a point it passes through"],
                ["sketchPolyline", "Polyline", <Icons.Polyline key="p" />, "Polyline — click point after point; click the first point again to close it, or the last one again (or Enter) to finish"],
                ["hatch", "Hatch region", <Icons.HatchRegion key="h" />, "Hatch region — click inside a closed area (a view's outline, lines you drew, a box in the title block…) to fill it with section hatching"],
              ] as const
            ).map(([t, label, icon, title]) => ({
              key: t,
              label,
              icon,
              title,
              active: tool === t,
              onClick: () => useStore.getState().setDrawingTool(tool === t ? "select" : t),
            })),
            {
              key: "image",
              label: "Insert image",
              icon: <Icons.Picture key="i" />,
              title: "Insert image — put a picture (PNG, JPEG or SVG: a company logo for the title block…) on the sheet. Drag it to move it, drag its corner to resize it; it's saved in the drawing and in PDF and SVG files",
              active: false,
              onClick: () => insertSheetImage(changeShownPage),
              divider: true,
            },
          ]}
        />
        <ToolButton label="Table" icon={<Icons.Table />} onClick={() => pickCsvTable(changeShownPage)} title="Table from a CSV file — put a table (a parts list, a cut list, sizes…) saved from a spreadsheet on the sheet. Drag it to move it; Delete removes it" />
        <ToolButton label="Cut list" icon={<Icons.Table />} onClick={() => addCutListTable(changeShownPage)} title="Cut list — a table of the frame members' lengths (profile, length, end cuts, how many), from the sheet's Part Studio or assembly, kept up to date. Drag it to move it; Delete removes it" />
        <ToolButton label="Bend table" icon={<Icons.Table />} onClick={() => addBendTable(changeShownPage)} title="Bend table — label each bend line on the flat pattern view (B1, B2…) and list its direction, angle, inside radius, K-factor and bend allowance. Drag it to move it" />
        <ToolGroupButton
          id="drawing-views"
          name="section"
          items={(
            [
              ["section", "Section", <Icons.Section key="s" />, "Section — click two points across the front, top or a side view to cut the part open there. Flip or remove sections in the panel"],
              ["auxiliary", "Auxiliary view", <Icons.AuxView key="a" />, "Auxiliary view — click two points along a sloping edge on the front, top or a side view: the part is shown looking square-on to it, so the sloping face is drawn at its true size"],
              ["breakout", "Broken-out", <Icons.BreakOut key="b" />, "Broken-out — click two corners of an area on the front, top or a side view: the part is cut away there to show what's inside (set the depth in the panel)"],
              ["shorten", "Shortened view", <Icons.Shorten key="sh" />, "Shortened view — click two points along a long view (front, top or a side): the stretch between them is taken out so it fits the sheet. Dimensions still show the real length"],
              ["detail", "Detail", <Icons.Detail key="d" />, "Detail — click the middle of a small area on a view, then the circle's size: it's shown again bigger"],
              ["crop", "Crop view", <Icons.Crop key="cr" />, "Crop view — click two corners of a rectangle on a view: only what's inside is drawn (dimensions outside it are hidden). Remove a crop in the panel"],
              ["cropShape", "Crop to a shape", <Icons.CropShape key="cs" />, "Crop to a shape — click points round the part of a view to keep, then click the first point again to close it (make it smooth in the panel)"],
            ] as const
          ).map(([t, label, icon, title]) => ({
            key: t,
            label,
            icon,
            title,
            active: tool === t,
            onClick: () => useStore.getState().setDrawingTool(tool === t ? "select" : t),
          }))}
        />
        <ToolButton
          label="Auto dimension"
          icon={<Icons.AutoDimension />}
          onClick={autoDimensionDrawing}
          title="Auto dimension — add the overall sizes, steps, hole sizes and hole positions the drawing needs, measured from one corner (choosing baseline, chain or ordinate for each row, whichever reads best)"
        />
        <ToolButton
          label="Arrange"
          icon={<Icons.Fit />}
          onClick={arrangeDrawing}
          title="Put every view back in its standard place (making room for the dimensions)"
        />
      </div>
    </div>
  );
}

/** A text box that saves on Enter or when you leave it (one undo step). */
/** A Cut list table: which Part Studio's frame members it lists. */
function CutListNoteProperties({ note, change }: { note: DrawingNote; change: (fn: (d: Drawing) => Drawing) => void }) {
  const doc = useStore((s) => s.history.present);
  const studios = studiosOf(doc);
  const set = (studio: string) => change((d) => putNote(d, { ...note, cutList: studio ? { studio } : {} }));
  return (
    <section className="panel-section">
      <h3>Cut list</h3>
      <p className="panel-hint">The frame members&apos; lengths, worked out afresh each time. Drag it to move it; Delete removes it.</p>
      <label className="field-label">Members of</label>
      <select className="full-select" aria-label="Cut list of" value={note.cutList?.studio ?? ""} onChange={(e) => set(e.target.value)}>
        <option value="">This sheet&apos;s part or assembly</option>
        {studios.map((st) => (
          <option key={st.id} value={st.id}>
            {st.name}
          </option>
        ))}
      </select>
    </section>
  );
}

/** The selected note: its text — or, for a symbol, its settings. */
function NoteProperties({ drawing, change }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void }) {
  const selected = useStore((s) => s.selectedDim);
  const note = drawing.notes?.find((n) => n.id === selected);
  if (!note) return null;
  if (note.sketch) return <SketchNoteProperties note={{ ...note, sketch: note.sketch }} change={change} />;
  if (note.image) return <ImageNoteProperties note={{ ...note, image: note.image }} change={change} />;
  if (note.cutList) return <CutListNoteProperties note={note} change={change} />;
  if (note.table) {
    const rows = note.table.length;
    const cols = Math.max(0, ...note.table.map((r) => r.length));
    return (
      <section className="panel-section">
        <h3>Table</h3>
        <p className="panel-hint">
          {rows} row{rows === 1 ? "" : "s"} × {cols} column{cols === 1 ? "" : "s"}, from a CSV file. Drag it to move it; Delete removes it. To change it, edit the file and put it on again.
        </p>
      </section>
    );
  }
  if (note.symbol) {
    const sym = note.symbol;
    const set = (s: DrawingSymbol) => change((d) => putNote(d, { ...note, symbol: s }));
    return (
      <section className="panel-section">
        <h3>{describeSymbol(sym)}</h3>
        <div className="drawing-fields">
          {sym.kind === "datum" && <TitleField label="Letter" value={sym.letter} onCommit={(v) => set({ ...sym, letter: v.trim().toUpperCase().slice(0, 3) || sym.letter })} />}
          {sym.kind === "finish" && (
            <>
              <TitleField label="Roughness Ra (µm)" value={sym.ra} placeholder="e.g. 1.6" onCommit={(v) => set({ ...sym, ra: v.trim() })} />
              <label className="check-row">
                <input type="checkbox" checked={sym.machined !== false} onChange={(e) => set(e.target.checked ? { kind: "finish", ra: sym.ra } : { ...sym, machined: false })} />
                Machined (material removed)
              </label>
            </>
          )}
          {sym.kind === "fcf" && (
            <>
              <label className="field-label" htmlFor="fcf-characteristic">
                Tolerance
              </label>
              <select id="fcf-characteristic" value={sym.characteristic} onChange={(e) => set({ ...sym, characteristic: e.target.value as GdtCharacteristic })}>
                {GDT_CHARACTERISTICS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
              <TitleField label="Tolerance (mm)" value={sym.tolerance} onCommit={(v) => set({ ...sym, tolerance: v.trim() })} />
              <label className="check-row">
                <input type="checkbox" checked={!!sym.diameter} onChange={(e) => set(e.target.checked ? { ...sym, diameter: true } : (({ diameter: _d, ...rest }) => rest)(sym))} />
                Round zone (Ø)
              </label>
              {GDT_CHARACTERISTICS.find((c) => c.key === sym.characteristic)?.datums &&
                ["Primary datum", "Secondary datum", "Tertiary datum"].map((label, i) => (
                  <TitleField
                    key={label}
                    label={label}
                    value={sym.datums[i] ?? ""}
                    placeholder={i === 0 ? "e.g. A" : "optional"}
                    onCommit={(v) => {
                      const datums = [...sym.datums];
                      datums[i] = v.trim().toUpperCase();
                      set({ ...sym, datums: datums.slice(0, 3) });
                    }}
                  />
                ))}
            </>
          )}
        </div>
        {note.leader && (
          <button className="text-button" onClick={() => change((d) => putNote(d, (({ leader: _l, ...rest }) => rest)(note)))}>
            Remove the leader line
          </button>
        )}
        <p className="dialog-hint">Drag it to move it; Delete removes it.</p>
      </section>
    );
  }
  return (
    <section className="panel-section">
      <h3>Selected note</h3>
      <div className="drawing-fields">
        <TitleField label="Note text" value={note.text} multiline onCommit={(v) => change((d) => (v.trim() ? putNote(d, { ...note, text: v }) : removeNote(d, note.id)))} />
      </div>
      <p className="dialog-hint">One line per row. Drag the note to move it; Delete removes it.</p>
    </section>
  );
}

/** More than one dimension or note selected: how many, and a way to delete them. */
function SeveralSelected({ change }: { change: (fn: (d: Drawing) => Drawing) => void }) {
  const ids = useStore((s) => s.selectedDims);
  const selectDim = useStore((s) => s.selectDim);
  if (ids.length < 2) return null;
  return (
    <section className="panel-section">
      <h3>{ids.length} selected</h3>
      <p className="dialog-hint">Ctrl-click (⌘-click on a Mac) a dimension or note to add or take it away. Delete removes them all.</p>
      <button
        type="button"
        className="text-button"
        onClick={() => {
          change((d) => ids.reduce((acc, id) => removeNote(removeDimension(acc, id), id), d));
          selectDim(null);
        }}
      >
        Delete {ids.length}
      </button>
    </section>
  );
}

/** The selected dimension: text before and after its number, and its tolerance. */
function DimensionProperties({ drawing, change, projections }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void; projections: Projections | null }) {
  const selectedDim = useStore((s) => s.selectedDim);
  const unit = useLengthUnit();
  const dim = drawing.dimensions?.find((d) => d.id === selectedDim);
  if (!dim) return null;
  // What it measures now (for checking a limits-and-fits class against).
  const p = projections?.[dim.view];
  const resolved = p ? resolveDim(dim, p) : null;
  const value = resolved ? measureDim(dim, resolved) : null;
  const fit = dim.limitsFit && value !== null ? fitOf(dim, value) : null;
  const fittable = FITTABLE.has(dim.type) && !dim.callout;
  const round = dim.type === "diameter" || dim.type === "radius";
  const edit = (patch: Partial<Dimension>) =>
    change((d) => ({
      ...d,
      dimensions: d.dimensions?.map((x) => {
        if (x.id !== dim.id) return x;
        const next: Dimension = { ...x, ...patch };
        for (const k of ["prefix", "suffix", "tolerance", "places", "frame", "limitsFit", "along", "arrows", "textAlong", "textAcross", "textAt", "textAngle", "fitText", "reflex", "textR"] as const) if (next[k] === undefined || next[k] === "") delete next[k];
        return next;
      }),
    }));
  const t = dim.tolerance;
  const mode = dim.limitsFit ? "fit" : !t ? "none" : Math.abs(t.plus - t.minus) < 1e-9 ? "sym" : "limits";
  // An angle's tolerance is in degrees; a length's in the design's unit.
  const angle = dim.type === "angle";
  const tolUnit = angle ? "°" : unit;
  const shown = (mm: number) => (angle ? String(Math.round(mm * 100) / 100) : lengthNumber(mm, unit));
  const parse = (v: string) => {
    const n = Number(v.replace(/^[+±−-]/, "").replace(/°$/, "").trim());
    return Number.isFinite(n) ? (angle ? Math.abs(n) : fromUnit(Math.abs(n), unit)) : null;
  };
  return (
    <section className="panel-section">
      <h3>Selected dimension</h3>
      <div className="drawing-fields">
        <TitleField label="Text before" value={dim.prefix ?? ""} placeholder="e.g. 4×" onCommit={(v) => edit({ prefix: v ? `${v.trimEnd()} ` : undefined })} />
        <TitleField label="Text after" value={dim.suffix ?? ""} placeholder="e.g. TYP" onCommit={(v) => edit({ suffix: v ? ` ${v.trimStart()}` : undefined })} />
        {dim.type === "angle" && (
          <label className="check-row" title="Measure the angle round the outside of the corner (360° less the angle between the edges). Or hold Shift and drag the number round into the opposite angle.">
            <input
              type="checkbox"
              checked={!!dim.reflex}
              // (The number goes back to the middle of its new arc.)
              onChange={(e) => edit({ reflex: e.target.checked ? true : undefined, textAngle: undefined, textR: undefined })}
            />
            Measure the outside angle
          </label>
        )}
        {dim.type === "chamfer" && (
          <div className="drawing-field">
            <span className="field-label">Distance measured</span>
            <div className="segmented two" role="radiogroup" aria-label="Distance measured">
              {(
                [
                  ["h", "Across"],
                  ["v", "Up and down"],
                ] as const
              ).map(([way, label]) => {
                const now = resolved?.b ? chamferSize(resolved.a, resolved.b, dim.along).along : (dim.along ?? "h");
                return (
                  <button type="button" key={way} role="radio" aria-checked={now === way} className={now === way ? "selected" : ""} onClick={() => edit({ along: way })}>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {dim.type !== "chamfer" && (
          <div className="drawing-field">
            <span className="field-label">Tolerance</span>
            <div className={`segmented ${fittable ? "four" : "three"}`} role="radiogroup" aria-label="Tolerance">
              {(
                [
                  ["none", "None", "No tolerance"],
                  ["sym", "±", "The same amount over or under"],
                  ["limits", "+ / −", "Different amounts over and under"],
                  ...(fittable ? ([["fit", "Fit", "A limits-and-fits class (ISO 286) such as H7, g6 or H7/g6"]] as const) : []),
                ] as const
              ).map(([m, label, tip]) => (
                <button
                  type="button"
                  key={m}
                  role="radio"
                  title={tip}
                  aria-checked={mode === m}
                  className={mode === m ? "selected" : ""}
                  onClick={() => {
                    const d = angle ? 0.5 : unit === "in" ? 0.127 : 0.1;
                    if (m === "none") edit({ tolerance: undefined, limitsFit: undefined });
                    else if (m === "fit") edit({ tolerance: undefined, limitsFit: dim.limitsFit ?? { class: dim.type === "diameter" ? "H7" : "h7" } });
                    else if (m === "sym") edit({ limitsFit: undefined, tolerance: { plus: t?.plus ?? d, minus: t?.plus ?? d } });
                    else edit({ limitsFit: undefined, tolerance: { plus: t?.plus ?? d, minus: t && mode === "limits" ? t.minus : 0 } });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {dim.limitsFit && (
          <>
            <TitleField
              label="Class or fit"
              value={dim.limitsFit.class}
              placeholder="e.g. H7, g6 or H7/g6"
              onCommit={(v) => {
                const cls = v.replace(/\s+/g, "");
                if (cls) edit({ limitsFit: { ...dim.limitsFit!, class: cls } });
              }}
            />
            <label className="check-row" title="Also show the largest and smallest sizes the class allows, one above the other">
              <input
                type="checkbox"
                checked={!!dim.limitsFit.limits}
                onChange={(e) => edit({ limitsFit: e.target.checked ? { ...dim.limitsFit!, limits: true } : { class: dim.limitsFit!.class } })}
              />
              Show the largest and smallest sizes
            </label>
            {fit?.error ? (
              <p className="panel-hint warn-text" role="note">
                {fit.error}
              </p>
            ) : (
              <p className="panel-hint">Capital letters are holes (H7), small letters shafts (g6); a fit is both, hole first (H7/g6), and shows stacked.</p>
            )}
          </>
        )}
        {t && !dim.limitsFit && dim.type !== "chamfer" && (
          <TitleField
            label={mode === "sym" ? `Tolerance ± (${tolUnit})` : `Plus (${tolUnit})`}
            value={shown(t.plus)}
            onCommit={(v) => {
              const n = parse(v);
              if (n !== null) edit({ tolerance: { plus: n, minus: mode === "sym" ? n : t.minus } });
            }}
          />
        )}
        {t && mode === "limits" && dim.type !== "chamfer" && (
          <TitleField
            label={`Minus (${tolUnit})`}
            value={shown(t.minus)}
            onCommit={(v) => {
              const n = parse(v);
              if (n !== null) edit({ tolerance: { plus: t.plus, minus: n } });
            }}
          />
        )}
        {ARROWABLE.has(dim.type) && (
          <div className="drawing-field">
            <span className="field-label">Arrows</span>
            <div className="segmented three" role="radiogroup" aria-label="Arrows">
              {(
                [
                  [undefined, drawing.dimArrows ? "Same as drawing" : "Automatic", drawing.dimArrows ? `As set for the whole drawing (${drawing.dimArrows})` : "Inside when there's room, else outside"],
                  ["inside", "Inside", round ? "Inside the circle, pointing out to its edge (on a small circle they may not fit)" : "Between the extension lines, pointing out (on a short dimension they may not fit)"],
                  ["outside", "Outside", round ? "Outside the circle, pointing in to its edge" : "Outside the extension lines, pointing in, on a short line"],
                ] as const
              ).map(([a, label, tip]) => (
                <button type="button" key={label} role="radio" title={tip} aria-checked={dim.arrows === a} className={dim.arrows === a ? "selected" : ""} onClick={() => edit({ arrows: a })}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="text-button" title="Turn the arrows the other way (or right-click the dimension's number on the sheet)" onClick={() => edit({ arrows: flipArrows(arrowsShown(dim, drawing)) })}>
              Flip arrows
            </button>
          </div>
        )}
        {(dim.textAlong || dim.textAcross || dim.textAt || dim.textAngle) && (
          <div className="drawing-field">
            <button type="button" className="text-button" title="Put the number back where it goes by itself (the dimension line stays where it is)" onClick={() => edit({ textAlong: undefined, textAcross: undefined, textAt: undefined, textAngle: undefined, fitText: undefined })}>
              Put the number back
            </button>
          </div>
        )}
        <div className="drawing-field">
          <label htmlFor="dim-places">Decimal places</label>
          <select id="dim-places" value={dim.places === undefined ? "" : String(dim.places)} onChange={(e) => edit({ places: e.target.value === "" ? undefined : Number(e.target.value) })}>
            <option value="">Same as the drawing</option>
            {PLACES.map((n) => (
              <option key={n} value={String(n)}>
                {n === 0 ? "None (whole numbers)" : `${n} (${(0).toFixed(n)})`}
              </option>
            ))}
          </select>
        </div>
        {!dim.callout && (
          <div className="drawing-field">
            <span className="field-label">Box round the number</span>
            <div className="segmented three" role="radiogroup" aria-label="Box round the number">
              {(
                [
                  [undefined, "None", "Just the number"],
                  ["basic", "Exact (basic)", "A box: the exact (basic) size, with its tolerance given by a GD&T frame"],
                  ["inspection", "Inspect", "A rounded box: an inspection dimension — measure this one when checking the part"],
                ] as const
              ).map(([f, label, tip]) => (
                <button type="button" key={label} role="radio" title={tip} aria-checked={dim.frame === f} className={dim.frame === f ? "selected" : ""} onClick={() => edit({ frame: f })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <p className="dialog-hint">Drag its number to move it (Shift to move just the number). Delete removes it.</p>
    </section>
  );
}

/**
 * The "+ Sheet" menu: an empty sheet of the part this sheet shows, or a sheet
 * of any part or assembly, starting with the usual views.
 */
function AddSheetMenu({ whole, pageId, subject, onClose }: { whole: Drawing; pageId: string; subject: string | null; onClose: () => void }) {
  const doc = useStore((s) => s.history.present);
  const parts = useStore((s) => s.parts);
  useEffect(() => {
    // Clicking anywhere else, or Esc, closes it.
    const away = (e: PointerEvent) => !(e.target instanceof Element && e.target.closest(".drawing-add-sheet-menu, .drawing-add-sheet-button")) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  const add = (source?: Drawing["source"]) => {
    onClose();
    const st = useStore.getState();
    const id = newId("pg");
    const n = pageIds(whole).length + 1;
    st.changeDrawing((d) => addPage(d, id, pageId, source));
    useSheetPage.getState().show(whole.id, id);
    st.selectDim(null);
    st.showToast(addedSheetMessage(whole, n, source, source ? sourceName(source, doc, parts) : null), "success");
  };
  return (
    <div className="drawing-add-sheet-menu" role="menu" aria-label="Add a sheet">
      <button type="button" role="menuitem" className="menu-item" onClick={() => add()}>
        Empty sheet{subject ? ` of ${subject}` : ""}
      </button>
      <div className="menu-heading">Or a sheet of…</div>
      {sourceGroups(doc, parts).map((g) => (
        <div key={g.label} role="group" aria-label={g.label}>
          <div className="menu-group">{g.label}</div>
          {g.items.map((it) => (
            <button type="button" role="menuitem" key={it.value} className="menu-item" onClick={() => add(it.source)}>
              {it.name}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function TitleField({ label, value, placeholder, multiline, onCommit }: { label: string; value: string; placeholder?: string; multiline?: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `drawing-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const commit = () => text !== value && onCommit(text);
  return (
    <div className="drawing-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea id={id} value={text} rows={3} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} />
      ) : (
        <input
          id={id}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      )}
    </div>
  );
}

export function DrawingPanel({ drawing: whole }: { drawing: Drawing }) {
  const unit = useLengthUnit();
  const doc = useStore((s) => s.history.present);
  const parts = useStore((s) => s.parts);
  // Everything here works on the sheet on show (the title block and settings are shared by every sheet).
  const pageId = usePageId(whole);
  const drawing = useMemo(() => pageOf(whole, pageId), [whole, pageId]);
  const change = changeShownPage;
  const { projections, subject, upToDate, drawn } = useProjections(drawing, cacheIdOf(whole, pageId));
  // The scale "Fit to sheet" picks (with any room it keeps for dimensions).
  const ownInfo = useMemo<SheetInfo>(() => ({ designName: "", subject: "", date: "", bom: drawingBom(drawing, doc, parts), taps: tapSizes(doc, drawing) }), [drawing, doc, parts]);
  const info = useViewPartsInfo(ownInfo, drawn, drawing.bomWeights);
  const auto = useMemo(() => (projections ? layoutSheet({ ...drawing, scale: undefined }, projections, info) : null), [drawing, projections, info]);
  const sourceValue = drawing.source ? `${drawing.source.kind}:${drawing.source.id}` : "";

  return (
    <aside className="side-panel drawing-panel" aria-label="Drawing settings">
      <SeveralSelected change={change} />
      <DimensionProperties drawing={drawing} change={change} projections={projections} />
      <NoteProperties drawing={drawing} change={change} />
      <section className="panel-section">
        <h3>Drawing</h3>
        <div className="drawing-fields">
          {pageIds(whole).length > 1 && (
            <p className="panel-hint">
              Sheet {pageNumber(whole, pageId)} of {pageIds(whole).length}: what it draws, its paper size, scale, views, dimensions, title and part number are its own; the rest is shared by every sheet.
            </p>
          )}
          <div className="drawing-field">
            <label htmlFor="drawing-source">{pageIds(whole).length > 1 ? "This sheet draws" : "Drawing of"}</label>
            <select
              id="drawing-source"
              value={sourceValue}
              onChange={(e) => {
                const [kind, ...rest] = e.target.value.split(":");
                const id = rest.join(":");
                const source: Drawing["source"] = kind === "part" || kind === "assembly" ? { kind, id } : null;
                // Another part: its dimensions measured the one shown till now (a missing part's are kept for a remade one).
                change((d) => {
                  const moved = { ...arrangeViews(d), source };
                  return subject && !sameSource(d.source, source) ? withoutDimensionsOf(moved, null) : moved;
                });
              }}
            >
              {!drawing.source && <option value="">Choose a part…</option>}
              {drawing.source && !subject && <option value={sourceValue}>(missing — choose another)</option>}
              {sourceGroups(doc, parts).map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((it) => (
                    <option key={it.value} value={it.value}>
                      {it.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <DrawingStyleFields drawing={drawing} change={(fn) => change((d) => withFit(fn(d), projections ?? undefined, info))} part="standard" />
          <div className="drawing-field">
            <label htmlFor="drawing-sheet">Paper size</label>
            <select id="drawing-sheet" value={drawing.sheet} onChange={(e) => change((d) => withFit({ ...arrangeViews(d), sheet: e.target.value as Drawing["sheet"] }, projections ?? undefined, info))}>
              {SHEET_SIZES.map((size) => (
                <option key={size} value={size}>
                  {SHEET_LABELS[size]}
                </option>
              ))}
            </select>
          </div>
          <div className="drawing-field">
            <span className="field-label">Views arranged</span>
            <div className="segmented two" role="radiogroup" aria-label="Projection">
              {(
                [
                  [false, "First angle", "ISO (UK, Europe, most of the world): the top view goes below the front view, the right view to its left. Switching puts the lined-up views back in place; 3D, section and detail views you moved stay put."],
                  [true, "Third angle", "US (ANSI): the top view goes above the front view, the right view to its right. Switching puts the lined-up views back in place; 3D, section and detail views you moved stay put."],
                ] as const
              ).map(([third, label, tip]) => (
                <button
                  type="button"
                  key={label}
                  role="radio"
                  title={tip}
                  aria-checked={(drawing.projection === "third") === third}
                  className={(drawing.projection === "third") === third ? "selected" : ""}
                  onClick={() => {
                    // (Every sheet's lined-up views go back to their places; nothing when it isn't changing.)
                    if ((drawing.projection === "third") === third) return;
                    useStore.getState().changeDrawing((w) => changePage(withProjection(w, third), pageId, (p) => withFit(p, projections ?? undefined, info)));
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="drawing-field">
            <label htmlFor="drawing-scale">Scale</label>
            <select
              id="drawing-scale"
              value={drawing.scale ? String(drawing.scale) : "fit"}
              onChange={(e) =>
                change((d) => {
                  const { scale: _old, ...rest } = arrangeViews(d);
                  return e.target.value === "fit" ? withFit(rest, projections ?? undefined, info) : { ...withoutFit(rest), scale: Number(e.target.value) };
                })
              }
            >
              <option value="fit">Fit to sheet{auto ? ` (${scaleLabel(auto.scale)})` : ""}</option>
              {STANDARD_SCALES.map((sc) => (
                <option key={sc} value={String(sc)}>
                  {scaleLabel(sc)}
                </option>
              ))}
            </select>
          </div>
          <div className="drawing-field">
            <label htmlFor="drawing-places">Dimension decimals</label>
            <select
              id="drawing-places"
              value={drawing.places === undefined ? "" : String(drawing.places)}
              onChange={(e) =>
                change((d) => {
                  const { places: _old, ...rest } = d;
                  return e.target.value === "" ? rest : { ...rest, places: Number(e.target.value) };
                })
              }
            >
              <option value="">As needed ({unit === "in" ? "up to 3" : "up to 2"})</option>
              {PLACES.map((n) => (
                <option key={n} value={String(n)}>
                  {n === 0 ? "None (whole numbers)" : `Always ${n} (${(0).toFixed(n)})`}
                </option>
              ))}
            </select>
          </div>
          <label className="check-row" title={unit === "in" ? "Each size also in millimetres, in brackets: 1.575 [40]" : "Each size also in inches, in brackets: 40 [1.575]"}>
            <input
              type="checkbox"
              checked={!!drawing.dualUnits}
              onChange={(e) =>
                change((d) => {
                  const { dualUnits: _old, ...rest } = d;
                  return e.target.checked ? { ...rest, dualUnits: true } : rest;
                })
              }
            />
            Sizes in {unit === "in" ? "millimetres" : "inches"} too
          </label>
          <DrawingStyleFields drawing={drawing} change={change} part="numbers" />
          <div className="drawing-field">
            <label htmlFor="drawing-arrows">Dimension arrows</label>
            <select
              id="drawing-arrows"
              title="Where the arrows go on dimensions that don't have their own setting"
              value={drawing.dimArrows ?? ""}
              onChange={(e) =>
                change((d) => {
                  const { dimArrows: _old, ...rest } = d;
                  return e.target.value === "inside" || e.target.value === "outside" ? { ...rest, dimArrows: e.target.value } : rest;
                })
              }
            >
              <option value="">Automatic (inside when there's room)</option>
              <option value="inside">Inside, pointing out</option>
              <option value="outside">Outside, pointing in</option>
            </select>
          </div>
        </div>
      </section>
      <section className="panel-section">
        <h3>Views</h3>
        <div className="drawing-views">
          {VIEW_KINDS.map((k) => (
            <label key={k} className="check-row">
              <input type="checkbox" checked={drawing.views.some((v) => v.kind === k && !v.source && !v.parent)} onChange={() => change((d) => toggleView(d, k))} />
              {VIEW_LABELS[k]}
            </label>
          ))}
          <label className="check-row">
            <input type="checkbox" checked={drawing.hiddenLines} onChange={(e) => change((d) => ({ ...d, hiddenLines: e.target.checked }))} />
            Show hidden lines (dashed)
          </label>
          <label className="check-row" title="The lines where a rounded edge (fillet) or curved face meets a flat face smoothly. Hide them for a cleaner look.">
            <input
              type="checkbox"
              checked={drawing.tangentEdges !== false}
              onChange={(e) =>
                change((d) => {
                  const { tangentEdges: _old, ...rest } = d;
                  return e.target.checked ? rest : { ...rest, tangentEdges: false };
                })
              }
            />
            Show tangent edges (where rounds meet flat faces)
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={drawing.centreLines !== false}
              onChange={(e) =>
                change((d) => {
                  const { centreLines: _old, ...rest } = d;
                  return e.target.checked ? rest : { ...rest, centreLines: false };
                })
              }
            />
            Centre lines on holes and round parts
          </label>
          <label className="check-row" title="Threads drawn the standard way: a thin three-quarter circle seen end-on, thin lines along the thread seen from the side — on tapped holes, threaded rods and fasteners">
            <input
              type="checkbox"
              checked={drawing.threadSymbols !== false}
              onChange={(e) =>
                change((d) => {
                  const { threadSymbols: _old, ...rest } = d;
                  return e.target.checked ? rest : { ...rest, threadSymbols: false };
                })
              }
            />
            Thread symbols (bolts, rods, tapped holes)
          </label>
          <label className="check-row" title="Tag each hole on the top view (or the first view showing holes) and list where it is and its size in a table">
            <input
              type="checkbox"
              checked={drawing.holeTable === true}
              onChange={(e) =>
                change((d) => {
                  const { holeTable: _old, holeTableAt: _at, ...rest } = d;
                  return e.target.checked ? { ...rest, holeTable: true } : rest;
                })
              }
            />
            Hole table
          </label>
          {(drawing.bendTable || drawing.views.some((v) => v.kind === "flat")) && (
            <label className="check-row" title="Label each bend line on the flat pattern view (B1, B2…) and list its direction, angle, inside radius, K-factor and bend allowance in a table">
              <input type="checkbox" checked={drawing.bendTable === true} onChange={(e) => change((d) => withBendTable(d, e.target.checked))} />
              Bend table
            </label>
          )}
          {drawing.bendTable && (
            <p className="panel-hint">
              {drawing.bendTableAt ? (
                <>
                  Drag the table to move it.{" "}
                  <button type="button" className="text-button small-text" onClick={() => change((d) => (({ bendTableAt: _at, ...rest }) => rest)(d))}>
                    Put it back above the title block
                  </button>
                </>
              ) : (
                "Drag the bend table anywhere on the sheet to give the views its room."
              )}
            </p>
          )}
          {drawing.holeTable && (
            <p className="panel-hint">
              {drawing.holeTableAt ? (
                <>
                  Drag the table to move it.{" "}
                  <button type="button" className="text-button small-text" onClick={() => change((d) => (({ holeTableAt: _at, ...rest }) => rest)(d))}>
                    Put it back above the title block
                  </button>
                </>
              ) : (
                "A long table wraps into columns. Drag it anywhere on the sheet to give the views its room."
              )}
            </p>
          )}
          {drawing.source?.kind === "assembly" && (
            <label className="check-row">
              <input
                type="checkbox"
                checked={drawing.balloons !== false}
                onChange={(e) =>
                  change((d) => {
                    const { balloons: _old, ...rest } = d;
                    return e.target.checked ? rest : { ...rest, balloons: false };
                  })
                }
              />
              Numbered balloons (match the parts list)
            </label>
          )}
          {drawing.source?.kind === "assembly" && (
            <label className="check-row">
              <input
                type="checkbox"
                checked={!!drawing.exploded}
                onChange={(e) =>
                  change((d) => {
                    const { exploded: _old, ...rest } = arrangeViews(d);
                    return e.target.checked ? { ...rest, exploded: true } : rest;
                  })
                }
              />
              Exploded (parts spread apart)
            </label>
          )}
          {drawing.source?.kind === "assembly" && (
            <label className="check-row" title="What each part weighs, made solid in its material (set in the Part Studio's parts list) — less infill weighs less">
              <input
                type="checkbox"
                checked={!!drawing.bomWeights}
                onChange={(e) =>
                  change((d) => {
                    const { bomWeights: _old, ...rest } = d;
                    return e.target.checked ? { ...rest, bomWeights: true } : rest;
                  })
                }
              />
              Show weights in the parts list
            </label>
          )}
        </div>
      </section>
      <OtherPartViews drawing={drawing} change={change} drawn={drawn} />
      <ViewScales drawing={drawing} change={change} sheetScale={auto && !drawing.scale ? auto.scale : (drawing.scale ?? null)} projections={projections} info={info} />
      <SectionsList drawing={drawing} change={change} missed={missedSections(drawing, projections, upToDate)} />
      <DetailsList drawing={drawing} change={change} />
      <BreakOutsList drawing={drawing} change={change} />
      <ShortenedList drawing={drawing} change={change} />
      <CropsList drawing={drawing} change={change} name={(key, kind) => viewName(drawing, { key, kind })} />
      <RevisionsList drawing={drawing} change={change} />
      <section className="panel-section">
        <h3>Title block</h3>
        <div className="drawing-fields">
          <TitleField label="Title" value={drawing.title.title ?? ""} placeholder={subject ?? ""} onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, title: v.trim() || undefined } }))} />
          <TitleField label="Part number" value={drawing.title.partNumber ?? ""} placeholder="e.g. BRK-001" onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, partNumber: v.trim() || undefined } }))} />
          <TitleField label="Drawn by" value={drawing.title.drawnBy ?? ""} onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, drawnBy: v.trim() || undefined } }))} />
          <TitleField label="Company" value={drawing.title.company ?? ""} placeholder="Your name or workshop" onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, company: v.trim() || undefined } }))} />
          <TitleField label="Material" value={drawing.title.material ?? ""} placeholder="e.g. Nylon PA12, Stainless 316" onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, material: v.trim() || undefined } }))} />
          <TitleField label="Notes" multiline value={drawing.title.notes ?? ""} placeholder="One note per line" onCommit={(v) => change((d) => ({ ...d, title: { ...d.title, notes: v.trim() || undefined } }))} />
        </div>
        <TitleFieldsEditor drawing={drawing} change={change} />
      </section>
      <TemplatesSection drawing={drawing} pageId={pageId} />
    </aside>
  );
}

/**
 * A view at its own scale (undefined = the sheet's). A view moved by hand goes
 * back to its own place if, at the new size, it would cover another view or
 * run off the paper (see scaleView).
 */
function withViewScale(d: Drawing, viewId: string, scale: number | undefined, projections: Projections | null, info: SheetInfo): Drawing {
  const plain = withoutFit(d);
  if (projections) return scaleView(plain, viewId, scale, projections, info);
  return {
    ...plain,
    views: plain.views.map((x) => {
      if (x.id !== viewId) return x;
      const { scale: _old, ...rest } = x;
      return scale ? { ...rest, scale } : rest;
    }),
  };
}

/**
 * Views of other parts (as in Onshape, each view can show its own part or
 * assembly): add one, choose what it shows, tick the views projected from it,
 * or remove it with everything drawn on it.
 */
function OtherPartViews({ drawing, change, drawn }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void; drawn: SheetPart[] }) {
  const doc = useStore((s) => s.history.present);
  const parts = useStore((s) => s.parts);
  const groups = sourceGroups(doc, parts);
  const bases = viewParts(drawing);
  const add = (value: string) => {
    const item = groups.flatMap((g) => g.items).find((it) => it.value === value);
    if (!item) return;
    const id = newId("vw");
    const made = addViewOf(drawing, id, item.source);
    change((d) => addViewOf(d, id, item.source).drawing);
    useStore
      .getState()
      .showToast(
        made.key === "front"
          ? `${item.name} is this sheet's own part: its front view is now ticked under Views.`
          : `Added a front view of ${item.name}. Tick the views projected from it below; drag it to move them all.`,
        "success",
      );
  };
  return (
    <section className="panel-section">
      <h3>Views of other parts</h3>
      {!bases.length && <p className="panel-hint">Any view can show another part or assembly than the sheet&apos;s, with its own views lined up with it.</p>}
      {bases.map((b, i) => {
        const value = `${b.source.kind}:${b.source.id}`;
        const missing = !drawn.find((p) => p.group === b.id)?.subject;
        const name = sourceName(b.source, doc, parts) ?? "a part that no longer exists";
        return (
          <div className="drawing-fields" key={b.id} data-view-part={b.id}>
            <div className="drawing-field">
              <label htmlFor={`view-part-${b.id}`}>
                {VIEW_LABELS[b.kind]} view {i + 1} shows
              </label>
              <select
                id={`view-part-${b.id}`}
                value={value}
                onChange={(e) => {
                  const item = groups.flatMap((g) => g.items).find((it) => it.value === e.target.value);
                  if (item) change((d) => (missing ? setViewSource(d, b.id, item.source) : withoutDimensionsOf(setViewSource(d, b.id, item.source), b.id)));
                }}
              >
                {missing && <option value={value}>(missing — choose another)</option>}
                {groups.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.items.map((it) => (
                      <option key={it.value} value={it.value}>
                        {it.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {missing && <p className="panel-hint warn">This view&apos;s part no longer exists, so it isn&apos;t drawn. Choose another above, or remove the view.</p>}
            <div className="drawing-views" role="group" aria-label={`Views projected from the view of ${name}`}>
              {PROJECTED_KINDS.filter((k) => k !== b.kind && (k !== "flat" || b.source.kind === "part")).map((k) => (
                <label key={k} className="check-row">
                  <input type="checkbox" checked={drawing.views.some((v) => v.parent === b.id && v.kind === k)} onChange={() => change((d) => toggleProjected(d, b.id, k))} />
                  {VIEW_LABELS[k]}
                </label>
              ))}
            </div>
            <button
              type="button"
              className="text-button small-text danger-text"
              title="Remove this view, the views projected from it, and everything drawn on them"
              onClick={() => change((d) => removeViewOf(d, b.id))}
            >
              Remove the views of {name}
            </button>
          </div>
        );
      })}
      <div className="drawing-field">
        <label htmlFor="add-view-part">Add a view of</label>
        <select id="add-view-part" value="" onChange={(e) => add(e.target.value)}>
          <option value="">Choose a part or assembly…</option>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.items.map((it) => (
                <option key={it.value} value={it.value}>
                  {it.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </section>
  );
}

/** Each view's scale: the sheet's (the usual), or its own, noted under the view. */
function ViewScales({ drawing, change, sheetScale, projections, info }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void; sheetScale: number | null; projections: Projections | null; info: SheetInfo }) {
  const views = drawing.views.filter((v) => v.kind !== "detail");
  if (!views.length) return null;
  const name = (v: Drawing["views"][number]) => {
    if (v.kind !== "section") return viewName(drawing, { kind: v.kind, key: viewKey(v) });
    const c = drawing.sections?.find((x) => x.id === v.section);
    return c?.aux ? `View ${c.letter}` : `Section ${c?.letter ?? ""}`;
  };
  return (
    <section className="panel-section">
      <h3>View scales</h3>
      <div className="drawing-fields">
        {views.map((v) => (
          <div className="drawing-field" key={v.id}>
            <label htmlFor={`view-scale-${v.id}`}>{name(v)}</label>
            <select
              id={`view-scale-${v.id}`}
              value={v.scale ? String(v.scale) : ""}
              onChange={(e) => change((d) => withViewScale(d, v.id, e.target.value ? Number(e.target.value) : undefined, projections, info))}
            >
              <option value="">Same as the sheet{sheetScale ? ` (${scaleLabel(sheetScale)})` : ""}</option>
              {STANDARD_SCALES.map((sc) => (
                <option key={sc} value={String(sc)}>
                  {scaleLabel(sc)}
                </option>
              ))}
            </select>
          </div>
        ))}
        <p className="panel-hint">Or click a view on the sheet to set its scale there, and drag its corner handle to resize it. A view at its own scale says so underneath it (e.g. SCALE 2:1). A section follows the view it's cut from unless it has its own. Details are drawn times bigger than the view they're taken from — set how many under Details.</p>
      </div>
    </section>
  );
}

/** The drawing's revision history: add a revision (next letter, today's date), edit or remove one. */
function RevisionsList({ drawing, change }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void }) {
  const revs = drawing.revisions ?? [];
  const put = (list: DrawingRevision[]) =>
    change((d) => {
      const { revisions: _old, ...rest } = d;
      return list.length ? { ...rest, revisions: list } : rest;
    });
  const edit = (id: string, patch: Partial<DrawingRevision>) => put(revs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <section className="panel-section">
      <h3>
        Revisions
        <button
          type="button"
          className="text-button small-text"
          onClick={() => put([...revs, { id: newId("rv"), rev: nextRevision(drawing), description: revs.length ? "" : "First issue", date: today() }])}
          title="Add a revision (shown in a table above the title block)"
        >
          + Add
        </button>
      </h3>
      {revs.length === 0 ? (
        <p className="panel-hint">Record changes to the drawing: each revision gets a letter, a description and a date. The latest letter shows in the title block (REV).</p>
      ) : (
        <ul className="revision-list">
          {[...revs].reverse().map((r) => (
            <li key={r.id} className="revision-row">
              <input className="revision-rev" value={r.rev} aria-label="Revision" onChange={(e) => edit(r.id, { rev: e.target.value.slice(0, 8) })} />
              <input value={r.description} aria-label={`Revision ${r.rev} description`} placeholder="What changed" onChange={(e) => edit(r.id, { description: e.target.value.slice(0, 200) })} />
              <input className="revision-date" value={r.date} aria-label={`Revision ${r.rev} date`} onChange={(e) => edit(r.id, { date: e.target.value.slice(0, 20) })} />
              <input className="revision-who" value={r.by ?? ""} placeholder="By" aria-label={`Revision ${r.rev} made by`} title="Who made the change (optional)" onChange={(e) => edit(r.id, { by: e.target.value.slice(0, 40) || undefined })} />
              <input className="revision-who" value={r.approved ?? ""} placeholder="Approved" aria-label={`Revision ${r.rev} approved by`} title="Who approved it (optional)" onChange={(e) => edit(r.id, { approved: e.target.value.slice(0, 40) || undefined })} />
              <button type="button" className="icon-button small" onClick={() => put(revs.filter((x) => x.id !== r.id))} aria-label={`Remove revision ${r.rev}`} title="Remove">
                <Icons.Cross size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The drawing's section cuts: flip which way each looks, or remove it. */
function BreakOutsList({ drawing, change }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void }) {
  const list = drawing.breakouts ?? [];
  if (!list.length) return null;
  return (
    <section className="panel-section">
      <h3>Broken-out</h3>
      <div className="drawing-views">
        {list.map((b, i) => (
          <div className="section-row" key={b.id}>
            <span>
              Cut {i + 1} <span className="muted small">(on {hostLabel(drawing, b.host)})</span>
              <br />
              <DepthBox value={b.depth} label={`Broken-out cut ${i + 1} depth`} onCommit={(depth) => change((d) => putBreakOut(d, { ...b, depth }))} />
            </span>
            <span className="row-actions-inline">
              <button
                type="button"
                className="text-button small-text danger-text"
                onClick={() => change((d) => removeBreakOut(d, b.id))}
                title="Remove this cut (the view shows the whole part again)"
                aria-label={`Remove broken-out cut ${i + 1}`}
              >
                Remove
              </button>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The drawing's shortened views: remove one to show the whole length again. */
function ShortenedList({ drawing, change }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void }) {
  const list = drawing.shortened ?? [];
  if (!list.length) return null;
  return (
    <section className="panel-section">
      <h3>Shortened views</h3>
      <div className="drawing-views">
        {list.map((s, i) => (
          <div className="section-row" key={s.id}>
            <span>
              Break {i + 1} <span className="muted small">(on {hostLabel(drawing, s.host)}, {s.axis === "x" ? "across" : "up and down"})</span>
            </span>
            <span className="row-actions-inline">
              <button
                type="button"
                className="text-button small-text danger-text"
                onClick={() => change((d) => removeShortening(d, s.id))}
                title="Remove this break (the view shows its whole length again)"
                aria-label={`Remove break ${i + 1}`}
              >
                Remove
              </button>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** How deep a broken-out cut goes (mm, or the design's units), saved on Enter or leaving the box. */
function DepthBox({ value, label, onCommit }: { value: number; label: string; onCommit: (v: number) => void }) {
  const unit = useLengthUnit();
  const [text, setText] = useState(lengthNumber(value, unit));
  useEffect(() => setText(lengthNumber(value, unit)), [value, unit]);
  const take = () => {
    const v = Number(text);
    if (v > 0) onCommit(fromUnit(v, unit));
    else setText(lengthNumber(value, unit));
  };
  return (
    <label className="small muted" title="How deep the cut goes, from the front of the part as this view sees it">
      Depth{" "}
      <input className="short-input" aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={take} onKeyDown={(e) => e.key === "Enter" && take()} />{" "}
      {unit}
    </label>
  );
}

function DetailsList({ drawing, change }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void }) {
  const details = drawing.details ?? [];
  return (
    <section className="panel-section">
      <h3>Details</h3>
      <div className="drawing-views">
        {details.length === 0 && (
          <p className="panel-hint">
            To show a small area bigger, choose <strong>Detail</strong> in the toolbar, click the middle of the area on a view, then click to set the circle&apos;s size.
          </p>
        )}
        {details.map((x) => (
          <div className="section-row" key={x.id}>
            <span>
              Detail {x.letter} <span className="muted small">(on {hostLabel(drawing, x.host)})</span>
            </span>
            <span className="row-actions-inline">
              <select
                aria-label={`Detail ${x.letter} enlargement`}
                title="How many times bigger than the view it's taken from"
                value={String(x.zoom)}
                onChange={(e) => change((d) => updateDetail(d, x.id, (v) => ({ ...v, zoom: Number(e.target.value) })))}
              >
                {[...new Set([...DETAIL_ZOOMS, x.zoom])].sort((a, b) => a - b).map((z) => (
                  <option key={z} value={String(z)}>
                    {z}×
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="text-button small-text danger-text"
                onClick={() => change((d) => removeDetail(d, x.id))}
                title="Remove this detail and its view"
                aria-label={`Remove detail ${x.letter}`}
              >
                Remove
              </button>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function SectionsList({ drawing, change, missed }: { drawing: Drawing; change: (fn: (d: Drawing) => Drawing) => void; missed: Set<string> }) {
  const sections = drawing.sections ?? [];
  return (
    <section className="panel-section">
      <h3>Sections</h3>
      <div className="drawing-views">
        {sections.length === 0 && (
          <p className="panel-hint">
            To cut the part open, choose <strong>Section</strong> in the toolbar, then click two points across the front, top or side view.
            <strong> Auxiliary view</strong> (under Section's ▾) shows a sloping face square-on instead.
          </p>
        )}
        {sections.map((s: SectionCut) => (
          <div className="section-row" key={s.id}>
            <span>
              {s.aux ? `View ${s.letter} (auxiliary)` : `Section ${s.letter}-${s.letter}`} <span className="muted small">(on {hostLabel(drawing, s.host)})</span>
              {missed.has(s.id) && (
                <span className="muted small" role="note">
                  {" "}
                  — its line misses the part, so there's nothing to show. Remove it and draw the line across the part.
                </span>
              )}
            </span>
            <span className="row-actions-inline">
              <button
                type="button"
                className="text-button small-text"
                onClick={() => change((d) => updateSection(d, s.id, (c) => ({ ...c, flip: !c.flip })))}
                title={s.aux ? "Look from the other side" : "Look the other way (keep the other side of the cut)"}
                aria-label={`Flip section ${s.letter}`}
              >
                Flip
              </button>
              <button
                type="button"
                className="text-button small-text danger-text"
                onClick={() => change((d) => removeSection(d, s.id))}
                title="Remove this section and its view"
                aria-label={`Remove section ${s.letter}`}
              >
                Remove
              </button>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

type P2 = [number, number];

/** Something on a view a dimension can attach to, in view and sheet coordinates. */
type Snap =
  | { kind: "point"; view: string; at: P2; sheet: P2 }
  | { kind: "line"; view: string; a: P2; b: P2; sheetA: P2; sheetB: P2 }
  | { kind: "circle"; view: string; centre: P2; r: number; full: boolean; sheet: P2; sheetR: number };

function snapsOf(layout: SheetLayout, projections: Projections): Snap[] {
  const out: Snap[] = [];
  for (const v of layout.views) {
    const p = projections[v.key];
    if (!p) continue;
    const at = (q: P2) => toSheetPoint(v, p, v.scale, q[0], q[1]);
    for (const q of snapPoints(p)) out.push({ kind: "point", view: v.key, at: q, sheet: at(q) });
    for (const c of p.circles) if (!c.hidden) out.push({ kind: "circle", view: v.key, centre: [c.cx, c.cy], r: c.r, full: c.full, sheet: at([c.cx, c.cy]), sheetR: c.r * v.scale * (p.zoom ?? 1) });
    for (const l of p.visible) if (l.length === 4) out.push({ kind: "line", view: v.key, a: [l[0], l[1]], b: [l[2], l[3]], sheetA: at([l[0], l[1]]), sheetB: at([l[2], l[3]]) });
  }
  return out;
}

function segDist(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** The nearest thing to attach to: points first, then circle outlines, then straight edges. */
function findSnap(snaps: Snap[], at: P2, tol: number): Snap | null {
  let best: Snap | null = null;
  let bestD = tol;
  for (const s of snaps) if (s.kind === "point" && Math.hypot(s.sheet[0] - at[0], s.sheet[1] - at[1]) < bestD) {
    best = s;
    bestD = Math.hypot(s.sheet[0] - at[0], s.sheet[1] - at[1]);
  }
  if (best) return best;
  for (const s of snaps) if (s.kind === "circle" && Math.abs(Math.hypot(s.sheet[0] - at[0], s.sheet[1] - at[1]) - s.sheetR) < bestD) {
    best = s;
    bestD = Math.abs(Math.hypot(s.sheet[0] - at[0], s.sheet[1] - at[1]) - s.sheetR);
  }
  if (best) return best;
  for (const s of snaps) if (s.kind === "line" && segDist(at, s.sheetA, s.sheetB) < bestD) {
    best = s;
    bestD = segDist(at, s.sheetA, s.sheetB);
  }
  return best;
}

/**
 * A dimension being made: the first thing clicked on its view (a corner, an
 * edge or a circle), then — once a second thing is clicked — the two points
 * it measures between, ready to place.
 */
type Pending = { view: string; first: DimTarget; a?: P2; b?: P2; force?: "horizontal" | "vertical"; angle?: { a: P2; b: P2; c: P2; d: P2 } };

const targetOf = (s: Snap): DimTarget =>
  s.kind === "point" ? { kind: "point", at: s.at } : s.kind === "line" ? { kind: "line", a: s.a, b: s.b } : { kind: "circle", centre: s.centre, r: s.r, full: s.full };

/** The sheet itself, with views you can drag about. Scroll to zoom, middle- or right-drag to pan. */
export function DrawingSheet({ drawing: whole }: { drawing: Drawing }) {
  const docName = useStore((s) => s.history.present.name);
  const doc = useStore((s) => s.history.present);
  const allParts = useStore((s) => s.parts);
  // The sheet on show, as a drawing of its own (see pages.ts); changes go back into it.
  const pageId = usePageId(whole);
  const drawing = useMemo(() => pageOf(whole, pageId), [whole, pageId]);
  const sheetNo = pageNumber(whole, pageId);
  const sheetCount = pageIds(whole).length;
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  // What each sheet draws (in its tab's tooltip).
  const sheetNames = useMemo(() => pageIds(whole).map((id) => sourceName(pageOf(whole, id).source, doc, allParts)), [whole, doc, allParts]);
  const change = changeShownPage;
  const bom = useMemo(() => drawingBom(drawing, doc, allParts), [drawing, doc, allParts]);
  const tool = useStore((s) => s.drawingTool);
  const selectedDims = useStore((s) => s.selectedDims);
  const isSelected = (id: string) => selectedDims.includes(id);
  /** A selection box being dragged out over empty paper (sheet mm). */
  const [selBox, setSelBox] = useState<{ from: P2; to: P2; additive: boolean } | null>(null);
  const { projections, subject, instances, drawn, busy, error } = useProjections(drawing, cacheIdOf(whole, pageId));
  const instancesKey = instances ? JSON.stringify(instances) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const balloons = useMemo(() => balloonsFor(bom, instances, allParts), [bom, instancesKey, allParts]);
  const [drag, setDrag] = useState<{ viewId: string; start: P2; from: P2; at: P2 } | null>(null);
  /** The view clicked on the sheet (its scale can be set in the bar over the sheet). */
  const [selView, setSelView] = useState<string | null>(null);
  /** A view's corner handle being dragged: its middle and that corner then, its scale then and the one it's going to. */
  const [resize, setResize] = useState<{ viewId: string; centre: P2; corner: P2; from: number; scale: number } | null>(null);
  /** The dimension whose number the right button went down on, and where (released there it flips its arrows; dragged, it pans). */
  const rightDown = useRef<{ dimId: string; x: number; y: number } | null>(null);
  // A dimension being dragged by its number: what's changing, and how far its label point is from the pointer (so the number doesn't jump).
  const [dimDrag, setDimDrag] = useState<{ id: string; patch: DimPatch; grab: P2 } | null>(null);
  /** The hole table being dragged: where the pointer started, and its top-left corner then and now. */
  const [tableDrag, setTableDrag] = useState<{ start: P2; from: P2; at: P2; which?: "bend" } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  /** A note being dragged: where the pointer started and where the note was. */
  const [noteDrag, setNoteDrag] = useState<{ id: string; start: P2; from: P2; at: P2 } | null>(null);
  /** Datum, tolerance frame or finish mark being placed: the point it's for (its leader's end). */
  const [symbolStart, setSymbolStart] = useState<P2 | null>(null);
  useEffect(() => setSymbolStart(null), [tool]);
  /** Section tool: the cutting line's first point (view mm), on its view. */
  const [cutStart, setCutStart] = useState<{ view: string; at: P2 } | null>(null);
  /** Detail tool: the circle's middle (view mm), on its view. */
  const [detailStart, setDetailStart] = useState<{ view: string; at: P2 } | null>(null);
  /** Broken-out tool: the first corner clicked. */
  const [breakStart, setBreakStart] = useState<{ view: string; at: P2 } | null>(null);
  /** Shortened view tool: the first edge clicked. */
  const [shortStart, setShortStart] = useState<{ view: string; at: P2 } | null>(null);
  /** Crop tools: the view and the points clicked on it so far (view mm). */
  const [cropPts, setCropPts] = useState<{ view: string; pts: P2[] } | null>(null);
  /** Sketch tools: the points clicked so far (sheet mm), and where the pointer would click now (snapped). */
  const sketching = tool === "sketchLine" || tool === "sketchRect" || tool === "sketchCircle" || tool === "sketchArc" || tool === "sketchPolyline" || tool === "hatch";
  const [sketchPts, setSketchPts] = useState<P2[]>([]);
  const [sketchHover, setSketchHover] = useState<SketchSnap | null>(null);
  const look = useSketchLook();
  /** A picture's corner being dragged: its left edge and top, and the width it's going to. */
  const [imgResize, setImgResize] = useState<{ id: string; left: number; w: number } | null>(null);
  const [cursor, setCursor] = useState<P2 | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [W, H] = SHEETS[drawing.sheet];
  const pad = 12;
  const [box, setBox] = useState<[number, number, number, number]>([-pad, -pad, W + 2 * pad, H + 2 * pad]);
  const pan = useRef<{ x: number; y: number; box: [number, number, number, number] } | null>(null);
  useEffect(() => setBox([-pad, -pad, W + 2 * pad, H + 2 * pad]), [W, H]);
  /** Baseline / chain / ordinate tools: the run of dimensions being made. */
  const [run, setRun] = useState<LinearRun | null>(null);
  const linear = tool === "baseline" || tool === "chain" || tool === "ordinate";
  useEffect(() => {
    setPending(null);
    setCutStart(null);
    setDetailStart(null);
    setBreakStart(null);
    setShortStart(null);
    setCropPts(null);
    setRun(null);
    setSelView(null);
    setSketchPts([]);
    setSketchHover(null);
  }, [tool, drawing.id, pageId]);

  // While a view or a dimension is dragged, show it where it's going.
  const shown = useMemo(() => {
    let d = drawing;
    if (drag) d = { ...d, views: d.views.map((v) => (v.id === drag.viewId ? { ...v, at: drag.at } : v)) };
    if (resize) d = { ...d, views: d.views.map((v) => (v.id === resize.viewId ? { ...v, scale: resize.scale } : v)) };
    if (dimDrag) d = { ...d, dimensions: d.dimensions?.map((x) => (x.id === dimDrag.id ? withDimPatch(x, dimDrag.patch) : x)) };
    if (noteDrag) d = { ...d, notes: d.notes?.map((x) => (x.id === noteDrag.id ? { ...x, at: noteDrag.at } : x)) };
    if (imgResize) d = { ...d, notes: d.notes?.map((x) => (x.id === imgResize.id && x.image ? { ...x, image: resizedImage(x.image, imgResize.w) } : x)) };
    // While cropping, every view is shown whole (and found by its whole outline), so a crop can be drawn bigger.
    if ((tool === "crop" || tool === "cropShape") && d.views.some((v) => v.crop)) d = { ...d, views: d.views.map((v) => withoutCrop(v)) };
    return d;
  }, [drawing, drag, resize, dimDrag, noteDrag, imgResize, tool]);
  const unit = useLengthUnit();
  const taps = useMemo(() => tapSizes(doc, drawing), [doc, drawing]);
  const ownInfo = useMemo<SheetInfo>(
    () => ({ designName: docName, subject: subject ?? "", date: today(), bom, balloons, taps, ...(sheetCount > 1 ? { sheetNo, sheetCount } : {}) }),
    [docName, subject, bom, balloons, taps, sheetNo, sheetCount],
  );
  const info = useViewPartsInfo(ownInfo, drawn, drawing.bomWeights);
  const layout = useMemo(
    () => (projections ? layoutSheet(shown, projections, info) : null),
    // The units change the dimension numbers and the title block.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, projections, info, unit],
  );
  useEffect(() => {
    if (layout && projections && !drag && !dimDrag && !resize) shownSheet = { drawingId: drawing.id, pageId, layout, name: drawing.name, projections, info };
  }, [layout, projections, drag, dimDrag, resize, drawing.id, pageId, drawing.name, info]);
  const snaps = useMemo(() => (layout && projections && tool !== "select" ? snapsOf(layout, projections) : []), [layout, projections, tool]);
  /** What sketch tools snap to: the views' corners, line ends and middles, circle centres, the border, and other sketch shapes' points. */
  const sketchSnapPts = useMemo((): P2[] => {
    if (!sketching || !layout) return [];
    const paths = layout.prims.filter((p): p is Extract<Prim, { kind: "path" }> => p.kind === "path" && !p.fill && p.from !== "hatch" && (p.style === "visible" || p.style === "border"));
    const own = (drawing.notes ?? []).flatMap((n) => (n.sketch ? sketchKeyPoints(n.sketch, n.at) : []));
    const views = snaps.flatMap((x): P2[] => (x.kind === "point" || x.kind === "circle" ? [x.sheet] : []));
    return [...pathSnapPoints(paths), ...views, ...own];
  }, [sketching, layout, snaps, drawing.notes]);
  /** Where a sketch click lands (snapped; the points clicked so far count too). */
  const sketchSnap = (at: P2, free: boolean) => snapSketch(at, sketchPts.length ? [...sketchSnapPts, ...sketchPts] : sketchSnapPts, tolerance(), sketchPts[sketchPts.length - 1] ?? null, free);
  /** A sketch shape from points clicked (an arc's are start, end, a point on it). */
  const sketchFrom = (pts: P2[], closed = false): DrawingNote | null => {
    const style = { weight: look.weight, dashed: look.dashed };
    if (tool === "sketchArc") return pts.length >= 3 ? sketchNote(newId("nt"), "arc", [pts[0], pts[2], pts[1]], style) : sketchNote(newId("nt"), "line", pts, style);
    const kind = tool === "sketchRect" ? "rect" : tool === "sketchCircle" ? "circle" : tool === "sketchPolyline" ? "polyline" : "line";
    return sketchNote(newId("nt"), kind, pts, style, closed);
  };
  /** Finish the shape being drawn (a polyline: open, or closed). */
  const finishSketch = (pts: P2[], closed = false) => {
    setSketchPts([]);
    const note = sketchFrom(pts, closed);
    if (note) change((d) => putNote(d, note));
  };
  const sketchClick = (e: ReactPointerEvent<SVGSVGElement>) => {
    const raw = toSheet(e);
    if (tool === "hatch") {
      if (!layout) return;
      const loops = hatchRegion(raw, hatchSources(layout.prims));
      if (!loops) {
        useStore.getState().showToast("That isn't inside a closed area. Click inside a view's outline or a box, or close the area off with lines first.", "info");
        return;
      }
      const note = hatchNote(newId("nt"), loops);
      change((d) => putNote(d, note));
      return;
    }
    const at = sketchSnap(raw, shiftHeld(e)).at;
    const same = (a: P2 | undefined) => !!a && Math.hypot(a[0] - at[0], a[1] - at[1]) < 1e-6;
    if (tool === "sketchPolyline") {
      // The first point again closes it; the last one again finishes it.
      if (sketchPts.length >= 3 && same(sketchPts[0])) return finishSketch(sketchPts, true);
      if (sketchPts.length >= 2 && same(sketchPts[sketchPts.length - 1])) return finishSketch(sketchPts);
      if (!same(sketchPts[sketchPts.length - 1])) setSketchPts([...sketchPts, at]);
      return;
    }
    const pts = [...sketchPts, at];
    if (pts.length < (tool === "sketchArc" ? 3 : 2)) return setSketchPts(pts);
    finishSketch(pts);
  };

  // Delete removes the selected dimension; Esc steps back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      // Keys pressed in a popup (Live with Claude, Settings…) or while a dialog box is open are the popup's own.
      if (inPopup(e.target, document)) return;
      const s = useStore.getState();
      if ((e.key === "Delete" || e.key === "Backspace") && s.selectedDims.length) {
        e.preventDefault();
        const ids = s.selectedDims;
        changeShownPage((d) => ids.reduce((acc, id) => removeNote(removeDimension(acc, id), id), d));
        s.selectDim(null);
      } else if (e.key === "Enter" && tool === "sketchPolyline" && sketchPts.length >= 2) {
        e.preventDefault();
        finishSketch(sketchPts);
      } else if (e.key === "Escape") {
        if (sketchPts.length) {
          if (tool === "sketchPolyline" && sketchPts.length >= 2) finishSketch(sketchPts);
          else setSketchPts([]);
        } else if (symbolStart) setSymbolStart(null);
        else if (cutStart) setCutStart(null);
        else if (detailStart) setDetailStart(null);
        else if (breakStart) setBreakStart(null);
        else if (shortStart) setShortStart(null);
        else if (cropPts) setCropPts(null);
        else if (pending) setPending(null);
        else if (run) setRun(null);
        else if (selView) setSelView(null);
        else if (s.selectedDims.length) s.selectDim(null);
        else if (s.drawingTool !== "select") s.setDrawingTool("select");
      } else if ((e.key === "d" || e.key === "D") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        s.setDrawingTool(s.drawingTool === "dimension" ? "select" : "dimension");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, cutStart, run, detailStart, breakStart, shortStart, symbolStart, selView, cropPts, sketchPts, tool, look]);

  const toSheet = (e: { clientX: number; clientY: number }): P2 => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, H - p.y];
  };
  /** About 8 screen pixels, in sheet millimetres. */
  const tolerance = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? Math.max(box[2] / r.width, box[3] / r.height) * 8 : 2;
  };

  const viewAt = (key: string) => {
    const v = layout?.views.find((x) => x.key === key);
    const p = projections?.[key];
    return v && p && layout ? (q: P2) => toSheetPoint(v, p, v.scale, q[0], q[1]) : null;
  };

  /**
   * The dimension the pending clicks and the pointer would make (like
   * Onshape's single Dimension tool): a circle on its own gives its diameter
   * (or an arc's radius), an edge on its own its length, and two things the
   * distance between them.
   */
  const previewDim = (): Dimension | null => {
    if (!pending || !cursor || !projections?.[pending.view]) return null;
    const at = viewAt(pending.view);
    if (!at) return null;
    const p = projections[pending.view]!;
    const f = pending.first;
    if (!pending.b && f.kind === "circle") {
      const c = at(f.centre);
      const angle = Math.round((Math.atan2(cursor[1] - c[1], cursor[0] - c[0]) * 180) / Math.PI);
      const edge = at([f.centre[0] + f.r, f.centre[1]]);
      const offset = Math.max(2, Math.round((Math.hypot(cursor[0] - c[0], cursor[1] - c[1]) - Math.hypot(edge[0] - c[0], edge[1] - c[1])) * 10) / 10);
      return { id: "preview", view: pending.view, type: f.full ? "diameter" : "radius", a: dimPoint(f.centre, p), r: f.r, offset, angle };
    }
    if (pending.angle) {
      const g = pending.angle;
      const place = placeAngle(at(g.a), at(g.b), at(g.c), at(g.d), cursor);
      if (!place) return null;
      return { id: "preview", view: pending.view, type: "angle", a: dimPoint(g.a, p), b: dimPoint(g.b, p), c: dimPoint(g.c, p), d: dimPoint(g.d, p), ...place };
    }
    const [a, b] = pending.b && pending.a ? [pending.a, pending.b] : f.kind === "line" ? [f.a, f.b] : [null, null];
    if (!a || !b) return null;
    const place = placeLength(at(a), at(b), cursor, pending.force);
    return { id: "preview", view: pending.view, type: place.type, a: dimPoint(a, p), b: dimPoint(b, p), offset: place.offset };
  };

  const dimensionClick = (e: ReactPointerEvent<SVGSVGElement>) => {
    const here = toSheet(e);
    const s = useStore.getState();
    const placeIt = () => {
      const preview = previewDim();
      if (!preview) return false;
      change((d) => putDimension(d, { ...preview, id: newId("dm") }));
      setPending(null);
      return true;
    };
    // Two things picked: this click places the dimension.
    if (pending?.b) {
      placeIt();
      return;
    }
    const snap = findSnap(snaps, here, tolerance());
    if (!pending) {
      if (snap) setPending({ view: snap.view, first: targetOf(snap) });
      return;
    }
    // A click away from the drawing places a circle's diameter or an edge's length.
    if (!snap || snap.view !== pending.view || sameTarget(pending.first, targetOf(snap))) {
      if (pending.first.kind !== "point" && placeIt()) return;
      if (snap && snap.view !== pending.view) setPending({ view: snap.view, first: targetOf(snap) });
      return;
    }
    // Two edges at an angle: the angle between them.
    const second = targetOf(snap);
    if (pending.first.kind === "line" && second.kind === "line" && angleGeometry(pending.first.a, pending.first.b, second.a, second.b)) {
      setPending({ ...pending, a: pending.first.a, b: pending.first.b, angle: { a: pending.first.a, b: pending.first.b, c: second.a, d: second.b } });
      return;
    }
    // A second thing: the distance between them.
    const pair = pairFor(pending.first, targetOf(snap));
    if ("error" in pair) {
      s.showToast(pair.error, "info");
      return;
    }
    setPending({ ...pending, a: pair.a, b: pair.b, force: pair.force });
  };

  /** Symbols: the first click is what it points at (snapping to corners and edges), the second where it goes. */
  const snapped = (here: P2): P2 => {
    const snap = findSnap(snaps, here, tolerance());
    if (!snap) return here;
    if (snap.kind === "point") return snap.sheet;
    if (snap.kind === "circle") {
      const d = Math.hypot(here[0] - snap.sheet[0], here[1] - snap.sheet[1]) || 1;
      return [snap.sheet[0] + ((here[0] - snap.sheet[0]) / d) * snap.sheetR, snap.sheet[1] + ((here[1] - snap.sheet[1]) / d) * snap.sheetR];
    }
    // Onto the edge.
    const [a, b] = [snap.sheetA, snap.sheetB];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((here[0] - a[0]) * dx + (here[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return [a[0] + t * dx, a[1] + t * dy];
  };
  const newSymbol = (): DrawingSymbol =>
    tool === "datum" ? { kind: "datum", letter: nextDatumLetter(pageIds(whole).flatMap((id) => pageOf(whole, id).notes ?? [])) } : tool === "fcf" ? { kind: "fcf", characteristic: "flatness", tolerance: "0.1", datums: [] } : { kind: "finish", ra: "3.2" };
  const symbolClick = (here: P2) => {
    if (!symbolStart) {
      setSymbolStart(snapped(here));
      return;
    }
    const id = newId("nt");
    const r = (v: number) => Math.round(v * 10) / 10;
    const at: P2 = [r(here[0]), r(here[1])];
    const leader: P2 = [r(symbolStart[0]), r(symbolStart[1])];
    change((d) => putNote(d, { id, at, text: "", symbol: newSymbol(), leader }));
    setSymbolStart(null);
    useStore.getState().setDrawingTool("select");
    useStore.getState().selectDim(id);
  };

  /** Hole callout: label the clicked hole, its leader pointing away from the middle of the view. */
  const calloutClick = (here: P2) => {
    const s = useStore.getState();
    const snap = findSnap(snaps, here, tolerance());
    const p = snap && projections?.[snap.view];
    if (!snap || snap.kind !== "circle" || !p) {
      s.showToast("Click the edge of a hole (a circle on a view).", "info");
      return;
    }
    const hole = holeOfCircle(p, snap.centre, snap.r);
    if (!hole) {
      s.showToast("That circle isn't a hole seen end-on — click a hole on a view looking straight into it.", "info");
      return;
    }
    const [x0, y0, x1, y1] = p.bounds ?? [0, 0, 0, 0];
    const away = Math.atan2(hole.cy - (y0 + y1) / 2, hole.cx - (x0 + x1) / 2);
    const angle = Math.hypot(hole.cx - (x0 + x1) / 2, hole.cy - (y0 + y1) / 2) < 1e-6 ? 45 : Math.round((away * 180) / Math.PI);
    const id = newId("dm");
    change((d) => putDimension(d, { id, view: snap.view, type: "diameter", callout: true, a: dimPoint([hole.cx, hole.cy], p), r: hole.d / 2, offset: 8, angle }));
    s.selectDim(id);
  };

  /** The nearest edge under the pointer (corners don't get in the way, unlike the Dimension tool). */
  const edgeAt = (here: P2): Extract<Snap, { kind: "line" }> | null => {
    let best: Extract<Snap, { kind: "line" }> | null = null;
    let bestD = tolerance();
    for (const sn of snaps) if (sn.kind === "line" && segDist(here, sn.sheetA, sn.sheetB) < bestD) [best, bestD] = [sn, segDist(here, sn.sheetA, sn.sheetB)];
    return best;
  };
  /** The nearest arc (part of a circle) under the pointer. */
  const arcAt = (here: P2): Extract<Snap, { kind: "circle" }> | null => {
    let best: Extract<Snap, { kind: "circle" }> | null = null;
    let bestD = tolerance();
    for (const sn of snaps) {
      if (sn.kind !== "circle") continue;
      const d = Math.abs(Math.hypot(here[0] - sn.sheet[0], here[1] - sn.sheet[1]) - sn.sheetR);
      if (d < bestD) [best, bestD] = [sn, d];
    }
    return best;
  };
  /** A leader angle pointing away from the middle of a view (degrees). */
  const awayFromMiddle = (p: NonNullable<Projections[string]>, at: P2) => {
    const [x0, y0, x1, y1] = p.bounds ?? [0, 0, 0, 0];
    const mid: P2 = [(x0 + x1) / 2, (y0 + y1) / 2];
    return Math.hypot(at[0] - mid[0], at[1] - mid[1]) < 1e-6 ? 45 : Math.round((Math.atan2(at[1] - mid[1], at[0] - mid[0]) * 180) / Math.PI);
  };
  /** Chamfer: label the clicked slanted edge "1 × 45°". */
  const chamferClick = (here: P2) => {
    const s = useStore.getState();
    const edge = edgeAt(here);
    const p = edge && projections?.[edge.view];
    if (!edge || !p) {
      s.showToast("Click a chamfer's slanted edge on a view.", "info");
      return;
    }
    const c = chamferSize(edge.a, edge.b);
    if (c.angle < 0.5 || c.distance < 1e-6) {
      s.showToast("That edge is level or upright. Click the slanted edge a chamfer makes, seen from the side.", "info");
      return;
    }
    const id = newId("dm");
    const mid: P2 = [(edge.a[0] + edge.b[0]) / 2, (edge.a[1] + edge.b[1]) / 2];
    change((d) => putDimension(d, { id, view: edge.view, type: "chamfer", a: dimPoint(edge.a, p), b: dimPoint(edge.b, p), offset: 8, angle: awayFromMiddle(p, mid) }));
    s.selectDim(id);
  };
  /** Arc length: the length round the clicked arc. */
  const arcLengthClick = (here: P2) => {
    const s = useStore.getState();
    const snap = arcAt(here);
    const v = snap && layout?.views.find((x) => x.key === snap.view);
    const p = snap && projections?.[snap.view];
    if (!snap || !v || !p) {
      s.showToast("Click an arc (a rounded edge or part of a circle) on a view.", "info");
      return;
    }
    const arc = snap.full ? null : arcOf(p, snap.centre, snap.r, fromSheetPoint(v, p, v.scale, here[0], here[1]));
    if (!arc) {
      s.showToast("That's a whole circle — click an arc (part of a circle) instead, or use Dimension for its size.", "info");
      return;
    }
    const id = newId("dm");
    change((d) => putDimension(d, { id, view: snap.view, type: "arcLength", a: dimPoint(snap.centre, p), r: snap.r, b: dimPoint(arc.mid, p), offset: 6 }));
    s.selectDim(id);
  };

  /** Baseline / chain / ordinate: a corner or hole centre under the pointer, as a point on its view. */
  const linearTarget = (here: P2): { view: string; at: P2 } | null => {
    const snap = findSnap(snaps, here, tolerance());
    if (!snap || snap.kind === "line") return null;
    return { view: snap.view, at: snap.kind === "point" ? snap.at : snap.centre };
  };
  /** The dimensions a click here would add to the run. */
  const linearNext = (here: P2 | null): Dimension[] => {
    if (!run || !here || !layout || !projections) return [];
    const t = linearTarget(here);
    const p = projections[run.view];
    if (!t || t.view !== run.view || !p) return [];
    return nextLinear(run, p, t.at, layout.views.find((v) => v.key === run.view)?.scale ?? layout.scale, drawing.dimensions ?? []).map((d, i) => ({ ...d, id: `preview${i}` }));
  };
  const linearClick = (here: P2) => {
    const t = linearTarget(here);
    if (!t) return;
    if (!run || t.view !== run.view) {
      setRun(startRun(t.view, tool as LinearKind, t.at, drawing.projection === "third", drawingViewKeys(drawing)));
      return;
    }
    const made = linearNext(here);
    if (!made.length) {
      useStore.getState().showToast(run.count ? "That's already measured, or level with where it measures from." : "Click a point further across or up from the datum.", "info");
      return;
    }
    change((d) => made.reduce((x, m) => putDimension(x, { ...m, id: newId("dm") }), d));
    setRun(advanceRun(run, t.at, made));
  };

  /** Where the section tool would put a point: on a front/top/side view, snapped to corners and hole centres. */
  const cutPoint = (here: P2, onView?: string): { view: string; at: P2; sheet: P2 } | null => {
    if (!layout || !projections) return null;
    const snap = findSnap(snaps, here, tolerance());
    if (snap && snap.kind !== "line" && (!onView || snap.view === onView) && SECTION_HOSTS.includes(hostKindOf(snap.view))) {
      return snap.kind === "point" ? { view: snap.view, at: snap.at, sheet: snap.sheet } : { view: snap.view, at: snap.centre, sheet: snap.sheet };
    }
    const v = layout.views.find(
      (x) => (onView ? x.key === onView : SECTION_HOSTS.includes(x.kind)) && here[0] > x.box[0] - 8 && here[0] < x.box[2] + 8 && here[1] > x.box[1] - 8 && here[1] < x.box[3] + 8,
    );
    const p = v && projections[v.key];
    if (!v || !p?.bounds) return null;
    return { view: v.key, at: fromSheetPoint(v, p, v.scale, here[0], here[1]), sheet: here };
  };
  /** The section line's end for the pointer: straightened when it's within a few degrees of across or up-and-down. */
  const cutEnd = (here: P2): { at: P2; sheet: P2 } | null => {
    if (!cutStart || !layout) return null;
    const hit = cutPoint(here, cutStart.view);
    if (!hit) return null;
    const [ax, ay] = cutStart.at;
    let [bx, by] = hit.at;
    const ang = Math.abs((Math.atan2(by - ay, bx - ax) * 180) / Math.PI);
    if (ang < 4 || ang > 176) by = ay;
    else if (Math.abs(ang - 90) < 4) bx = ax;
    const at = viewAt(cutStart.view);
    return at ? { at: [bx, by], sheet: at([bx, by]) } : null;
  };
  /** Detail tool: radius (view mm) of the circle for the pointer, from its middle. */
  const detailRadius = (here: P2): number | null => {
    if (!detailStart || !layout) return null;
    const at = viewAt(detailStart.view);
    if (!at) return null;
    const c = at(detailStart.at);
    return Math.hypot(here[0] - c[0], here[1] - c[1]) / scaleOfView(detailStart.view);
  };
  /** Paper mm per model mm on a view (its own scale, or the sheet's). */
  const scaleOfView = (key: string) => layout?.views.find((v) => v.key === key)?.scale ?? layout?.scale ?? 1;
  const detailClick = (here: P2) => {
    if (!detailStart) {
      const p = cutPoint(here);
      if (p) setDetailStart({ view: p.view, at: p.at });
      return;
    }
    const r = detailRadius(here);
    const p = projections?.[detailStart.view];
    if (!r || !p?.bounds || !layout || r * scaleOfView(detailStart.view) < 2) return;
    const host = detailStart.view as DetailView["host"];
    const centre = toRel(p.bounds, detailStart.at);
    // (Lettered after every section and detail on any sheet.)
    const letter = nextLetterOnAnySheet(whole);
    change((d) => addDetail(d, { id: newId("dt"), host, centre, radius: Math.round(r * 100) / 100, zoom: 2, letter }));
    setDetailStart(null);
    useStore.getState().setDrawingTool("select");
  };

  /** Broken-out tool: two corners of a rectangle on a front, top or side view; it starts cut halfway through. */
  const breakClick = (here: P2) => {
    if (!breakStart) {
      const p = cutPoint(here);
      if (p) setBreakStart({ view: p.view, at: p.at });
      return;
    }
    const end = cutPoint(here, breakStart.view);
    const p = projections?.[breakStart.view];
    if (!end || !p?.bounds || !layout) return;
    const [ax, ay] = breakStart.at;
    const [bx, by] = end.at;
    if (Math.abs(bx - ax) * scaleOfView(breakStart.view) < 2 || Math.abs(by - ay) * scaleOfView(breakStart.view) < 2) return;
    const depth = Math.max(0.1, Math.round(((p.depth ?? 10) / 2) * 10) / 10);
    change((d) => putBreakOut(d, { id: newId("bo"), host: breakStart.view as BreakOut["host"], a: toRel(p.bounds!, breakStart.at), b: toRel(p.bounds!, end.at), depth }));
    setBreakStart(null);
    useStore.getState().setDrawingTool("select");
  };

  /** Crop tools: the view under a point (any view) and the point in its own mm. */
  const cropPoint = (here: P2, onView?: string): { view: string; at: P2 } | null => {
    if (!layout || !projections) return null;
    const v = layout.views.find((x) => (onView ? x.key === onView : true) && here[0] > x.box[0] - (onView ? 1e9 : 4) && here[0] < x.box[2] + (onView ? 1e9 : 4) && here[1] > x.box[1] - (onView ? 1e9 : 4) && here[1] < x.box[3] + (onView ? 1e9 : 4));
    const p = v && projections[v.key];
    if (!v || !p?.bounds) return null;
    return { view: v.key, at: fromSheetPoint(v, p, v.scale, here[0], here[1]) };
  };
  /** Crop view: two corners of a rectangle; Crop to a shape: points round it, closed by clicking the first again. */
  const cropClick = (here: P2) => {
    const shape = tool === "cropShape";
    if (!cropPts) {
      const p = cropPoint(here);
      if (p) setCropPts({ view: p.view, pts: [p.at] });
      return;
    }
    const at = viewAt(cropPts.view);
    const p = projections?.[cropPts.view];
    const hit = cropPoint(here, cropPts.view);
    if (!at || !p?.bounds || !hit) return;
    const put = (crop: ViewCrop) => {
      change((d) => ({ ...d, views: d.views.map((v) => (viewKey(v) === cropPts.view ? { ...v, crop } : v)) }));
      setCropPts(null);
      useStore.getState().setDrawingTool("select");
    };
    if (!shape) {
      const a = at(cropPts.pts[0]);
      if (Math.abs(here[0] - a[0]) < 2 || Math.abs(here[1] - a[1]) < 2) return;
      put({ a: cropRel(p.bounds, cropPts.pts[0]), b: cropRel(p.bounds, hit.at) });
      return;
    }
    const first = at(cropPts.pts[0]);
    if (cropPts.pts.length >= 3 && Math.hypot(here[0] - first[0], here[1] - first[1]) < 3) {
      put({ points: cropPts.pts.map((q) => cropRel(p.bounds!, q)) });
      return;
    }
    if (cropPts.pts.length >= MAX_CROP_POINTS) return;
    setCropPts({ ...cropPts, pts: [...cropPts.pts, hit.at] });
  };

  /** Shortened view: the two edges of the stretch to take out, along whichever way they're further apart. */
  const shortenClick = (here: P2) => {
    if (!shortStart) {
      const p = cutPoint(here);
      if (p) setShortStart({ view: p.view, at: p.at });
      return;
    }
    const end = cutPoint(here, shortStart.view);
    const p = projections?.[shortStart.view];
    if (!end || !p?.bounds || !layout) return;
    const dx = Math.abs(end.at[0] - shortStart.at[0]);
    const dy = Math.abs(end.at[1] - shortStart.at[1]);
    if (Math.max(dx, dy) * scaleOfView(shortStart.view) < 3) return;
    const axis = dx >= dy ? "x" : "y";
    const i = axis === "x" ? 0 : 1;
    const lo = p.bounds[i];
    const span = p.bounds[i + 2] - lo;
    if (!(span > 0)) return;
    const frac = (v: number) => Math.round(Math.max(0, Math.min(1, (v - lo) / span)) * 1e6) / 1e6;
    const a = frac(shortStart.at[i]);
    const b = frac(end.at[i]);
    if (Math.abs(b - a) < 1e-3) return;
    change((d) => putShortening(d, { id: newId("sh"), host: shortStart.view as Shortening["host"], axis, from: Math.min(a, b), to: Math.max(a, b) }));
    setShortStart(null);
    useStore.getState().setDrawingTool("select");
  };

  const sectionClick = (here: P2) => {
    if (!cutStart) {
      const p = cutPoint(here);
      if (p) setCutStart({ view: p.view, at: p.at });
      return;
    }
    const end = cutEnd(here);
    const p = projections?.[cutStart.view];
    if (!end || !p?.bounds || !layout || Math.hypot(end.at[0] - cutStart.at[0], end.at[1] - cutStart.at[1]) * scaleOfView(cutStart.view) < 2) return;
    const host = cutStart.view as SectionCut["host"];
    const a = toRel(p.bounds, cutStart.at);
    const b = toRel(p.bounds, end.at);
    const aux = useStore.getState().drawingTool === "auxiliary";
    const letter = nextLetterOnAnySheet(whole);
    change((d) => addSection(d, { id: newId("sc"), host, a, b, letter, ...(aux ? { aux: true } : {}) }));
    setCutStart(null);
    useStore.getState().setDrawingTool("select");
  };

  /** Start dragging a dimension by its number (`at`: where the pointer went down, sheet mm). */
  const startDimDrag = (d: PlacedDim, at: P2) => setDimDrag({ id: d.id, patch: {}, grab: [d.label[0] - at[0], d.label[1] - at[1]] });

  // Scroll (or pinch) to zoom about the pointer — and never zoom the whole page: that needs a listener
  // that isn't passive (React's onWheel is), and Safari's own pinch events stopped too.
  const areaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = areaRef.current;
    const svg = svgRef.current;
    if (!area || !svg) return;
    const maxW = (W + 2 * pad) * 4;
    const zoom = (factor: number, x: number, y: number) => setBox((b) => zoomBox(b, svg.getBoundingClientRect(), [x, y], factor, SHEET_MIN_WIDTH, maxW));
    return guardZoom(area, {
      // The sheet and the notes over it (not the sheet tabs or the selected view's bar, which are ordinary controls).
      owns: (t) => t instanceof Element && area.contains(t) && !t.closest(".drawing-sheet-tabs, .drawing-view-bar, .drawing-add-sheet-menu"),
      wheel: (e, pinch) => zoom(sheetWheelFactor(e, pinch), e.clientX, e.clientY),
      pinch: zoom,
    });
  }, [W]);

  // Fingers (the mouse never comes here): two pan and pinch to zoom; a second finger landing takes back
  // whatever the first began; a long press on a dimension's number flips its arrows (like a right-click);
  // with a placing tool (Dimension, Note…) a finger's press only counts once it comes up as a tap.
  const touch = useRef<{ tracker: GestureTracker; timer: ReturnType<typeof setTimeout> | null; frame: number | null; dim: string | null; held: ReactPointerEvent<SVGSVGElement> | null; pinched: boolean }>({ tracker: new GestureTracker(gestureOptions("touch")), timer: null, frame: null, dim: null, held: null, pinched: false });
  const flipByTouch = useRef<(id: string) => void>(() => {});
  flipByTouch.current = (id: string) => {
    const flipping = layout?.dims.find((x) => x.id === id);
    if (!flipping?.arrows || useStore.getState().versionView || useStore.getState().refuseReadOnly()) return;
    const to = flipArrows(flipping.arrows);
    change((dr) => ({ ...dr, dimensions: dr.dimensions?.map((x) => (x.id === flipping.id ? { ...x, arrows: to } : x)) }));
    useStore.getState().selectDim(flipping.id);
  };
  const dropSheetStroke = () => {
    pan.current = null;
    touch.current.held = null;
    setDimDrag(null);
    setDrag(null);
    setSelBox(null);
    setResize(null);
    setNoteDrag(null);
    setTableDrag(null);
  };
  const runTouch = (out: Gesture[]) => {
    const t = touch.current;
    const svg = svgRef.current;
    for (const g of out) {
      if (g.type === "cancel" || g.type === "pinchStart") {
        dropSheetStroke();
        t.pinched = true;
      } else if (g.type === "pan" && svg) {
        const r = svg.getBoundingClientRect();
        setBox((b) => {
          const perPx = Math.max(b[2] / r.width, b[3] / r.height);
          return [b[0] - g.dx * perPx, b[1] - g.dy * perPx, b[2], b[3]];
        });
      } else if (g.type === "zoom" && svg) {
        const maxW = (W + 2 * pad) * 4;
        setBox((b) => zoomBox(b, svg.getBoundingClientRect(), [g.x, g.y], 1 / g.factor, SHEET_MIN_WIDTH, maxW));
      } else if (g.type === "longPress") {
        if (t.dim) {
          setDimDrag(null);
          flipByTouch.current(t.dim);
        }
        t.held = null;
      } else if (g.type === "tap" && t.held) {
        // A placing tool's press, now that it's a tap (not the start of a pan).
        const held = t.held;
        t.held = null;
        onPointerDown(held);
      } else if (g.type === "dragStart") t.held = null;
    }
    if (t.timer) clearTimeout(t.timer);
    if (t.frame !== null) cancelAnimationFrame(t.frame);
    t.timer = null;
    t.frame = null;
    const due = t.tracker.longPressDue;
    // (The tick waits a frame, so a finger already lifted counts as a tap.)
    if (due !== null)
      t.timer = setTimeout(() => {
        const at = performance.now();
        t.timer = null;
        t.frame = requestAnimationFrame(() => {
          t.frame = null;
          t.timer = setTimeout(() => {
            t.timer = null;
            runTouch(t.tracker.tick(at));
          }, 0);
        });
      }, Math.max(0, due - performance.now()) + 5);
  };
  const touchCapture = {
    onPointerDownCapture: (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== "touch") return;
      const t = touch.current;
      const first = !t.tracker.active;
      if (first) {
        t.pinched = false;
        t.held = null;
        t.dim = (e.target as Element).closest?.("[data-dim]")?.getAttribute("data-dim") ?? null;
      }
      runTouch(t.tracker.down(e.pointerId, e.clientX, e.clientY, eventTime(e)));
      if (!first || t.pinched) {
        e.stopPropagation();
        return;
      }
      // A placing tool: wait for the tap (a pan's first finger mustn't place anything).
      if (tool !== "select") {
        t.held = e;
        e.stopPropagation();
      }
    },
    onPointerMoveCapture: (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== "touch" || !touch.current.tracker.active) return;
      runTouch(touch.current.tracker.move(e.pointerId, e.clientX, e.clientY, eventTime(e)));
      if (touch.current.pinched) e.stopPropagation();
    },
    onPointerUpCapture: (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== "touch" || !touch.current.tracker.active) return;
      const pinched = touch.current.pinched;
      runTouch(touch.current.tracker.up(e.pointerId, e.clientX, e.clientY, eventTime(e)));
      if (pinched) e.stopPropagation();
    },
    onPointerCancelCapture: (e: ReactPointerEvent<SVGSVGElement>) => cancelTouch(e),
    // (A finger whose capture is lost without an up or cancel mustn't stay "down" for ever.)
    onLostPointerCaptureCapture: (e: ReactPointerEvent<SVGSVGElement>) => cancelTouch(e),
  };
  function cancelTouch(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.pointerType !== "touch" || !touch.current.tracker.has(e.pointerId)) return;
    runTouch(touch.current.tracker.cancel(e.pointerId));
    dropSheetStroke();
  }
  useEffect(
    () => () => {
      const t = touch.current;
      if (t.timer) clearTimeout(t.timer);
      if (t.frame !== null) cancelAnimationFrame(t.frame);
      t.timer = null;
      t.frame = null;
      t.tracker.reset();
    },
    [],
  );

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || e.button === 2) {
      // (A dimension's number records itself before this; anywhere else, there's nothing to flip.)
      if (!(e.target as Element).closest?.("[data-dim]")) rightDown.current = null;
      pan.current = { x: e.clientX, y: e.clientY, box };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    // An old version open to look at: nothing on the sheet can be added or moved.
    if (tool !== "select" && useStore.getState().refuseReadOnly()) return;
    if (sketching) {
      sketchClick(e);
      return;
    }
    if (tool === "note") {
      const at = toSheet(e);
      const id = newId("nt");
      change((d) => putNote(d, { id, at: [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10], text: "Note" }));
      useStore.getState().setDrawingTool("select");
      useStore.getState().selectDim(id);
      return;
    }
    if (tool === "datum" || tool === "fcf" || tool === "finish") {
      symbolClick(toSheet(e));
      return;
    }
    if (tool === "dimension") dimensionClick(e);
    else if (tool === "holeCallout") calloutClick(toSheet(e));
    else if (tool === "chamfer") chamferClick(toSheet(e));
    else if (tool === "arcLength") arcLengthClick(toSheet(e));
    else if (linear) linearClick(toSheet(e));
    else if (tool === "section" || tool === "auxiliary") sectionClick(toSheet(e));
    else if (tool === "detail") detailClick(toSheet(e));
    else if (tool === "breakout") breakClick(toSheet(e));
    else if (tool === "shorten") shortenClick(toSheet(e));
    else if (tool === "crop" || tool === "cropShape") cropClick(toSheet(e));
    else {
      // Empty paper: drag out a box to select dimensions and notes (Shift or Ctrl adds to what's selected).
      setSelView(null);
      const at = toSheet(e);
      (e.target as Element).setPointerCapture?.(e.pointerId);
      setSelBox({ from: at, to: at, additive: additive(e) });
    }
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (pan.current && svgRef.current) {
      const r = svgRef.current.getBoundingClientRect();
      const perPx = Math.max(pan.current.box[2] / r.width, pan.current.box[3] / r.height);
      setBox([pan.current.box[0] - (e.clientX - pan.current.x) * perPx, pan.current.box[1] - (e.clientY - pan.current.y) * perPx, pan.current.box[2], pan.current.box[3]]);
      return;
    }
    const here = toSheet(e);
    if (tool !== "select") setCursor(here);
    if (sketching && tool !== "hatch") setSketchHover(sketchSnap(here, shiftHeld(e)));
    if (imgResize) {
      const w = Math.max(2, here[0] - imgResize.left);
      if (Math.abs(w - imgResize.w) > 0.05) setImgResize({ ...imgResize, w });
    }
    if (selBox) setSelBox({ ...selBox, to: here });
    if (drag) setDrag({ ...drag, at: [drag.from[0] + here[0] - drag.start[0], drag.from[1] + here[1] - drag.start[1]] });
    if (resize) {
      const next = resizedScale(resize.from, resize.centre, resize.corner, here);
      if (next !== resize.scale) setResize({ ...resize, scale: next });
    }
    if (noteDrag) setNoteDrag({ ...noteDrag, at: [noteDrag.from[0] + here[0] - noteDrag.start[0], noteDrag.from[1] + here[1] - noteDrag.start[1]] });
    if (tableDrag) setTableDrag({ ...tableDrag, at: [tableDrag.from[0] + here[0] - tableDrag.start[0], tableDrag.from[1] + here[1] - tableDrag.start[1]] });
    if (dimDrag) {
      const dim = drawing.dimensions?.find((x) => x.id === dimDrag.id);
      const placed = layout?.dims.find((x) => x.id === dimDrag.id);
      if (dim && placed) {
        // The number stays under the pointer (Shift lifts a length's number off its line, or keeps an angle's angle).
        const to: P2 = [here[0] + dimDrag.grab[0], here[1] + dimDrag.grab[1]];
        const free = dragDimensionLabel(dim, placed, to, shiftHeld(e), dimensionPaperScale(dim, placed, projections?.[dim.view]));
        setDimDrag({ ...dimDrag, patch: free ?? { ...dragDimension(dim, placed.a, placed.b, placed.rad, here, placed.cd), textAcross: 0 } });
      }
    }
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    pan.current = null;
    // A right-click (not a right-drag to pan) on a dimension's number: turn its arrows the other way.
    const flip = rightClickFlip(rightDown.current, { button: e.button, x: e.clientX, y: e.clientY });
    if (e.button === 2) rightDown.current = null;
    const flipping = flip ? layout?.dims.find((x) => x.id === flip) : undefined;
    if (flipping?.arrows) {
      const to = flipArrows(flipping.arrows);
      change((dr) => ({ ...dr, dimensions: dr.dimensions?.map((x) => (x.id === flipping.id ? { ...x, arrows: to } : x)) }));
      useStore.getState().selectDim(flipping.id);
    }
    if (selBox) {
      setSelBox(null);
      const st = useStore.getState();
      const moved = Math.hypot(selBox.to[0] - selBox.from[0], selBox.to[1] - selBox.from[1]) > 1;
      const ids = moved && layout ? itemsInBox(layout, selBox.from, selBox.to) : [];
      if (selBox.additive) st.selectDims([...st.selectedDims, ...ids.filter((id) => !st.selectedDims.includes(id))]);
      else st.selectDims(ids);
    }
    if (drag) {
      const { viewId, at } = drag;
      setDrag(null);
      if (Math.hypot(at[0] - drag.from[0], at[1] - drag.from[1]) > 0.2) {
        change((d) => ({ ...d, views: d.views.map((v) => (v.id === viewId ? { ...v, at: [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10] } : v)) }));
      }
    }
    if (resize) {
      const { viewId, from, scale } = resize;
      setResize(null);
      // Landing on the sheet's scale: just "the same as the sheet" again.
      if (scale !== from) change((d) => withViewScale(d, viewId, d.scale !== undefined && Math.abs(scale - d.scale) < 1e-12 ? undefined : scale, projections, info));
    }
    if (noteDrag) {
      const { id, at, from } = noteDrag;
      setNoteDrag(null);
      if (Math.hypot(at[0] - from[0], at[1] - from[1]) > 0.2) {
        change((d) => ({ ...d, notes: d.notes?.map((x) => (x.id === id ? { ...x, at: [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10] } : x)) }));
      }
    }
    if (imgResize) {
      const { id, w } = imgResize;
      setImgResize(null);
      change((d) => ({ ...d, notes: d.notes?.map((x) => (x.id === id && x.image && Math.abs(x.image.w - w) > 0.05 ? { ...x, image: resizedImage(x.image, Math.round(w * 10) / 10) } : x)) }));
    }
    if (tableDrag) {
      const { at, from, which } = tableDrag;
      setTableDrag(null);
      // (The views then get the room the table had: they're laid out again.)
      const spot: P2 = [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10];
      if (Math.hypot(at[0] - from[0], at[1] - from[1]) > 0.5) change((d) => (which === "bend" ? { ...d, bendTableAt: spot } : { ...d, holeTableAt: spot }));
    }
    if (dimDrag) {
      const { id, patch } = dimDrag;
      setDimDrag(null);
      // (Just a click: nothing moved.)
      if (Object.keys(patch).length) change((d) => ({ ...d, dimensions: d.dimensions?.map((x) => (x.id === id ? withDimPatch(x, patch) : x)) }));
    }
  };

  let message: string | null = null;
  if (!drawing.source) message = "Choose what to draw in the panel on the left.";
  else if (!subject) message = "The part this drawing shows no longer exists. Choose another in the panel on the left.";
  else if (error) message = `Couldn't make the views: ${error}`;
  else if (!layout) message = "Making the views…";
  else if (drawing.views.length === 0) message = "Tick some views in the panel on the left.";
  else if (tool === "dimension")
    message = pending?.b
      ? "Move to place the dimension, then click."
      : pending?.first.kind === "circle"
        ? "Click to place the size of the circle — or click an edge, corner or another circle to measure to its centre."
        : pending?.first.kind === "line"
          ? "Click to place the edge's length — or click a hole, corner or parallel edge to measure the distance to it, or a slanted edge for the angle between them."
          : pending
            ? "Now click a second corner, an edge or a circle. Esc to start again."
            : "Click a circle, an edge or a corner. Then click to place it, or click a second thing to measure between them.";
  else if (tool === "datum" || tool === "fcf" || tool === "finish")
    message = symbolStart ? "Now click where the symbol goes. Esc to start again." : "Click the edge or surface it's for (corners and edges snap).";
  else if (tool === "holeCallout") message = "Click a hole to label it (size, depth, counterbore, thread and how many). Drag the label to move it.";
  else if (tool === "chamfer") message = "Click a chamfer's slanted edge to label it (e.g. 1 × 45°). Drag the label to move it.";
  else if (tool === "arcLength") message = "Click an arc to give the length round it. Drag the number to move it.";
  else if (tool === "note") message = "Click where the note goes (its top-left corner). Then type its text in the panel on the left.";
  else if (tool === "hatch") message = "Click inside a closed area to fill it with hatching (a view's outline, lines you drew, a box on the sheet).";
  else if (sketching) {
    const n = sketchPts.length;
    const snapHelp = " Points snap to corners, middles and other lines; hold Shift not to snap.";
    message =
      tool === "sketchLine"
        ? (n ? "Click the line's other end." : "Click where the line starts.") + snapHelp
        : tool === "sketchRect"
          ? (n ? "Click the opposite corner." : "Click one corner of the rectangle.") + snapHelp
          : tool === "sketchCircle"
            ? n
              ? "Click a point on the circle (sets its size)."
              : "Click the circle's centre." + snapHelp
            : tool === "sketchArc"
              ? n === 0
                ? "Click where the arc starts." + snapHelp
                : n === 1
                  ? "Click where the arc ends."
                  : "Click a point the arc passes through (sets how much it bends)."
              : n === 0
                ? "Click the polyline's first point." + snapHelp
                : "Click the next point. Click the first point again to close it, or the last again (or press Enter) to finish. Esc finishes too.";
  }
  else if (linear) {
    const what = tool === "baseline" ? "each measured from it" : tool === "chain" ? "each measured from the one before" : "each labelled with its distance from it";
    message = run
      ? `Click the next corner or hole centre (${what}). Esc to finish, or click another view's point to start again there.`
      : "Click the datum: the corner or hole centre to measure from.";
  } else if (tool === "shorten")
    message = shortStart
      ? "Click the other end of the stretch to take out (along the view, or up and down it). Esc to start again."
      : "Click one end of the stretch to take out of a long view (front, top or a side view).";
  else if (tool === "crop")
    message = cropPts ? "Click the opposite corner of the rectangle to keep. Esc to start again." : "Click one corner of the part of a view to keep (any view).";
  else if (tool === "cropShape")
    message = cropPts
      ? cropPts.pts.length >= 3
        ? "Click the next point, or the first point again to close the shape. Esc to start again."
        : "Click the next point round the part to keep."
      : "Click the first point round the part of a view to keep (any view).";
  else if (tool === "breakout")
    message = breakStart
      ? "Click the opposite corner of the area to cut away. Set how deep it goes in the panel. Esc to start again."
      : "Click one corner of the area to cut away, on the front, top or a side view.";
  else if (tool === "detail")
    message = detailStart
      ? "Click to set the size of the circle — everything inside it is shown bigger. Esc to start again."
      : "Click the middle of the area to show bigger, on the front, top or a side view.";
  else if (tool === "section")
    message = cutStart
      ? "Click where the cutting line ends (it straightens when nearly across or up-and-down). Esc to start again."
      : "Click where the cutting line starts, on the front, top or a side view (corners and hole centres snap).";
  else if (tool === "auxiliary")
    message = cutStart
      ? "Click the other end of the sloping edge. The new view looks square-on to it. Esc to start again."
      : "Click one end of a sloping edge on the front, top or a side view (corners snap).";

  const hover =
    (tool === "dimension" && cursor && !pending?.b) || (linear && cursor)
      ? findSnap(snaps, cursor!, tolerance())
      : tool === "holeCallout" && cursor
        ? holeHover(cursor)
        : tool === "chamfer" && cursor
          ? edgeAt(cursor)
          : tool === "arcLength" && cursor
            ? (() => {
                const a = arcAt(cursor);
                return a && !a.full ? a : null;
              })()
            : null;
  const firstMark = (() => {
    if (linear && run) {
      const at = viewAt(run.view);
      return at ? { point: at(run.datum) } : null;
    }
    if (tool !== "dimension" || !pending || pending.b) return null;
    const at = viewAt(pending.view);
    const f = pending.first;
    if (!at) return null;
    if (f.kind === "line") return { line: [at(f.a), at(f.b)] as [P2, P2] };
    return { point: at(f.kind === "point" ? f.at : f.centre) };
  })();
  const cutHover =
    (tool === "section" || tool === "auxiliary" || (tool === "detail" && !detailStart) || (tool === "breakout" && !breakStart) || tool === "shorten") && cursor ? (cutStart ? cutEnd(cursor) : cutPoint(cursor, shortStart?.view)) : null;
  const breakRect = (() => {
    if (tool !== "breakout" || !breakStart || !cursor) return null;
    const at = viewAt(breakStart.view);
    const end = cutPoint(cursor, breakStart.view);
    return at && end ? { a: at(breakStart.at), b: end.sheet } : null;
  })();
  const detailCircle = (() => {
    if (tool !== "detail" || !detailStart || !cursor || !layout) return null;
    const at = viewAt(detailStart.view);
    const r = detailRadius(cursor);
    return at && r ? { c: at(detailStart.at), r: r * scaleOfView(detailStart.view) } : null;
  })();
  function holeHover(at: P2) {
    const snap = findSnap(snaps, at, tolerance());
    const p = snap?.kind === "circle" ? projections?.[snap.view] : null;
    return snap?.kind === "circle" && p && holeOfCircle(p, snap.centre, snap.r) ? snap : null;
  }
  const cutFrom = cutStart ? viewAt(cutStart.view)?.(cutStart.at) : null;
  const preview = previewDim();
  const previewPrims = ((): Prim[] => {
    if (sketching && tool !== "hatch" && sketchPts.length && sketchHover) {
      const pts = [...sketchPts, sketchHover.at];
      const note = sketchFrom(pts);
      return note?.sketch ? sketchPrims(note.at, note.sketch).prims : [];
    }
    if ((tool === "crop" || tool === "cropShape") && cropPts) {
      const at = viewAt(cropPts.view);
      if (!at) return [];
      const pts = cropPts.pts.map((q) => at(q));
      if (tool === "crop") {
        const a = pts[0];
        const b = cursor ?? a;
        return [{ kind: "path", points: [a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1]], closed: true, style: "centre" }];
      }
      const flat = [...pts, ...(cursor ? [cursor] : [])].flat();
      return [{ kind: "path", points: flat, style: "centre" }];
    }
    if (symbolStart && cursor && (tool === "datum" || tool === "fcf" || tool === "finish")) return symbolPrims({ at: cursor, leader: symbolStart }, newSymbol()).prims;
    if (linear && projections) {
      const at = run && viewAt(run.view);
      const p = run && projections[run.view];
      if (!at || !p) return [];
      return linearNext(cursor).flatMap((d) => {
        const r = resolveDim(d, p);
        return drawDimension(d, r, at, measureDim(d, r), null, dimStyle(drawing)).prims;
      });
    }
    if (!preview || !projections) return [];
    const at = viewAt(preview.view);
    const p = projections[preview.view];
    if (!at || !p) return [];
    const r = resolveDim(preview, p);
    return drawDimension(preview, r, at, measureDim(preview, r), null, dimStyle(drawing)).prims;
  })();
  const selectedPlaced = layout?.dims.filter((d) => isSelected(d.id)) ?? [];
  /** The view clicked on (details have their enlargement instead of a scale of their own). */
  const selPlaced = tool === "select" ? (layout?.views.find((v) => v.id === selView && v.kind !== "detail") ?? null) : null;
  const selDrawn = selPlaced ? drawing.views.find((v) => v.id === selPlaced.id) : undefined;
  const lost = new Set(layout?.dims.filter((d) => !d.found).map((d) => d.id));

  const renderPrim = (p: Prim, i: number, colour: string) => {
    if (p.kind === "image") return <image key={i} href={p.src} x={p.x} y={H - p.y - p.h} width={p.w} height={p.h} preserveAspectRatio="none" />;
    if (p.kind === "path") {
      const st = LINE_STYLES[p.style];
      const pts = [];
      for (let k = 0; k < p.points.length; k += 2) pts.push(`${p.points[k]},${H - p.points[k + 1]}`);
      const props = { points: pts.join(" "), fill: p.fill ? colour : "none", stroke: colour, strokeWidth: p.width ?? st.width, strokeDasharray: st.dash?.join(" "), strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
      return p.closed || p.fill ? <polygon key={i} {...props} /> : <polyline key={i} {...props} />;
    }
    return (
      <text
        key={i}
        x={p.x}
        y={H - p.y}
        fontSize={p.size}
        textAnchor={p.anchor}
        fontWeight={p.bold ? 700 : 400}
        className="drawing-text"
        fill={colour}
        transform={p.rotate ? `rotate(${-p.rotate} ${p.x} ${H - p.y})` : undefined}
      >
        {p.text}
      </text>
    );
  };
  const colourOf = (i: number) => {
    const d = layout?.dims.find((x) => i >= x.from && i < x.to);
    if (!d) return "#111";
    if (isSelected(d.id)) return "#1f6fd1";
    return lost.has(d.id) ? "#c2410c" : "#111";
  };

  return (
    <div ref={areaRef} className={`drawing-area${tool !== "select" ? " dimensioning" : ""}`}>
      <svg
        ref={svgRef}
        className="drawing-svg"
        viewBox={box.join(" ")}
        {...touchCapture}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Drawing sheet"
        data-testid="drawing-sheet"
      >
        <rect x={0} y={0} width={W} height={H} className="drawing-paper" />
        {layout?.prims.map((p, i) => renderPrim(p, i, colourOf(i)))}
        {tool === "select" &&
          layout?.views.map((v) => (
            <rect
              key={v.id}
              data-view-key={v.key}
              className={`drawing-view-handle${drag?.viewId === v.id ? " dragging" : ""}${selView === v.id ? " selected" : ""}`}
              x={v.box[0] - 3}
              y={H - v.box[3] - 3}
              width={v.box[2] - v.box[0] + 6}
              height={v.box[3] - v.box[1] + 6}
              onPointerDown={(e) => {
                if (e.button !== 0 || useStore.getState().refuseReadOnly()) return;
                e.stopPropagation();
                useStore.getState().selectDim(null);
                setSelView(v.id);
                (e.target as Element).setPointerCapture(e.pointerId);
                const start = toSheet(e);
                setDrag({ viewId: v.id, start, from: v.centre, at: v.centre });
              }}
            >
              <title>{`${viewName(drawing, v)} view — ${v.kind === "detail" ? "" : "click to set its scale, "}drag to move`}</title>
            </rect>
          ))}
        {tool === "select" && selPlaced && !drag && (
          <rect
            className="drawing-view-resize"
            x={selPlaced.box[2] + 3 - 1.8}
            y={H - selPlaced.box[3] - 3 - 1.8}
            width={3.6}
            height={3.6}
            data-testid="view-resize"
            onPointerDown={(e) => {
              if (e.button !== 0 || useStore.getState().refuseReadOnly()) return;
              e.stopPropagation();
              (e.target as Element).setPointerCapture(e.pointerId);
              setResize({ viewId: selPlaced.id, centre: selPlaced.centre, corner: [selPlaced.box[2], selPlaced.box[3]], from: selPlaced.scale, scale: selPlaced.scale });
            }}
          >
            <title>Drag to make this view bigger or smaller (it snaps to standard scales)</title>
          </rect>
        )}
        {tool === "select" &&
          layout?.notes.map((n) => {
            const onPointerDown = (e: ReactPointerEvent<SVGElement>) => {
              if (e.button !== 0 || useStore.getState().refuseReadOnly()) return;
              e.stopPropagation();
              const st = useStore.getState();
              setSelView(null);
              if (addHeld(e)) return st.selectDims(toggled(st.selectedDims, n.id));
              st.selectDim(n.id);
              (e.target as Element).setPointerCapture(e.pointerId);
              const note = drawing.notes?.find((x) => x.id === n.id);
              if (note) setNoteDrag({ id: n.id, start: toSheet(e), from: note.at, at: note.at });
            };
            // Sketch shapes are grabbed along their lines (a hatched area anywhere inside), so ones close together can each be picked.
            if (n.lines)
              return (
                <g key={n.id} data-sketch-note={n.id}>
                  {n.lines.map((l, k) => {
                    const points = l.map((v, j) => (j % 2 ? H - v : v)).join(" ");
                    const cls = `drawing-sketch-handle${n.fill ? " area" : ""}${isSelected(n.id) ? " selected" : ""}`;
                    return n.fill ? (
                      <polygon key={k} className={cls} points={points} onPointerDown={onPointerDown}>
                        <title>A hatched area — drag to move it; Delete removes it</title>
                      </polygon>
                    ) : (
                      <polyline key={k} className={cls} points={points} onPointerDown={onPointerDown}>
                        <title>Drag to move this line; set its weight in the panel; Delete removes it</title>
                      </polyline>
                    );
                  })}
                </g>
              );
            return (
              <rect
                key={n.id}
                className={`drawing-note-handle${isSelected(n.id) ? " selected" : ""}`}
                x={n.box[0] - 1}
                y={H - n.box[3] - 1}
                width={n.box[2] - n.box[0] + 2}
                height={n.box[3] - n.box[1] + 2}
                data-note={n.id}
                onPointerDown={onPointerDown}
              >
                <title>Drag to move this note; edit its text in the panel; Delete removes it</title>
              </rect>
            );
          })}
        {tool === "select" &&
          selectedDims.length === 1 &&
          (() => {
            const note = drawing.notes?.find((x) => x.id === selectedDims[0] && x.image);
            const placed = note && layout?.notes.find((x) => x.id === note.id);
            if (!note?.image || !placed || noteDrag) return null;
            return (
              <rect
                className="drawing-view-resize"
                x={placed.box[2] - 1.8}
                y={H - placed.box[1] - 1.8}
                width={3.6}
                height={3.6}
                data-testid="image-resize"
                onPointerDown={(e) => {
                  if (e.button !== 0 || useStore.getState().refuseReadOnly()) return;
                  e.stopPropagation();
                  (e.target as Element).setPointerCapture(e.pointerId);
                  setImgResize({ id: note.id, left: note.at[0], w: note.image!.w });
                }}
              >
                <title>Drag to make the picture bigger or smaller (it keeps its shape)</title>
              </rect>
            );
          })()}
        {tool === "select" && layout?.holeTable && (
          <rect
            className="drawing-note-handle"
            x={layout.holeTable.box[0] - 1}
            y={H - layout.holeTable.box[3] - 1}
            width={layout.holeTable.box[2] - layout.holeTable.box[0] + 2}
            height={layout.holeTable.box[3] - layout.holeTable.box[1] + 2}
            data-testid="hole-table"
            onPointerDown={(e) => {
              if (e.button !== 0 || !layout.holeTable || useStore.getState().refuseReadOnly()) return;
              e.stopPropagation();
              (e.target as Element).setPointerCapture(e.pointerId);
              const corner: P2 = [layout.holeTable.box[0], layout.holeTable.box[3]];
              setTableDrag({ start: toSheet(e), from: corner, at: corner });
            }}
          >
            <title>Drag the hole table anywhere on the sheet (the views then use the room it leaves)</title>
          </rect>
        )}
        {tool === "select" && layout?.bendTable && (
          <rect
            className="drawing-note-handle"
            x={layout.bendTable.box[0] - 1}
            y={H - layout.bendTable.box[3] - 1}
            width={layout.bendTable.box[2] - layout.bendTable.box[0] + 2}
            height={layout.bendTable.box[3] - layout.bendTable.box[1] + 2}
            data-testid="bend-table"
            onPointerDown={(e) => {
              if (e.button !== 0 || !layout.bendTable || useStore.getState().refuseReadOnly()) return;
              e.stopPropagation();
              (e.target as Element).setPointerCapture(e.pointerId);
              const corner: P2 = [layout.bendTable.box[0], layout.bendTable.box[3]];
              setTableDrag({ start: toSheet(e), from: corner, at: corner, which: "bend" });
            }}
          >
            <title>Drag the bend table anywhere on the sheet (the views then use the room it leaves)</title>
          </rect>
        )}
        {tableDrag &&
          (() => {
            const t = tableDrag.which === "bend" ? layout?.bendTable : layout?.holeTable;
            return t ? <rect className="drawing-cut-preview" fill="none" x={tableDrag.at[0]} y={H - tableDrag.at[1]} width={t.box[2] - t.box[0]} height={t.box[3] - t.box[1]} /> : null;
          })()}
        {tool === "select" &&
          layout?.dims.map((d) => {
            const onPointerDown = (e: ReactPointerEvent<SVGElement>) => {
              // Right button: remember it (a click flips its arrows when the button comes up) and let the sheet pan.
              if (e.button === 2) rightDown.current = d.arrows && !useStore.getState().versionView ? { dimId: d.id, x: e.clientX, y: e.clientY } : null;
              if (e.button !== 0 || useStore.getState().refuseReadOnly()) return;
              e.stopPropagation();
              const st = useStore.getState();
              setSelView(null);
              if (addHeld(e)) return st.selectDims(toggled(st.selectedDims, d.id));
              st.selectDim(d.id);
              (e.target as Element).setPointerCapture(e.pointerId);
              startDimDrag(d, toSheet(e));
            };
            const kind = drawing.dimensions?.find((x) => x.id === d.id)?.type;
            const how =
              kind === "horizontal" || kind === "vertical" || kind === "aligned"
                ? "Drag the number along the line, or out to move the line (Shift-drag lifts it off the line)"
                : kind === "diameter" || kind === "radius" || kind === "chamfer"
                  ? "Drag the number anywhere (the leader follows)"
                  : kind === "angle"
                    ? "Drag the number round the arc, or in and out to move the arc; into another corner to measure that angle (Shift-drag keeps this angle and lets the number go past its lines)"
                    : kind === "arcLength"
                      ? "Drag the number round the arc, or in and out to move the arc"
                      : kind === "ordinate"
                        ? "Drag the number out along its leader, or sideways (the leader jogs across to it)"
                        : "Drag to move this dimension";
            const tip = d.found
              ? `${how}; Delete removes it${d.arrows ? "; right-click to flip its arrows" : ""}`
              : "What this dimension measured has changed too much — delete it and add it again";
            return (
              <g key={d.id}>
                {/* The whole number (and any lines stacked after it) can be grabbed, not just its middle. */}
                {dimTextOutlines(layout.prims, d.from, d.to).map((pts, i) => (
                  <polygon
                    key={i}
                    className="drawing-dim-text"
                    points={pts.map((v, k) => (k % 2 ? H - v : v)).join(" ")}
                    data-dim={d.id}
                    onPointerDown={onPointerDown}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <title>{tip}</title>
                  </polygon>
                ))}
                <circle
                  className={`drawing-dim-handle${isSelected(d.id) ? " selected" : ""}`}
                  cx={d.label[0]}
                  cy={H - d.label[1] - 1.5}
                  r={4}
                  data-dim={d.id}
                  onPointerDown={onPointerDown}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  <title>{tip}</title>
                </circle>
              </g>
            );
          })}
        {previewPrims.map((p, i) => renderPrim(p, -1 - i, "#1f6fd1"))}
        {sketching && sketchHover && sketchHover.kind === "point" && <circle cx={sketchHover.at[0]} cy={H - sketchHover.at[1]} r={1.2} className="drawing-snap" />}
        {sketching &&
          sketchPts.map((q, i) => <circle key={`sp${i}`} cx={q[0]} cy={H - q[1]} r={0.8} className="drawing-snap picked" />)}
        {firstMark?.point && <circle cx={firstMark.point[0]} cy={H - firstMark.point[1]} r={1.2} className="drawing-snap picked" />}
        {firstMark?.line && (
          <line x1={firstMark.line[0][0]} y1={H - firstMark.line[0][1]} x2={firstMark.line[1][0]} y2={H - firstMark.line[1][1]} className="drawing-snap-line picked" />
        )}
        {hover && (
          <circle
            cx={hover.kind === "line" ? (hover.sheetA[0] + hover.sheetB[0]) / 2 : hover.sheet[0]}
            cy={H - (hover.kind === "line" ? (hover.sheetA[1] + hover.sheetB[1]) / 2 : hover.sheet[1])}
            r={hover.kind === "circle" ? hover.sheetR : 1.2}
            className={`drawing-snap ${hover.kind}`}
          />
        )}
        {hover?.kind === "line" && <line x1={hover.sheetA[0]} y1={H - hover.sheetA[1]} x2={hover.sheetB[0]} y2={H - hover.sheetB[1]} className="drawing-snap-line" />}
        {selectedPlaced.map((d) => (
          <circle key={d.id} cx={d.label[0]} cy={H - d.label[1] - 1.5} r={4.5} className="drawing-dim-selected" />
        ))}
        {selBox && (
          <rect
            x={Math.min(selBox.from[0], selBox.to[0])}
            y={H - Math.max(selBox.from[1], selBox.to[1])}
            width={Math.abs(selBox.to[0] - selBox.from[0])}
            height={Math.abs(selBox.to[1] - selBox.from[1])}
            className={`drawing-select-box${selBox.to[0] < selBox.from[0] ? " crossing" : ""}`}
          />
        )}
        {cutFrom && <circle cx={cutFrom[0]} cy={H - cutFrom[1]} r={1.2} className="drawing-snap picked" />}
        {cutFrom && cutHover && <line x1={cutFrom[0]} y1={H - cutFrom[1]} x2={cutHover.sheet[0]} y2={H - cutHover.sheet[1]} className="drawing-cut-preview" />}
        {cutHover && <circle cx={cutHover.sheet[0]} cy={H - cutHover.sheet[1]} r={1.2} className="drawing-snap point" />}
        {detailCircle && <circle cx={detailCircle.c[0]} cy={H - detailCircle.c[1]} r={detailCircle.r} className="drawing-cut-preview" fill="none" />}
        {breakRect && (
          <rect
            x={Math.min(breakRect.a[0], breakRect.b[0])}
            y={H - Math.max(breakRect.a[1], breakRect.b[1])}
            width={Math.abs(breakRect.b[0] - breakRect.a[0])}
            height={Math.abs(breakRect.b[1] - breakRect.a[1])}
            className="drawing-cut-preview"
            fill="none"
          />
        )}
      </svg>
      {message && <div className="drawing-message">{message}</div>}
      {!message && selPlaced && selDrawn && (
        <div className="drawing-view-bar" role="group" aria-label="Selected view">
          <label htmlFor="selected-view-scale">{viewName(drawing, selPlaced)} view — scale</label>
          <select
            id="selected-view-scale"
            value={selDrawn.scale ? String(selDrawn.scale) : ""}
            onChange={(e) => change((d) => withViewScale(d, selPlaced.id, e.target.value ? Number(e.target.value) : undefined, projections, info))}
          >
            <option value="">Same as the sheet ({scaleLabel(layout!.scale)})</option>
            {STANDARD_SCALES.map((sc) => (
              <option key={sc} value={String(sc)}>
                {scaleLabel(sc)}
              </option>
            ))}
          </select>
          <span className="drawing-view-bar-hint">or drag its corner handle</span>
        </div>
      )}
      {layout && !layout.tooBig && layout.offSheet && <div className="drawing-message warn">{offSheetMessage(layout, (v) => viewName(drawing, v))}</div>}
      {layout?.tooBig &&
        (layout.ownTooBig ? (
          <div className="drawing-message warn">A view at its own scale is too big for this sheet. Click the view and choose a smaller scale (or use View scales in the panel), or choose a bigger sheet.</div>
        ) : (
          <div className="drawing-message warn">The part is too big for this sheet even at {scaleLabel(layout.scale)}. Try a bigger sheet.</div>
        ))}
      {!layout?.tooBig && layout?.holeTable?.tall && !drawing.holeTableAt && (
        <div className="drawing-message warn">The hole table is long for this sheet. Try a bigger sheet, or drag the table out of the way.</div>
      )}
      {!layout?.tooBig && layout?.bendTable?.tall && !drawing.bendTableAt && (
        <div className="drawing-message warn">The bend table is long for this sheet. Try a bigger sheet, or drag the table out of the way.</div>
      )}
      <div className="drawing-sheet-tabs" role="tablist" aria-label="Sheets">
        {pageIds(whole).map((id, i) => (
          <button
            type="button"
            key={id}
            role="tab"
            aria-selected={id === pageId}
            className={id === pageId ? "selected" : ""}
            onClick={() => {
              useSheetPage.getState().show(whole.id, id);
              useStore.getState().selectDim(null);
            }}
            title={`Show sheet ${i + 1}${sheetNames[i] ? ` (${sheetNames[i]})` : ""}`}
          >
            Sheet {i + 1}
          </button>
        ))}
        {sheetCount > 1 && (
          <button
            type="button"
            className="remove"
            aria-label={`Remove sheet ${sheetNo}`}
            title={`Remove sheet ${sheetNo} and everything on it`}
            onClick={() => {
              const st = useStore.getState();
              const ids = pageIds(whole);
              const next = ids[Math.max(0, ids.indexOf(pageId) - 1)];
              st.changeDrawing((d) => removePage(d, pageId));
              // (Removing sheet 1 makes sheet 2 the first.)
              useSheetPage.getState().show(whole.id, pageId === FIRST_PAGE ? FIRST_PAGE : next);
              st.selectDim(null);
              st.showToast(`Removed sheet ${sheetNo} and what was on it. Undo brings it back.`, "info");
            }}
          >
            <Icons.Cross size={12} />
          </button>
        )}
        <button
          type="button"
          className="add drawing-add-sheet-button"
          title="Add a sheet: its own paper size, scale and views — of this part or another part or assembly"
          aria-haspopup="menu"
          aria-expanded={addSheetOpen}
          onClick={() => setAddSheetOpen((o) => !o)}
        >
          + Sheet
        </button>
      </div>
      {addSheetOpen && <AddSheetMenu whole={whole} pageId={pageId} subject={subject} onClose={() => setAddSheetOpen(false)} />}
      {busy && layout && <div className="drawing-busy">Updating views…</div>}
    </div>
  );
}
