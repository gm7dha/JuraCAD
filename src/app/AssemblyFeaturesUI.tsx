/**
 * Assembly features (Onshape's) and Edit in context, in the app:
 * - `AssemblyFeaturesSection`: the "Assembly features" list in the assembly's
 *   left panel (suppress, delete, which parts each one cuts);
 * - `AsmCutPanel`: the Hole / Cut dialog (click a flat face, then where each
 *   hole or cut goes; sizes; which parts);
 * - `asmCutPick`: what a click in the 3D view does while it's open;
 * - `InstanceMenu`: an instance row's right-click menu (Edit in context);
 * - `ContextBar`: in a Part Studio with contexts, shows each one with Update
 *   context / Hide / Remove.
 * The rules are pure in src/assembly/assemblyFeatures.ts and inContext.ts;
 * the state and actions are in assemblyFeatureState.ts.
 */
import { useEffect, useRef, useState } from "react";

import { assemblyFeatureDependents, assemblyFeaturesOf, isAssemblyEdgeFeature } from "../assembly/assemblyFeatures";
import { applyPlacement, compose, rotate, type Vec3 } from "../assembly/math";
import { solveWithParts } from "../assembly/mates";
import { findMesh, meshIdOf } from "../assembly/configured";
import { leavesOf } from "../assembly/subassembly";
import { contextGone } from "../assembly/inContext";
import { evaluate } from "../model/expr";
import { activeAssembly, activeStudioId, useLengthUnit, useStore } from "../model/store";
import { lengthNumber, storeLength } from "../model/units";
import type { Assembly, Feature } from "../model/types";
import { planeFrame, planeOnFace } from "../sketch/planes";
import type { PickTarget } from "../viewport/SceneManager";
import { useAssemblyLeaves } from "./assemblySolve";
import {
  acceptAsmCut,
  cancelAsmCut,
  changeAsmCut,
  cutMeshFor,
  deleteAsmFeatures,
  editInContext,
  forgetContext,
  hideContext,
  reachNow,
  setAsmFeatureParts,
  toggleAsmEdge,
  toggleAsmFeatureSuppressed,
  updateContextNow,
  useAsmFeatures,
} from "./assemblyFeatureState";
import { Icons } from "./icons";

// ---------------------------------------------------------------------------
// The list in the left panel

