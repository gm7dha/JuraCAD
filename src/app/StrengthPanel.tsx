import { useEffect, useMemo } from "react";

import { DIRECTION_LABELS, type LoadDirection, type StrengthInput } from "../analysis/strength";
import { GRAVITY, safetyText, STRENGTH_MATERIALS, strengthMaterialOf } from "../analysis/strengthMaterials";
import { bendScale, keyGradient, vertexColours } from "../analysis/stressColours";
import type { Detail } from "../analysis/voxelise";
import type { PartMesh } from "../kernel/protocol";
import { activeAssembly, activeDrawing, studioParts, useDocument, useLengthUnit, useStore } from "../model/store";
import { lengthNumber } from "../model/units";
import { viewportApi } from "../viewport/Viewport";
import { LevelIcon } from "./CheckDialog";
import { Icons } from "./icons";
import { STRENGTH_START, toggleStrength, toggleStrengthFace, useStrengthPanel } from "./strengthState";
import { runStrength, STOPPED, stopStrength } from "./strengthRunner";

/** Marks in the view (also the key's colours). */
export const STRENGTH_COLOURS = { fixed: "#3949ab", load: "#ff8c1a" };

const DETAILS: { key: Detail; label: string }[] = [
  { key: "quick", label: "Quick (rough)" },
  { key: "usual", label: "Usual" },
  { key: "fine", label: "Fine (slower)" },
];

/** A face's triangles as 9 numbers each (for marking it in the view). */
function faceTriangles(p: PartMesh, faces: number[]): Float32Array {
  const out: number[] = [];
  for (const f of faces) {
    const g = p.faceGroups[f];
    if (!g) continue;
    for (let i = g.start; i < g.start + g.count; i++) {
      const v = p.triangles[i];
      out.push(p.vertices[3 * v], p.vertices[3 * v + 1], p.vertices[3 * v + 2]);
    }
  }
  return Float32Array.from(out);
}

/** The Strength check panel (Part Studios only), where the 3D print panel sits. */
export function StrengthPanel() {
  const open = useStrengthPanel((s) => s.open);
  const elsewhere = useStore((s) => activeAssembly(s) !== null || activeDrawing(s) !== null);
  if (!open || elsewhere) return null;
  return <StrengthPanelBody />;
}

