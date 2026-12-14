/**
 * The Loch depth model window: a loch's depth bands, traced by JuraCUT's Loch depths from the Bathymetrical Survey's
 * charts, made into a stepped print (src/terrain/lochModel.ts) — the loch sunk into a block, one terrace per depth, each
 * its own part and filament — and saved as a 3MF for Bambu Studio. Opened when JuraCUT sends a loch.
 */
import { useMemo, useState } from "react";

import { lochModel, lochModel3mf, filamentFor, LOCH_MODEL_DEFAULTS, type LochModelSpec } from "../terrain/lochModel";
import { downloadFile, safeFileName } from "./download";
import { openLochModel, useLochModel } from "./lochModelState";
import { Modal } from "./Modal";
import { useStore } from "../model/store";

/** Preview colours: the land, then the terraces pale to dark. */
const LAND = "#cdbf9e";
function shadeColour(k: number, n: number): string {
  const t = n <= 1 ? 1 : (k - 1) / (n - 1);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${mix(200, 30)},${mix(226, 70)},${mix(244, 150)})`;
}

export function LochModelDialog() {
  const loch = useLochModel((s) => s.loch);
  const [spec, setSpec] = useState<LochModelSpec>(LOCH_MODEL_DEFAULTS);
  const [slots, setSlots] = useState(4);
  const [saving, setSaving] = useState(false);
  const model = useMemo(() => (loch ? lochModel(loch, spec) : null), [loch, spec]);
  if (!loch || !model) return null;
  const close = () => openLochModel(null);
  const set = <K extends keyof LochModelSpec>(k: K, v: LochModelSpec[K]) => setSpec((s) => ({ ...s, [k]: v }));
  const numberBox = (value: number, onChange: (v: number) => void, step: number, min: number, max: number, unit: string, label: string) => (
    <span className="mountain-number">
      <input type="number" aria-label={label} value={value} step={step} min={min} max={max} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && onChange(Math.min(max, Math.max(min, e.target.valueAsNumber)))} />
      <span className="muted">{unit}</span>
    </span>
  );
  const n = loch.bands.length;
  const [W, D, H] = model.size;
  const fileName = safeFileName(`${loch.name} depth model`, "Loch depth model");
  const save = async () => {
    setSaving(true);
    try {
      const bytes = await lochModel3mf(model, loch.name, slots);
      downloadFile(new Blob([new Uint8Array(bytes)], { type: "model/3mf" }), `${fileName}.3mf`);
    } catch {
      useStore.getState().showToast("The 3MF couldn't be made in this browser.", "error");
    } finally {
      setSaving(false);
    }
  };
  // The preview: the block from above, each depth in its colour (rings as sent, y up → flipped for the screen).
  const m = spec.margin;
  let [x0, y0] = [Infinity, Infinity];
  for (const r of loch.bands[0].rings)
    for (const [x, y] of r) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
    }
  const path = (rings: [number, number][][]) => rings.map((r) => `M${r.map(([x, y]) => `${(x - x0 + m).toFixed(2)},${(D - (y - y0 + m)).toFixed(2)}`).join("L")}Z`).join("");
  const deepestUsed = spec.deepest ?? (n > 1 ? loch.bands[n - 1].depth * 2 - loch.bands[n - 2].depth : loch.bands[0].depth + 1);

  return (
    <Modal
      title={`Loch depth model — ${loch.name}`}
      onClose={close}
      width={1060}
      footer={
        <>
          <button type="button" className="text-button" onClick={close}>
            Close
          </button>
          <button type="button" className="primary-button" disabled={saving || !model.parts.length} onClick={() => void save()}>
            {saving ? "Saving…" : "Save the model (.3mf)"}
          </button>
        </>
      }
    >
      <div className="mountain-layout">
        <div className="mountain-side">
          <h3 className="library-heading">The steps</h3>
          <div className="segmented two" role="radiogroup" aria-label="Steps">
            {(
              [
                ["equal", "All the same height"],
                ["depth", "In proportion to depth"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={spec.steps === k} className={spec.steps === k ? "selected" : ""} onClick={() => set("steps", k)}>
                {label}
              </button>
            ))}
          </div>
          {spec.steps === "equal" ? (
            <div className="mountain-row">
              <span>Each step</span>
              {numberBox(spec.step, (v) => set("step", v), 0.2, 0.2, 10, "mm", "Each step")}
            </div>
          ) : (
            <>
              <div className="mountain-row">
                <span>Deepest point</span>
                {numberBox(Math.round(deepestUsed), (v) => set("deepest", v), 1, 1, 5000, `${loch.units} (from the chart)`, "Deepest point")}
              </div>
              <div className="mountain-row">
                <span>Printed down</span>
                {numberBox(spec.relief, (v) => set("relief", v), 0.5, 1, 60, "mm at the deepest", "Printed down")}
              </div>
            </>
          )}
          <h3 className="library-heading">The block</h3>
          <div className="mountain-row">
            <span>Floor</span>
            {numberBox(spec.floor, (v) => set("floor", v), 0.2, 0.4, 20, "mm under the deepest", "Floor")}
          </div>
          <div className="mountain-row">
            <span>Land round</span>
            {numberBox(spec.margin, (v) => set("margin", v), 1, 1, 60, "mm", "Land round")}
          </div>
          <h3 className="library-heading">Filaments</h3>
          <div className="segmented two" role="radiogroup" aria-label="Filament slots">
            {[4, 8].map((k) => (
              <button key={k} type="button" role="radio" aria-checked={slots === k} className={slots === k ? "selected" : ""} onClick={() => setSlots(k)}>
                {k === 4 ? "One AMS (4)" : "Two AMS (8)"}
              </button>
            ))}
          </div>
          <ul className="loch-model-parts">
            {model.parts.map((p) => (
              <li key={p.label}>
                <span className="loch-model-swatch" style={{ background: p.shade ? shadeColour(p.shade, n) : LAND }} />
                <span>{p.label}</span>
                <span className="muted small">
                  top {Math.round(p.z1 * 100) / 100} mm · slot {filamentFor(p.shade, slots)}
                </span>
              </li>
            ))}
          </ul>
          <p className="muted small">Load the AMS slots with the colours you'd like: the land on slot 1, then pale to dark blues. Any can be changed in Bambu Studio.</p>
          {model.warnings.map((w) => (
            <p key={w} className="error-text small">
              {w}
            </p>
          ))}
        </div>
        <div>
          <div className="loch-model-preview">
            <svg viewBox={`0 0 ${W} ${D}`} preserveAspectRatio="xMidYMid meet" aria-label="The model from above">
              <rect x={0} y={0} width={W} height={D} rx={1} fill={LAND} />
              {loch.bands.map((b, k) => (
                <path key={b.depth} d={path(b.rings)} fill={shadeColour(k + 1, n)} fillRule="evenodd" stroke="rgba(0,0,0,0.35)" strokeWidth={0.25} />
              ))}
            </svg>
          </div>
          <p className="muted small">
            {W} × {D} × {H} mm · {n} {n === 1 ? "depth" : "depths"} ({loch.bands.map((b) => b.depth).join(", ")} {loch.units}). Every depth is its own part, so each prints in its own filament — as a filament change at that height would.
          </p>
          {loch.source && <p className="muted small">{loch.source}.</p>}
        </div>
      </div>
    </Modal>
  );
}
