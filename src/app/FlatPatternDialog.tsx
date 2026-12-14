import { useMemo } from "react";

import { sheetDxf, sheetSvg } from "../drawing/export";
import { flatPrims, flatSize } from "../sheetmetal/flatExport";
import { bendCells, flatBendRows } from "../drawing/bendTable";
import { activeFeatures, studioParts, useDocument, useLengthUnit, useStore } from "../model/store";
import { lengthNumber } from "../model/units";
import { downloadFile, safeFileName } from "./download";
import { Modal } from "./Modal";
import type { PartMesh } from "../kernel/protocol";

/** The sheet metal part the flat pattern is for: the one selected, or the only one there is. */
export function flatPatternPart(parts: PartMesh[], selected: string[]): PartMesh | undefined {
  const sheets = parts.filter((p) => p.flat);
  return sheets.find((p) => selected.includes(p.id)) ?? (sheets.length === 1 ? sheets[0] : undefined);
}

/** A sheet metal part laid out flat, to check and save for laser cutting. */
export function FlatPatternDialog() {
  const parts = useStore(studioParts);
  const selected = useStore((s) => s.selectedParts);
  const features = useStore(activeFeatures);
  const doc = useDocument();
  const unit = useLengthUnit();
  const part = flatPatternPart(parts, selected);
  const close = () => useStore.getState().openDialog(null);
  const drawn = useMemo(() => {
    if (!part?.flat) return null;
    const { prims, size } = flatPrims(part.flat);
    // (The picture shown labels the bends; the files saved don't, so laser software sees only lines.)
    const shown = flatPrims(part.flat, { labels: true });
    return { prims, size, svg: sheetSvg(prims, size, `${part.name} flat pattern`), preview: sheetSvg(shown.prims, shown.size, `${part.name} flat pattern`) };
  }, [part]);

  if (!part?.flat || !drawn) {
    const many = parts.filter((p) => p.flat).length > 1;
    return (
      <Modal title="Flat pattern" onClose={close}>
        <p>
          {many
            ? "Select the sheet metal part (in the Parts list) to see its flat pattern."
            : "There's no sheet metal part here yet. Make one with Sheet metal (from a closed sketch), then bend flanges off it."}
        </p>
      </Modal>
    );
  }
  const flat = part.flat;
  const { width, height } = flatSize(flat);
  const mm = (v: number) => lengthNumber(v, unit);
  const base = safeFileName(`${doc.name} ${part.name} flat`, "flat pattern");
  const skipped = flat.notShown.map((id) => features.find((f) => f.id === id)?.name).filter(Boolean);

  return (
    <Modal
      title={`${part.name} — flat pattern`}
      onClose={close}
      width={720}
      footer={
        <>
          <button type="button" className="text-button" onClick={() => downloadFile(new Blob([drawn.svg], { type: "image/svg+xml" }), `${base}.svg`)}>
            Save SVG
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => downloadFile(new Blob([sheetDxf(drawn.prims)], { type: "application/dxf" }), `${base}.dxf`)}
            title="For laser cutters and CAD programs (millimetres): the outline on layer VISIBLE, bend lines on layer CENTRE"
          >
            Save DXF
          </button>
        </>
      }
    >
      <div className="flat-pattern-view">
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.preview)}`} alt={`Flat pattern of ${part.name}`} />
      </div>
      <p className="small">
        <strong>
          {mm(width)} × {mm(height)} {unit}
        </strong>{" "}
        flat, {mm(flat.thickness)} {unit} thick, {flat.bendLines.length} bend{flat.bendLines.length === 1 ? "" : "s"} (dashed: bend lines, inside radius {mm(flat.radius)} {unit},
        K-factor {flat.k}).
      </p>
      {flat.bends.length > 0 && (
        <table className="bend-table" aria-label="Bends">
          <thead>
            <tr>
              <th>Bend</th>
              <th>Direction</th>
              <th>Angle</th>
              <th>Inside radius</th>
              <th>K-factor</th>
              <th>Bend allowance</th>
            </tr>
          </thead>
          <tbody>
            {flatBendRows(flat).map((r) => {
              const [tag, way, angle, radius, k, allowance] = bendCells(r, unit);
              return (
                <tr key={tag}>
                  <td>{tag}</td>
                  <td>{way === "UP" ? "Up" : "Down"}</td>
                  <td>{angle}</td>
                  <td>
                    {radius.slice(1)} {unit}
                  </td>
                  <td>{k}</td>
                  <td>
                    {allowance} {unit}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {skipped.length > 0 && (
        <p className="dialog-hint">
          Not shown: changes to the part that aren't cuts through its flat walls ({skipped.join(", ")}) — for example something added to it, or a cut only
          through a bend.
        </p>
      )}
    </Modal>
  );
}
