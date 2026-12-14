import { useEffect, useMemo, useState } from "react";

import type { Measurement } from "../geometry/measureMath";
import { getKernel } from "../kernel/connect";
import { activeAssembly, cornerPickFor, pickFor, useLengthUnit, useStore } from "../model/store";
import { livePicks, useAsmPicks } from "./asmMeasureState";
import { asmPickFor, useAssemblyInputs } from "./asmReadouts";
import { formatArea, formatLength, formatVolume } from "../model/units";
import { measureAsChip, readoutChip, rowsText } from "../model/massProps";
import { copyText } from "./MassPanel";
import { setMassState, useMassState } from "./massState";

const mm = (v: number) => formatLength(v);
const mm2 = (v: number) => formatArea(v);

/**
 * Onshape-style measurements for whatever is selected in the 3D view:
 * one thing shows its size, two show the gap and angle between them.
 */
export function MeasurePanel() {
  // In an assembly: faces, edges and corners clicked on copies, else two whole copies picked.
  const asm = useStore(activeAssembly);
  const asmSelection = useStore((s) => s.asmSelection);
  const asmPicks = useAsmPicks();
  const studioSelection = useStore((s) => s.selection);
  const studioSelectedParts = useStore((s) => s.selectedParts);
  const livePicked = useMemo(() => livePicks(asmPicks, asmSelection), [asmPicks, asmSelection]);
  const selection = asm ? livePicked : studioSelection;
  // Whole parts picked (Parts list or a selection box) are measured too.
  const selectedParts = asm ? asmSelection : studioSelectedParts;
  const wholeParts = selection.length === 0 && selectedParts.length > 0 && selectedParts.length <= 2;
  const parts = useStore((s) => s.parts);
  const editing = useStore((s) => s.editing !== null);
  const inputs = useAssemblyInputs(!!asm && (selection.length > 0 || wholeParts));
  const exploded = asm?.explode !== undefined;
  useLengthUnit(); // shown in the design's units
  const { measureSmall, copyMeasureOpen } = useMassState();
  const [result, setResult] = useState<Measurement | null>(null);

  useEffect(() => {
    setResult(null);
    if (editing) return;
    if (asm && !inputs) return;
    if (wholeParts) {
      let live = true;
      // (A copy picked in the list stands for every part in it when it's a sub-assembly: its first part is measured.)
      const copies = inputs ? selectedParts.map((id) => inputs.find((i) => i.id === id || i.id.startsWith(`${id}/`))?.id).filter((x): x is string => !!x) : [];
      (inputs ? getKernel().measureParts(copies, inputs) : getKernel().measureParts(selectedParts))
        .then((r) => live && setResult(r))
        .catch(() => live && setResult(null));
      return () => {
        live = false;
      };
    }
    if (selection.length === 0 || selection.length > 2) return;
    // Faces, edges and corners (a corner is a point).
    const picks = selection
      .map((item) => (asm ? asmPickFor(item) : item.kind === "vertex" ? cornerPickFor(parts, item) : pickFor(parts, item)))
      .filter((p): p is NonNullable<typeof p> => p !== null);
    if (picks.length !== selection.length) return;
    let current = true;
    (inputs ? getKernel().measure(picks, inputs, selection.map((item) => item.partId)) : getKernel().measure(picks))
      .then((r) => current && setResult(r))
      .catch(() => current && setResult(null));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, parts, editing, wholeParts, selectedParts, inputs]);

  if (editing || (selection.length === 0 && !wholeParts)) return null;
  if (selection.length > 2) {
    return (
      <div className="measure-panel" aria-label="Measurements">
        <p className="muted small">Select one or two things to measure them.</p>
      </div>
    );
  }
  if (!result || result.items.length === 0) return null;

  const rows: [string, string][] = [];
  result.items.forEach((item, i) => {
    const prefix = result.items.length > 1 ? `${i + 1}. ` : "";
    if (item.radius !== undefined) {
      rows.push([`${prefix}${item.label} — diameter`, mm(item.radius * 2)]);
      rows.push(["Radius", mm(item.radius)]);
      if (item.length !== undefined) rows.push(["Length round it", mm(item.length)]);
    }
    if (item.length !== undefined && item.radius === undefined) rows.push([`${prefix}${item.label} — length`, mm(item.length)]);
    if (item.area !== undefined) rows.push([`${prefix}${item.label} — area`, mm2(item.area)]);
    if (item.volume !== undefined) rows.push([`${prefix}${item.label} — volume`, formatVolume(item.volume)]);
    if (item.point) rows.push([`${prefix}${item.label} — X / Y / Z`, item.point.map((v) => mm(v)).join(" / ")]);
  });
  if (result.centreDistance) {
    const c = result.centreDistance;
    rows.push(["Centre to centre", mm(c.total)]);
    rows.push(["  along X / Y / Z", `${mm(c.dx)} / ${mm(c.dy)} / ${mm(c.dz)}`]);
  }
  if (result.distance !== undefined) rows.push(["Closest distance", wholeParts && result.distance < 1e-6 ? (result.overlap ? "0 (they overlap)" : "0 (touching)") : mm(result.distance)]);
  if (result.closest && result.distance !== undefined && result.distance > 1e-6) {
    const [a, b] = result.closest;
    rows.push(["  along X / Y / Z", `${mm(Math.abs(b[0] - a[0]))} / ${mm(Math.abs(b[1] - a[1]))} / ${mm(Math.abs(b[2] - a[2]))}`]);
  }
  if (result.overlap) rows.push(["Overlap", formatVolume(result.overlap)]);
  if (result.angle !== undefined) rows.push(["Angle", `${Math.round(result.angle * 100) / 100}°`]);

  // Made small: a chip with the first number, clicked to open it again (session only). Whole copies picked in an
  // assembly start small too (see measureAsChip).
  const wholeCopies = !!asm && wholeParts;
  if (measureAsChip({ small: measureSmall, assembly: !!asm, wholeCopies: wholeParts, copiesOpen: copyMeasureOpen })) {
    return (
      <button type="button" className="readout-button readout-chip" onClick={() => setMassState(wholeCopies ? { measureSmall: false, copyMeasureOpen: true } : { measureSmall: false })} title="Measurements — click to show them all">
        {readoutChip("Measure", rows)}
      </button>
    );
  }
  return (
    <div className="measure-panel" aria-label="Measurements" role="status">
      <div className="measure-title readout-head">
        <span>Measure</span>
        <span className="readout-actions">
          <button type="button" className="icon-button small" onClick={() => copyText(rowsText("Measure", rows), "Measurements")} title="Copy these numbers">
            Copy
          </button>
          <button type="button" className="icon-button small" onClick={() => setMassState(wholeCopies ? { copyMeasureOpen: false } : { measureSmall: true })} aria-label="Make measurements small" title="Make it small (click the chip to show it again)">
            –
          </button>
        </span>
      </div>
      <table>
        <tbody>
          {rows.map(([k, v], i) => (
            <tr key={i}>
              <td>{k}</td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(wholeParts ? selectedParts.length === 1 : selection.length === 1) && (
        <p className="muted small">
          {wholeParts
            ? asm
              ? "Shift-click a second copy in the list to measure between them, or click faces, edges or corners of the copies."
              : "Select a second part (Shift or Ctrl-click in the Parts list) to measure between them."
            : "Shift-click a second thing to measure between them."}
        </p>
      )}
      {asm && exploded && <p className="muted small">Measured as put together, not exploded.</p>}
    </div>
  );
}