function StrengthPanelBody() {
  const st = useStrengthPanel();
  const set = (patch: Partial<typeof st>) => useStrengthPanel.setState(patch);
  const doc = useDocument();
  const unit = useLengthUnit();
  const parts = useStore(studioParts);
  const solids = useMemo(() => parts.filter((p) => !p.surface), [parts]);
  const part = solids.find((p) => p.id === st.partId) ?? (solids.length === 1 ? solids[0] : undefined);
  const ownMaterial = (part && doc.materials?.[part.id]) || "pla";
  const material = strengthMaterialOf(st.material === "own" ? ownMaterial : st.material);
  const stale = !!st.result && st.checked !== part;

  // The only part is the one checked.
  useEffect(() => {
    if (!st.partId && part) set({ partId: part.id });
  }, [part, st.partId]);
  // A rebuilt part with fewer faces: forget faces that are gone.
  useEffect(() => {
    if (!part) return;
    const n = part.faceGroups.length;
    const s = useStrengthPanel.getState();
    if (s.fixed.some((f) => f >= n) || s.loads.some((f) => f >= n)) set({ fixed: s.fixed.filter((f) => f < n), loads: s.loads.filter((f) => f < n) });
  }, [part]);

  // Picking: each face clicked joins (or leaves) the list being picked.
  useEffect(() => {
    if (!st.picking) return;
    useStore.getState().setSelection([]);
    return useStore.subscribe((s, prev) => {
      if (s.selection === prev.selection) return;
      const face = s.selection.find((i) => i.kind === "face");
      if (!face) return;
      const as = useStrengthPanel.getState().picking;
      useStore.getState().setSelection([]);
      if (!as) return;
      const p = studioParts(useStore.getState()).find((q) => q.id === face.partId);
      if (!p || p.surface) {
        useStore.getState().showToast("Pick a face of a solid part (surfaces have no inside to check).", "info");
        return;
      }
      if (useStrengthPanel.getState().partId && useStrengthPanel.getState().partId !== p.id)
        useStore.getState().showToast(`Now checking ${p.name} (one part at a time).`, "info");
      toggleStrengthFace(p.id, face.index, as);
    });
  }, [st.picking]);
  useEffect(() => {
    if (!st.picking) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && set({ picking: null });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [st.picking]);

  // What's shown in the view.
  const result = st.result && !stale ? st.result : null;
  const scale = result ? bendScale(result.maxDeflection, result.size) : 1;
  useEffect(() => {
    const view = viewportApi.current;
    if (!view) return;
    if (!part) {
      view.setStrengthView(null);
      return;
    }
    const marks = [
      { triangles: faceTriangles(part, st.fixed), colour: STRENGTH_COLOURS.fixed, opacity: result ? 0.45 : 0.7 },
      { triangles: faceTriangles(part, st.loads), colour: STRENGTH_COLOURS.load, opacity: result ? 0.45 : 0.7 },
    ];
    if (!result) {
      view.setStrengthView({ marks });
      return;
    }
    const bend = st.view === "bend";
    const o = result.overlay;
    const values = bend ? Float32Array.from({ length: o.stress.length }, (_, i) => Math.hypot(o.move[3 * i], o.move[3 * i + 1], o.move[3 * i + 2])) : o.stress;
    const colours = vertexColours(values, bend ? result.maxDeflection : result.maxStress);
    // Lights work in linear colour.
    for (let i = 0; i < colours.length; i++) colours[i] = colours[i] ** 2.2;
    const positions = o.positions.slice();
    if (bend) for (let i = 0; i < positions.length; i++) positions[i] += scale * o.move[i];
    view.setStrengthView({ marks: bend ? [] : marks, overlay: { positions, colours, triangles: o.triangles }, hidePart: bend ? part.id : undefined });
  }, [part, st.fixed, st.loads, result, st.view, scale]);
  useEffect(() => () => viewportApi.current?.setStrengthView(null), []);

  const force = (() => {
    const v = Number(st.amount);
    return Number.isFinite(v) && v > 0 ? (st.unit === "kg" ? v * GRAVITY : v) : 0;
  })();
  const ready = !!part && st.fixed.length > 0 && st.loads.length > 0 && force > 0;
  const missing = !part
    ? "Click a face of the part to check."
    : !st.fixed.length
      ? "Pick the faces that are held still."
      : !st.loads.length
        ? "Pick the faces the force pushes on."
        : !(force > 0)
          ? "Type how big the force is."
          : "";

  const check = async () => {
    if (!part || !ready) return;
    set({ running: true, progress: 0, words: "Starting…", error: null, picking: null });
    const input: StrengthInput = {
      vertices: part.vertices,
      normals: part.normals,
      triangles: part.triangles,
      faceGroups: part.faceGroups.map((g) => ({ start: g.start, count: g.count })),
      fixedFaces: st.fixed,
      loadFaces: st.loads,
      force,
      direction: st.direction,
      material: material.key,
      detail: st.detail,
    };
    const r = await runStrength(input, (progress, words) => set({ progress, words }));
    if (!r.ok && r.error === STOPPED) return;
    if (r.ok) set({ running: false, result: r, checked: part, error: null, view: "stress" });
    else set({ running: false, result: null, error: r.error });
  };

  const len = (mm: number) => `${lengthNumber(mm, unit, unit === "in" ? 4 : mm < 0.1 ? 3 : 2)} ${unit}`;
  const mpa = (x: number) => `${x >= 100 ? Math.round(x) : x >= 10 ? x.toFixed(1) : x.toFixed(2)} MPa`;

  const facesRow = (as: "fixed" | "load", title: string, list: number[], hint: string) => (
    <div className="strength-faces">
      <div className="strength-faces-head">
        <span className="laser-swatch" style={{ background: STRENGTH_COLOURS[as === "fixed" ? "fixed" : "load"] }} aria-hidden="true" />
        <strong>{title}</strong>
        <span className="muted small">{list.length ? `${list.length} face${list.length === 1 ? "" : "s"}` : "none yet"}</span>
      </div>
      <div className="strength-faces-buttons">
        <button className={st.picking === as ? "primary-button" : "text-button"} onClick={() => set({ picking: st.picking === as ? null : as })} disabled={st.running} title={hint}>
          {st.picking === as ? "Done picking" : "Pick faces…"}
        </button>
        {list.length > 0 && (
          <button className="text-button" onClick={() => set(as === "fixed" ? { fixed: [] } : { loads: [] })} disabled={st.running}>
            Clear
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="section-panel strength-panel" role="region" aria-label="Strength check">
      <div className="section-header">
        <strong>Strength check</strong>
        <button className="icon-button small" onClick={() => toggleStrength(false)} title="Close the strength check" aria-label="Close strength check">
          <Icons.Cross size={14} />
        </button>
      </div>
      <p className="muted small">How far a part bends and whether it will hold, for a force you choose. A quick estimate, not a guarantee.</p>
      {solids.length > 1 && (
        <>
          <label className="field-label" htmlFor="strength-part">
            Part
          </label>
          <select
            id="strength-part"
            className="full-select"
            value={part?.id ?? ""}
            onChange={(e) => useStrengthPanel.setState({ ...STRENGTH_START, partId: e.target.value || null, picking: "fixed", amount: st.amount, unit: st.unit, direction: st.direction })}
          >
            {!part && <option value="">Click a face of a part…</option>}
            {solids.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </>
      )}
      {st.picking && (
        <p className="small print-picking">
          {st.picking === "fixed" ? "Click the faces that are held still — screwed, glued or clamped." : "Click the faces the force pushes on."} (Esc to stop.)
        </p>
      )}
      {facesRow("fixed", "Held still", st.fixed, "Faces that don't move: screwed to a wall, clamped, glued")}
      {facesRow("load", "Pushed on", st.loads, "Faces the force pushes on (spread evenly over them)")}

      <div className="laser-option">
        <label htmlFor="strength-amount">Force</label>
        <span className="strength-amount">
          <input
            id="strength-amount"
            type="number"
            min={0}
            step="any"
            value={st.amount}
            onChange={(e) => set({ amount: e.target.value })}
            aria-label="How big the force is"
          />
          <select value={st.unit} onChange={(e) => set({ unit: e.target.value as "N" | "kg" })} aria-label="Force or weight">
            <option value="N">N (newtons)</option>
            <option value="kg">kg hung on it</option>
          </select>
        </span>
      </div>
      {st.unit === "kg" && force > 0 && <p className="muted small">{Math.round(force * 10) / 10} N — what that mass weighs.</p>}
      <div className="laser-option">
        <label htmlFor="strength-direction">Direction</label>
        <select id="strength-direction" value={st.direction} onChange={(e) => set({ direction: e.target.value as LoadDirection })}>
          {(Object.keys(DIRECTION_LABELS) as LoadDirection[]).map((d) => (
            <option key={d} value={d}>
              {DIRECTION_LABELS[d]}
            </option>
          ))}
        </select>
      </div>
      <div className="laser-option">
        <label htmlFor="strength-material">Material</label>
        <select id="strength-material" value={st.material} onChange={(e) => set({ material: e.target.value })}>
          <option value="own">The part's own ({strengthMaterialOf(ownMaterial).label})</option>
          {STRENGTH_MATERIALS.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <div className="laser-option">
        <label htmlFor="strength-detail">Detail</label>
        <select id="strength-detail" value={st.detail} onChange={(e) => set({ detail: e.target.value as Detail })}>
          {DETAILS.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </select>
      </div>

      {st.running ? (
        <div className="strength-progress" aria-live="polite">
          <progress max={1} value={st.progress} />
          <span className="muted small">{st.words}</span>
          <button
            className="text-button"
            onClick={() => {
              stopStrength();
              set({ running: false });
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button className={stale || !st.result ? "primary-button" : "text-button"} onClick={check} disabled={!ready} title={missing || "Work out how it bends and how strong it is"}>
          {st.result ? "Check again" : "Check strength"}
        </button>
      )}
      {!ready && !st.running && <p className="muted small">{missing}</p>}
      {st.error && <p className="dialog-error">{st.error}</p>}

      {st.result && (
        <div className="print-report strength-report">
          <div className={`check-headline ${stale ? "warn" : st.result.verdict.level}`}>
            <LevelIcon level={stale ? "warn" : st.result.verdict.level} />
            <span>{stale ? "The part has changed since this check." : st.result.verdict.words}</span>
          </div>
          <dl className="strength-numbers">
            <dt>Bends up to</dt>
            <dd>{len(st.result.maxDeflection)}</dd>
            <dt>Highest stress</dt>
            <dd>{mpa(st.result.maxStress)}</dd>
            <dt>{material.label} gives at about</dt>
            <dd>{mpa(st.result.strength)}</dd>
            <dt title="How many times the force it could take before it gives">Safety factor</dt>
            <dd>{safetyText(st.result.safety)}</dd>
          </dl>
          <p className="small">
            <strong>Make it stronger: </strong>
            {st.result.hint}
          </p>
          {st.result.notes.map((n, i) => (
            <p key={i} className="muted small">
              {n}
            </p>
          ))}
          <div className="segmented strength-view" role="radiogroup" aria-label="Show">
            <button role="radio" aria-checked={st.view === "stress"} className={st.view === "stress" ? "selected" : ""} onClick={() => set({ view: "stress" })}>
              Stress
            </button>
            <button role="radio" aria-checked={st.view === "bend"} className={st.view === "bend" ? "selected" : ""} onClick={() => set({ view: "bend" })}>
              Bend{scale > 1 ? ` (×${scale})` : ""}
            </button>
          </div>
          <div className="strength-key">
            <div className="strength-key-bar" style={{ background: keyGradient() }} />
            <div className="strength-key-labels small">
              <span>{st.view === "bend" ? "0" : "0 MPa"}</span>
              <span>{st.view === "bend" ? len(st.result.maxDeflection) : mpa(st.result.maxStress)}</span>
            </div>
            {st.view === "bend" && scale > 1 && <p className="muted small">The bend is drawn {scale} times bigger than it really is, so you can see it.</p>}
          </div>
          <p className="muted small">
            {st.result.cells.toLocaleString("en-GB")} cubes of {len(st.result.cell)}, {st.result.iterations} steps.
          </p>
        </div>
      )}
    </div>
  );
}
