import { useEffect, useMemo, useRef, useState } from "react";

import { getKernel } from "../kernel/connect";
import { FILE_LAYERS, LASER_LAYERS, layerCounts, layoutPieces, type LaserPiece } from "../laser/laser";
import { laserDxf, laserSvg } from "../laser/laserFiles";
import { outlinePiece, partFacing, sketchPiece, sketchSettingsFor, uniqueSources, type LaserOutline, type LaserSource } from "../laser/sources";
import { followedSketch } from "../sketch/areaClicks";
import { activeAssembly, activeDrawing, activeFeatures, pickFor, studioParts, useDocument, useLengthUnit, useStore } from "../model/store";
import { fromUnit, lengthNumber } from "../model/units";
import type { PartMesh } from "../kernel/protocol";
import { downloadFile, safeFileName } from "./download";
import { sendToJuraCUT } from "./juraLinkApp";
import { Icons } from "./icons";
import { useLaserPanel, type LaserChoice } from "./laserState";
import { laserDefaultsFor, notCutParts } from "../library/insert";

/** What the engine is asked for, for a choice (none for a sketch, which is read here). */
export function laserSources(
  choice: LaserChoice,
  parts: PartMesh[],
  selection: ReturnType<typeof useStore.getState>["selection"],
  selectedParts: string[],
  hidden: string[],
  facing: (p: PartMesh) => [number, number, number] | null = () => null,
  /** Parts left out of "every part" (a library design's living-hinge wall, cut from its flat sketch instead). */
  notCut: readonly string[] = [],
): LaserSource[] {
  const whole = (p: PartMesh): LaserSource => {
    if (p.flat) return { kind: "flat", partId: p.id };
    const toward = facing(p);
    return toward ? { kind: "part", partId: p.id, toward } : { kind: "part", partId: p.id };
  };
  if (choice === "all") return parts.filter((p) => !hidden.includes(p.id) && !p.surface && !notCut.includes(p.id)).map(whole);
  if (choice.startsWith("flat:")) return [{ kind: "flat", partId: choice.slice(5) }];
  if (choice !== "selection") return [];
  const faces = selection
    .filter((i) => i.kind === "face")
    .map((i) => pickFor(parts, i))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((pick): LaserSource => ({ kind: "face", pick }));
  const wholeParts = selectedParts.map((id) => parts.find((p) => p.id === id)).filter((p): p is PartMesh => !!p).map(whole);
  return uniqueSources([...faces, ...wholeParts]);
}

/** Shared empty list (a selector must not return a new array each time). */
const NONE: LaserOutline[] = [];

/**
 * Export for laser: true-size outlines to cut, score and engrave, saved as SVG
 * (for Bambu Studio's laser mode and other laser programs) or DXF. A side panel,
 * so faces can be clicked in the 3D view while it's open.
 */
export function LaserPanel() {
  const open = useLaserPanel((s) => s.open);
  const inAssembly = useStore((s) => activeAssembly(s) !== null);
  const inDrawing = useStore((s) => activeDrawing(s) !== null);
  if (!open || inAssembly || inDrawing) return null;
  return <LaserPanelBody />;
}

