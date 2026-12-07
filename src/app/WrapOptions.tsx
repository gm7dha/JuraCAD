/**
 * Wrap's dialog (Onshape's Wrap, the exact one — features with `wrap` set): what it makes, what's wrapped (a
 * sketch's areas or flat faces) and whether the shapes are turned over. The round face it goes onto is the
 * usual picked-faces box below (PicksField). Older wraps (no `wrap`) keep their own two buttons.
 */
import { describeRef } from "../geometry/topoRef";
import { wrapMakes } from "../model/wrap";
import type { WrapDef } from "../model/types";
import { activeFeatures, useStore } from "../model/store";
import { followedSketch, sketchesOffered } from "../sketch/areaClicks";
import { AreaPicker } from "./AreaPicker";
import { Icons } from "./icons";

const MAKES = [
  ["emboss", "Raised", "Shapes standing out from the face, by the height below"],
  ["deboss", "Engraved", "Shapes cut into the face, by the depth below"],
  ["imprint", "Marked", "The face split along the outlines (nothing added or cut) — to colour, move or pick the shapes later"],
  ["surface", "Surface", "A new surface lying on the face, the shapes' own size"],
] as const;

export function WrapOptions() {
  const draft = useStore((s) => s.editing?.draft);
  const mode = useStore((s) => s.editing?.mode);
  const setDraftField = useStore((s) => s.setDraftField);
  const features = useStore(activeFeatures);
  const sketchLinks = useStore((s) => s.sketchLinks);
  const rollbackTo = useStore((s) => s.rollbackTo);
  if (draft?.type !== "wrap" || !draft.wrap) return null;
  const def: WrapDef = draft.wrap;
  const makes = wrapMakes(draft);
  const byFaces = def.faces !== undefined;
  const sketches = sketchesOffered(features, draft.id, mode === "edit", rollbackTo);
  const chosen = sketches.find((f) => f.id === draft.sketchRef);
  const data = followedSketch(chosen, sketchLinks)?.data ?? chosen?.sketch?.data;
  const setMakes = (m: (typeof MAKES)[number][0]) => {
    const { mode: _old, ...rest } = def;
    setDraftField({
      operation: m === "deboss" ? "remove" : "add",
      wrap: m === "imprint" || m === "surface" ? { ...rest, mode: m } : rest,
    });
  };
  const setSource = (faces: boolean) => {
    const { faces: _old, ...rest } = def;
    if (faces) setDraftField({ wrap: { ...rest, faces: [] }, sketchRef: undefined, areas: undefined });
    else setDraftField({ wrap: rest, sketchRef: sketches[sketches.length - 1]?.id, areas: undefined });
  };
  return (
    <>
      <div className="segmented four" role="radiogroup" aria-label="What the wrap makes">
        {MAKES.map(([m, label, hint]) => (
          <button type="button" key={m} role="radio" aria-checked={makes === m} className={makes === m ? "selected" : ""} title={hint} onClick={() => setMakes(m)}>
            {label}
          </button>
        ))}
      </div>
      <fieldset className="param-group">
        <legend>Shapes to wrap</legend>
        <div className="segmented two" role="radiogroup" aria-label="Wrap a sketch or faces">
          {(
            [
              [false, "Sketch", "Closed shapes (and words) drawn in a sketch"],
              [true, "Flat faces", "Flat faces of a part, outline and holes"],
            ] as const
          ).map(([f, label, hint]) => (
            <button type="button" key={label} role="radio" aria-checked={byFaces === f} className={byFaces === f ? "selected" : ""} title={hint} onClick={() => byFaces !== f && setSource(f)}>
              {label}
            </button>
          ))}
        </div>
        {byFaces ? (
          (def.faces ?? []).length === 0 ? (
            <p className="dialog-hint field-hint">Click flat faces of a part in the 3D view (click one again to let it go).</p>
          ) : (
            <ul className="pick-list" aria-label="Faces to wrap">
              {(def.faces ?? []).map((p, i) => (
                <li key={i}>
                  <span>{describeRef(p.ref, true)}</span>
                  <button type="button" className="icon-button small" title="Don't wrap this face" aria-label="Remove" onClick={() => setDraftField({ wrap: { ...def, faces: (def.faces ?? []).filter((_, j) => j !== i) } })}>
                    <Icons.Cross size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <select className="full-select" aria-label="Sketch with the shapes to wrap" value={draft.sketchRef ?? ""} onChange={(e) => setDraftField({ sketchRef: e.target.value || undefined, areas: undefined })}>
              {!draft.sketchRef && <option value="">Choose a sketch…</option>}
              {sketches.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            {data && <AreaPicker data={data} areas={draft.areas} verb="wrap" onChange={(areas) => setDraftField({ areas })} />}
          </>
        )}
        <p className="dialog-hint field-hint">
          The {byFaces ? "faces are" : "sketch is"} rolled onto the round face as if laid against it: shapes drawn over the rod (on a plane along it) land where they're drawn; otherwise {byFaces ? "the first face's middle" : "the sketch's origin"} goes where the face is nearest. Across runs round the face and up along it, lengths kept. On a cone the shapes are unrolled onto it as a paper cone unrolls flat, up running up its slope. Move and turn them with the boxes below.
        </p>
        <label className="check-row">
          <input type="checkbox" checked={!!def.flip} onChange={(e) => setDraftField({ wrap: { ...def, flip: e.target.checked || undefined } })} />
          Turn the shapes over (mirrored)
        </label>
      </fieldset>
    </>
  );
}