export function AssemblyFeaturesSection({ assembly }: { assembly: Assembly }) {
  const list = assemblyFeaturesOf(assembly);
  const errors = useAsmFeatures((s) => (s.cuts?.assembly.id === assembly.id ? s.cuts.result.errors : null));
  const reached = useAsmFeatures((s) => (s.cuts?.assembly.id === assembly.id ? s.cuts.result.reached : null));
  const leaves = useAssemblyLeaves();
  const [choosing, setChoosing] = useState<string | null>(null);
  if (!list.length) return null;
  const nameOf = (key: string) => leaves.find((l) => l.key === key)?.name ?? "a part that's gone";
  return (
    <section className="panel-section">
      <h3>
        Assembly features <span className="count">({list.length})</span>
      </h3>
      <p className="dialog-hint">Made only in this assembly — the parts in their Part Studios don't change.</p>
      <ul className="feature-list">
        {list.map((f) => {
          const error = errors?.[f.id];
          const chosen = assembly.featureParts?.[f.id];
          const cuts = reached?.[f.id] ?? [];
          const edges = isAssemblyEdgeFeature(f);
          const on = [...new Set((f.picks ?? []).map((p) => p.partId))];
          const title =
            f.type === "sketch"
              ? "A sketch in the assembly (its holes and cuts use it)"
              : edges
                ? `${f.type === "fillet" ? `Fillet, radius ${f.params.radius}` : `Chamfer, ${f.params.distance}`} — ${on.length ? `${f.picks!.length} edge${f.picks!.length === 1 ? "" : "s"} of ${on.map(nameOf).join(", ")}` : "no edges left (their parts were removed)"}`
                : `${f.type === "hole" ? "Hole" : "Cut"} — ${chosen ? (chosen.length ? `only ${chosen.map(nameOf).join(", ")}` : "no parts chosen") : "every part it reaches"}${cuts.length ? `. Cutting: ${cuts.map(nameOf).join(", ")}` : ""}`;
          return (
            <li key={f.id} className={["feature-row", f.suppressed && "suppressed", error && "failed"].filter(Boolean).join(" ")} title={error ?? title}>
              <span className="feature-icon" aria-hidden="true">
                {f.type === "sketch" ? (
                  <Icons.Sketch size={15} />
                ) : f.type === "hole" ? (
                  <Icons.Hole size={15} />
                ) : f.type === "fillet" ? (
                  <Icons.Fillet size={15} />
                ) : f.type === "chamfer" ? (
                  <Icons.Chamfer size={15} />
                ) : (
                  <Icons.Extrude size={15} />
                )}
              </span>
              <span className="feature-name">{f.name}</span>
              {error && (
                <span className="feature-error-icon" aria-label="Problem" title={error}>
                  <Icons.Warning size={16} />
                </span>
              )}
              {f.type !== "sketch" && !edges && (
                <button className="text-button small" onClick={() => setChoosing(choosing === f.id ? null : f.id)} aria-expanded={choosing === f.id} title="Choose which parts it cuts">
                  Parts…
                </button>
              )}
              <button className="text-button small" onClick={() => toggleAsmFeatureSuppressed(f.id)} title={f.suppressed ? "Switch it back on" : "Switch it off for now (it cuts nothing)"}>
                {f.suppressed ? "On" : "Off"}
              </button>
              <button
                className="icon-button small"
                onClick={() => {
                  const going = assemblyFeatureDependents(assembly, [f.id]);
                  const more = going.length > 1 ? list.filter((x) => going.includes(x.id) && x.id !== f.id).map((x) => x.name) : [];
                  if (more.length && !window.confirm(`Delete ${f.name} and ${more.join(", ")}, which use${more.length === 1 ? "s" : ""} it?`)) return;
                  deleteAsmFeatures([f.id]);
                }}
                aria-label={`Delete ${f.name}`}
                title="Delete (a sketch takes its holes and cuts with it; a hole or cut takes fillets of the edges it made)"
              >
                <Icons.Trash size={15} />
              </button>
              {choosing === f.id && <PartsChooser assembly={assembly} feature={f} onDone={() => setChoosing(null)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Which parts a feature cuts: the ones ticked (parts inside sub-assemblies too), or — one click — the parts it reaches
 * from where everything is now (taken once, as Accept does, so a part put in the hole later isn't cut too).
 */
function PartsChooser({ assembly, feature, onDone }: { assembly: Assembly; feature: Feature; onDone: () => void }) {
  const leaves = useAssemblyLeaves();
  const chosen = assembly.featureParts?.[feature.id] ?? leaves.filter((l) => !l.path.length).map((l) => l.key);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="asm-feature-parts" onClick={(e) => e.stopPropagation()}>
      <button
        className="text-button small"
        disabled={busy}
        title="Tick just the parts it cuts from where they are now"
        onClick={() => {
          setBusy(true);
          setNote(null);
          void reachNow(feature.id).then((problem) => {
            setBusy(false);
            setNote(problem);
          });
        }}
      >
        {busy ? "Working…" : "The parts it reaches now"}
      </button>
      {note && <div className="dialog-note">{note}</div>}
      {leaves.map((l) => (
          <label className="check-row" key={l.key}>
            <input
              type="checkbox"
              checked={chosen.includes(l.key)}
              onChange={(e) => setAsmFeatureParts(feature.id, e.target.checked ? [...chosen, l.key] : chosen.filter((k) => k !== l.key))}
            />
            {l.name}
          </label>
        ))}
      <button className="text-button small" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The Hole / Cut dialog

function LengthBox({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const unit = useLengthUnit();
  const shown = lengthNumber(value, unit, 4);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(shown);
    setError(null);
  }, [shown]);
  const commit = () => {
    if (text.trim() === shown) return;
    const r = evaluate(storeLength(text, unit));
    if (!r.ok) return setError(r.error);
    setError(null);
    onCommit(r.value);
  };
  return (
    <div className={`param-field compact${error ? " invalid" : ""}`}>
      <label>
        {label}
        <div className="param-input">
          <input
            value={text}
            spellCheck={false}
            autoComplete="off"
            inputMode="decimal"
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              }
            }}
            aria-invalid={!!error}
          />
          <span className="unit">{unit}</span>
        </div>
      </label>
      {error && <div className="param-message error">{error}</div>}
    </div>
  );
}

export function AsmCutPanel() {
  const draft = useAsmFeatures((s) => s.draft);
  const asm = useStore(activeAssembly);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!draft || !asm) return null;
  const hole = draft.kind === "hole";
  const edgeKind = draft.kind === "fillet" || draft.kind === "chamfer";
  const accept = () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    void acceptAsmCut().then(
      (p) => {
        setBusy(false);
        setProblem(p);
      },
      (e: unknown) => {
        setBusy(false);
        setProblem(e instanceof Error ? e.message : String(e));
      },
    );
  };
  return (
    <div className="feature-dialog instance-panel" role="region" aria-label={`${KIND_NAMES[draft.kind]} in the assembly`}>
      <header className="feature-dialog-header">
        <span className="feature-dialog-title">{KIND_NAMES[draft.kind]} (in this assembly)</span>
        <span className="feature-dialog-actions">
          <button type="button" className="dialog-ok" onClick={accept} disabled={busy} title={busy ? "Working…" : "Accept"} aria-label="Accept">
            <Icons.Tick size={18} />
          </button>
          <button type="button" className="dialog-cancel" onClick={cancelAsmCut} title="Cancel" aria-label="Cancel">
            <Icons.Cross size={18} />
          </button>
        </span>
      </header>
      {edgeKind ? (
        <div className="feature-dialog-body">
          <p className="dialog-hint">
            {draft.edges.length
              ? `${draft.edges.length} edge${draft.edges.length === 1 ? "" : "s"} picked. Click more edges to add them, or a picked one again to take it out.`
              : `Click the edges of parts to ${draft.kind === "fillet" ? "round" : "bevel"} — holes drilled in this assembly too. Only this assembly's copies change; the parts in their Part Studios don't.`}
          </p>
          <LengthBox label={draft.kind === "fillet" ? "Radius" : "Distance"} value={draft.size} onCommit={(v) => changeAsmCut({ size: v })} />
          {draft.edges.length > 0 && (
            <button className="text-button small" onClick={() => changeAsmCut({ edges: [] })}>
              Clear the edges
            </button>
          )}
          {problem && <div className="param-message error">{problem}</div>}
        </div>
      ) : (
      <div className="feature-dialog-body">
        <p className="dialog-hint">
          {draft.plane
            ? `On ${draft.label}. Click more places on it to add ${hole ? "holes" : "cuts"}, or type exact positions below (mm across and up the face).`
            : `Click a flat face of a part, where the ${hole ? "hole" : "cut"} goes. It goes through the parts it reaches here, in this assembly only — the parts in their Part Studios don't change.`}
        </p>
        {draft.points.map(([x, y], i) => (
          <div className="param-row" key={i}>
            <LengthBox label={`${i + 1}: across`} value={x} onCommit={(v) => changeAsmCut({ points: draft.points.map((p, k) => (k === i ? [v, p[1]] : p)) })} />
            <LengthBox label="up" value={y} onCommit={(v) => changeAsmCut({ points: draft.points.map((p, k) => (k === i ? [p[0], v] : p)) })} />
            <button className="icon-button small" onClick={() => changeAsmCut({ points: draft.points.filter((_, k) => k !== i) })} aria-label={`Remove place ${i + 1}`} title="Remove this one">
              <Icons.Trash size={14} />
            </button>
          </div>
        ))}
        {!hole && (
          <div className="segmented two" role="radiogroup" aria-label="Shape">
            {(["rectangle", "circle"] as const).map((sh) => (
              <button type="button" key={sh} role="radio" aria-checked={draft.shape === sh} className={draft.shape === sh ? "selected" : ""} onClick={() => changeAsmCut({ shape: sh })}>
                {sh === "rectangle" ? "Rectangle" : "Circle"}
              </button>
            ))}
          </div>
        )}
        {hole || draft.shape === "circle" ? (
          <LengthBox label="Diameter" value={draft.diameter} onCommit={(v) => changeAsmCut({ diameter: v })} />
        ) : (
          <div className="param-row">
            <LengthBox label="Width" value={draft.width} onCommit={(v) => changeAsmCut({ width: v })} />
            <LengthBox label="Height" value={draft.height} onCommit={(v) => changeAsmCut({ height: v })} />
          </div>
        )}
        <label className="check-row">
          <input type="checkbox" checked={draft.throughAll} onChange={(e) => changeAsmCut({ throughAll: e.target.checked })} />
          Through all
        </label>
        {!draft.throughAll && <LengthBox label="Depth" value={draft.depth} onCommit={(v) => changeAsmCut({ depth: v })} />}
        {!draft.throughAll && (
          <label className="check-row">
            <input type="checkbox" checked={draft.flip} onChange={(e) => changeAsmCut({ flip: e.target.checked })} />
            Flip direction (out of the face)
          </label>
        )}
        <p className="dialog-hint">It cuts the parts it reaches now. Afterwards, “Parts…” in the Assembly features list changes which.</p>
        {problem && <div className="param-message error">{problem}</div>}
      </div>
      )}
    </div>
  );
}

const KIND_NAMES = { hole: "Hole", cut: "Cut", fillet: "Fillet", chamfer: "Chamfer" } as const;

const flipX = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

/**
 * A click in the 3D view while the Hole / Cut dialog is open: the first flat
 * face clicked is where it's drawn (kept as numbers, in the assembly's
 * coordinates); each click on that face adds a place. True when it was used.
 */
export function asmCutPick(target: PickTarget | null): boolean {
  const draft = useAsmFeatures.getState().draft;
  if (!draft) return false;
  const s = useStore.getState();
  const asm = activeAssembly(s);
  if (asm && (draft.kind === "fillet" || draft.kind === "chamfer")) {
    // An edge of a copy, as shown (a hole drilled here has its own): kept in the part's own coordinates.
    if (target?.kind !== "part" || target.item.kind !== "edge") return true;
    const key = target.item.partId;
    const leaf = leavesOf(asm, s.parts, s.history.present.assemblies ?? []).find((l) => l.key === key);
    const shown = cutMeshFor(key) ?? (leaf && findMesh(s.parts, meshIdOf(leaf.instance)));
    const ref = shown?.edgeRefs[target.item.index];
    if (ref) toggleAsmEdge(key, ref);
    return true;
  }
  if (!asm || target?.kind !== "part" || target.item.kind !== "face" || !target.point) return true;
  const key = target.item.partId;
  const assemblies = s.history.present.assemblies ?? [];
  const leaf = leavesOf(asm, s.parts, assemblies).find((l) => l.key === key);
  const part = leaf && findMesh(s.parts, meshIdOf(leaf.instance));
  const shown = cutMeshFor(key) ?? part;
  const ref = shown?.faceRefs[target.item.index];
  if (!leaf || !ref) return true;
  if (ref.surface !== "PLANE") {
    s.showToast("That face is curved. Click a flat face.", "info");
    return true;
  }
  const solved = solveWithParts(asm, s.parts, { assemblies });
  const top = solved.placements[leaf.top] ?? asm.instances.find((i) => i.id === leaf.top)!.placement;
  const placement = leaf.path.length ? compose(top, leaf.relative) : top;
  const mirrored = !!leaf.instance.mirrored;
  const normal = rotate(placement.rotation, mirrored ? flipX(ref.normal) : ref.normal);
  const centre = applyPlacement(placement, mirrored ? flipX(ref.center) : ref.center);
  let plane = draft.plane;
  if (!plane) plane = planeOnFace(normal, centre, `a face of ${leaf.name}`);
  const f = planeFrame(plane);
  const p = target.point as Vec3;
  const off = (p[0] - f.origin[0]) * f.n[0] + (p[1] - f.origin[1]) * f.n[1] + (p[2] - f.origin[2]) * f.n[2];
  const facing = normal[0] * f.n[0] + normal[1] * f.n[1] + normal[2] * f.n[2];
  if (draft.plane && (Math.abs(off) > 1e-3 || facing < 0.9999)) {
    s.showToast(`Click on ${draft.label} again (it's drawn on that face), or Cancel to start on another face.`, "info");
    return true;
  }
  const x = (p[0] - f.origin[0]) * f.u[0] + (p[1] - f.origin[1]) * f.u[1] + (p[2] - f.origin[2]) * f.u[2];
  const y = (p[0] - f.origin[0]) * f.v[0] + (p[1] - f.origin[1]) * f.v[1] + (p[2] - f.origin[2]) * f.v[2];
  const r = (v: number) => Math.round(v * 1000) / 1000 || 0;
  changeAsmCut({ plane, label: draft.plane ? draft.label : `a face of ${leaf.name}`, points: [...draft.points, [r(x), r(y)]] });
  return true;
}

// ---------------------------------------------------------------------------
// Edit in context

/** An instance row's right-click menu. */
export function InstanceMenu({ at, partKey, onClose }: { at: { x: number; y: number }; partKey: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const seeThrough = useStore((s) => s.transparentInstances.includes(partKey));
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      close.current();
    };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", away);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", away);
    };
  }, []);
  return (
    <div className="context-menu" ref={ref} style={{ left: at.x, top: at.y, position: "fixed" }} role="menu">
      <button
        role="menuitem"
        className="menu-item"
        title="Open this part's Part Studio with the assembly's other parts shown round it, to sketch on and use their edges"
        onClick={() => {
          onClose();
          editInContext(partKey);
        }}
      >
        Edit in context
      </button>
      <button
        role="menuitem"
        className="menu-item"
        title={seeThrough ? "Draw this part solid again" : "Draw this part see-through, to look at what's behind or inside it"}
        onClick={() => {
          onClose();
          useStore.getState().toggleInstanceSeeThrough(partKey);
        }}
      >
        {seeThrough ? "Make solid" : "Make see-through"}
      </button>
    </div>
  );
}