function LaserPanelBody() {
  const st = useLaserPanel();
  const doc = useDocument();
  const unit = useLengthUnit();
  const parts = useStore(studioParts);
  const features = useStore(activeFeatures);
  const selection = useStore((s) => s.selection);
  const selectedParts = useStore((s) => s.selectedParts);
  const hidden = useStore((s) => s.hiddenParts);
  const links = useStore((s) => s.sketchLinks);
  const showToast = useStore((s) => s.showToast);
  const sketches = useMemo(() => features.filter((f) => f.type === "sketch" && !f.suppressed && f.sketch), [features]);
  const sheets = parts.filter((p) => p.flat);
  const set = (patch: Partial<typeof st>) => useLaserPanel.setState(patch);

  // Clicking a face or picking a part while the panel is open uses it.
  const picked = selection.filter((i) => i.kind === "face").length + selectedParts.length;
  const lastPicked = useRef(picked);
  useEffect(() => {
    if (picked > 0 && picked !== lastPicked.current && st.source !== "selection") set({ source: "selection" });
    lastPicked.current = picked;
  }, [picked, st.source]);

  const sources = useMemo(
    () => laserSources(st.source, parts, selection, selectedParts, hidden, (p) => partFacing(p.featureIds, features, (sk) => followedSketch(sk, links)?.plane ?? null), notCutParts(doc)),
    [st.source, parts, selection, selectedParts, hidden, features, links, doc],
  );
  const [outlines, setOutlines] = useState<LaserOutline[]>(NONE);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  useEffect(() => {
    const n = ++asked.current;
    if (!sources.length) {
      setOutlines(NONE);
      setBusy(false);
      return;
    }
    setBusy(true);
    getKernel()
      .laserOutlines(sources)
      .then((r) => n === asked.current && setOutlines(r))
      .catch((e) => n === asked.current && setOutlines([{ ok: false, error: e instanceof Error ? e.message : String(e) }]))
      .finally(() => n === asked.current && setBusy(false));
  }, [sources]);

  // A sketch made by a library design (a rubber stamp…) comes with the settings it's meant for; leaving it goes back to the defaults.
  useEffect(() => {
    if (!st.source.startsWith("sketch:")) return;
    const d = laserDefaultsFor(useStore.getState().history.present, st.source.slice(7));
    const now = useLaserPanel.getState();
    const next = sketchSettingsFor({ text: now.text, shapes: now.shapes, open: now.open_, background: now.background, fromDesign: now.fromDesign }, d);
    set({ text: next.text, shapes: next.shapes, open_: next.open, background: next.background, fromDesign: next.fromDesign });
  }, [st.source]);

  const sketchFeature = st.source.startsWith("sketch:") ? sketches.find((f) => f.id === st.source.slice(7)) : undefined;
  const pieces: LaserPiece[] = useMemo(() => {
    if (sketchFeature) {
      const data = followedSketch(sketchFeature, links)?.data ?? sketchFeature.sketch!.data;
      return [sketchPiece(sketchFeature.name, data, { text: st.text, shapes: st.shapes, open: st.open_, background: st.background })];
    }
    return outlines.flatMap((o) => (o.ok ? [outlinePiece(o, { bends: st.bends })] : []));
  }, [sketchFeature, links, outlines, st.text, st.shapes, st.open_, st.background, st.bends]);
  const problems = sketchFeature ? [] : outlines.flatMap((o) => (o.ok ? [] : [o.error]));
  const sheet = useMemo(() => layoutPieces(pieces, { gap: st.gap, width: st.width, mirror: st.mirror }), [pieces, st.gap, st.width, st.mirror]);
  const counts = layerCounts(sheet);
  const empty = sheet.paths.length === 0;
  const preview = useMemo(() => (empty ? null : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(laserSvg(sheet, { preview: true }))}`), [sheet, empty]);

  const names = [...new Set(pieces.map((p) => p.name))];
  const base = safeFileName(names.length === 1 ? names[0] : `${doc.name} laser`, "laser");
  const save = (kind: "svg" | "dxf") => {
    const name = `${base}${st.mirror ? " mirrored" : ""}.${kind}`;
    const text = kind === "svg" ? laserSvg(sheet, { title: names.join(", ") || doc.name }) : laserDxf(sheet);
    downloadFile(new Blob([text], { type: kind === "svg" ? "image/svg+xml" : "application/dxf" }), name);
    showToast(`Saved ${name}`, "success");
  };
  const mm = (v: number) => lengthNumber(v, unit);
  const close = () => set({ open: false });

  return (
    <div className="section-panel print-panel laser-panel" role="region" aria-label="Export for laser">
      <div className="section-header">
        <strong>Export for laser</strong>
        <button className="icon-button small" onClick={close} title="Close the laser panel" aria-label="Close export for laser">
          <Icons.Cross size={14} />
        </button>
      </div>
      <label className="field-label" htmlFor="laser-source">
        What to cut
      </label>
      <select id="laser-source" className="full-select" value={st.source} onChange={(e) => set({ source: e.target.value })}>
        <option value="selection">Faces and parts you select{picked ? ` (${picked})` : ""}</option>
        <option value="all">Every part shown, side by side</option>
        {sketches.map((f) => (
          <option key={f.id} value={`sketch:${f.id}`}>
            Sketch: {f.name}
          </option>
        ))}
        {sheets.map((p) => (
          <option key={p.id} value={`flat:${p.id}`}>
            Flat pattern: {p.name}
          </option>
        ))}
      </select>
      {st.source === "selection" && !picked && (
        <p className="small print-picking">Click a flat face in the 3D view (Ctrl or ⌘ + click for more), or pick parts in the Parts list: a part gives its biggest flat face.</p>
      )}

      {sketchFeature && (
        <div className="laser-options">
          <label className="laser-check" title="For rubber stamps: everything inside the outline is engraved away except the letters and shapes, which stay raised">
            <input type="checkbox" checked={st.background} onChange={(e) => set({ background: e.target.checked })} />
            Engrave the background (rubber stamps)
          </label>
          {!st.background && (
          <>
          <label className="laser-option">
            Closed shapes
            <select value={st.shapes} onChange={(e) => set({ shapes: e.target.value as "cut" | "engrave" })}>
              <option value="cut">Cut out</option>
              <option value="engrave">Engrave</option>
            </select>
          </label>
          <label className="laser-option">
            Text
            <select value={st.text} onChange={(e) => set({ text: e.target.value as "cut" | "engrave" })}>
              <option value="engrave">Engrave</option>
              <option value="cut">Cut out</option>
            </select>
          </label>
          </>
          )}
          <label className="laser-option">
            Lines that don't close
            <select value={st.open_} onChange={(e) => set({ open_: e.target.value as "cut" | "score" })}>
              <option value="cut">Cut</option>
              <option value="score">Score</option>
            </select>
          </label>
        </div>
      )}
      {sources.some((q) => q.kind === "flat") && (
        <label className="laser-check">
          <input type="checkbox" checked={st.bends} onChange={(e) => set({ bends: e.target.checked })} /> Bend lines as scores (blue)
        </label>
      )}
      <label className="laser-check">
        <input type="checkbox" checked={st.mirror} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror (flip left to right, to engrave the back)
      </label>
      {pieces.length > 1 && (
        <div className="laser-options">
          <label className="laser-option">
            Gap between pieces
            <span className="laser-number">
              <input
                type="number"
                min={0}
                step={unit === "in" ? 0.05 : 1}
                value={lengthNumber(st.gap, unit)}
                onChange={(e) => Number.isFinite(e.target.valueAsNumber) && set({ gap: Math.max(0, fromUnit(e.target.valueAsNumber, unit)) })}
                aria-label={`Gap between pieces (${unit})`}
              />{" "}
              {unit}
            </span>
          </label>
          <label className="laser-option">
            Rows up to
            <span className="laser-number">
              <input
                type="number"
                min={0}
                step={unit === "in" ? 1 : 10}
                value={lengthNumber(st.width, unit)}
                onChange={(e) => Number.isFinite(e.target.valueAsNumber) && set({ width: Math.max(10, fromUnit(e.target.valueAsNumber, unit)) })}
                aria-label={`Row width (${unit})`}
              />{" "}
              {unit} wide
            </span>
          </label>
        </div>
      )}

      <div className="flat-pattern-view laser-preview">{preview ? <img src={preview} alt="The outlines to cut" /> : <span className="muted small">{busy ? "Reading the outlines…" : "Nothing to cut yet."}</span>}</div>
      {!empty && (
        <p className="small laser-size">
          <strong>
            {mm(sheet.size[0])} × {mm(sheet.size[1])} {unit}
          </strong>{" "}
          overall{pieces.length > 1 ? `, ${pieces.length} pieces` : ""} — saved at true size.
        </p>
      )}
      {problems.map((p, i) => (
        <p key={i} className="dialog-error small">
          {p}
        </p>
      ))}
      <ul className="laser-key small">
        {FILE_LAYERS.filter((g) => g.some((l) => counts[l] > 0) || g.includes("outer")).map((g) => {
          const l = g[0];
          const count = g.reduce((a, k) => a + counts[k], 0);
          return (
            <li key={l}>
              <span className="laser-swatch" style={{ background: LASER_LAYERS[l].colour }} /> <strong>{LASER_LAYERS[l].label}</strong>
              {count ? ` (${count})` : ""}: {LASER_LAYERS[l].hint}
            </li>
          );
        })}
      </ul>
      <p className="muted small">One colour per Bambu Suite process. In Bambu Suite, pick all the red lines with the Color selection tool and set them to Laser cutting, the blue lines to Laser line engraving, the black areas to Laser fill engraving; set the processing order to follow the colour layers (engraving, scoring, then cutting, holes first). Lines are hairlines, so the laser follows them exactly.</p>
      {counts.engrave > 0 && <p className="muted small">In the DXF, engraved areas are only their outlines (layer ENGRAVE): tell your laser program to fill them.</p>}
      <div className="laser-buttons">
        <button
          className="text-button send-to-juracut"
          onClick={() => void sendToJuraCUT(names.length === 1 ? names[0] : doc.name, laserSvg(layoutPieces(pieces, { gap: st.gap, width: st.width, mirror: false }), { title: names.join(", ") || doc.name }))}
          disabled={empty}
          title="Put these outlines on JuraCUT's bed (in its open tab, or a new one), to lay out and cut — not mirrored"
        >
          Send to JuraCUT
        </button>
        <button className="text-button" onClick={() => save("dxf")} disabled={empty} title="DXF with layers CUT, SCORE and ENGRAVE, in millimetres">
          Save DXF
        </button>
        <button className="primary-button" onClick={() => save("svg")} disabled={empty} title="SVG at true size in millimetres, coloured by layer — for Bambu Studio">
          <Icons.Export size={16} /> Save SVG
        </button>
      </div>
    </div>
  );
}