/** In a Part Studio with contexts: one line each, with Update context, Show/Hide and Remove. */
export function ContextBar() {
  const studio = useStore(activeStudioId);
  const inAssembly = useStore((s) => !!activeAssembly(s));
  const contexts = useStore((s) => s.history.present.contexts);
  const assemblies = useStore((s) => s.history.present.assemblies);
  const here = contexts?.filter((c) => c.studioId === studio) ?? [];
  if (inAssembly || !here.length) return null;
  return (
    <div className="context-bar" role="region" aria-label="Edit in context">
      {here.map((c) => {
        const gone = contextGone({ assemblies }, c);
        return (
        <div className="context-bar-row" key={c.id}>
          <span title="The assembly's other parts are shown faint for reference: sketch on their faces, snap to them and Use their edges. Their places are as they were when this context was taken.">
            In context: <strong>{c.name}</strong>
            {gone && <span className="muted"> — {gone}</span>}
          </span>
          {!gone && (
            <button className="text-button small" onClick={() => updateContextNow(c.id)} title="Take the parts' places from the assembly again (sketches using their edges follow)">
              Update context
            </button>
          )}
          {!gone && (
            <button className="text-button small" onClick={() => hideContext(c.id, !c.hidden)} title={c.hidden ? "Show its parts again" : "Hide its parts (sketches using them keep working)"}>
              {c.hidden ? "Show" : "Hide"}
            </button>
          )}
          <button
            className="text-button small"
            onClick={() => {
              if (window.confirm(`Remove the context ${c.name}? Sketches using its parts' edges will say those references are lost.`)) forgetContext(c.id);
            }}
            title="Remove this context"
          >
            Remove
          </button>
        </div>
        );
      })}
    </div>
  );
}
