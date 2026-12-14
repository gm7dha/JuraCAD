/**
 * Draft's further choices (Onshape's): Neutral plane / Parting line, "Tangent propagation" and "Draft every side
 * face". A draft made before these (no draftDef) is shown as it builds — tapering the faces that run smoothly on
 * from the picked ones, as OpenCascade always did — and gets a draftDef as soon as one of them is changed.
 */
import { DRAFT_TYPES, draftTypeOf, withDraftDef, type DraftDef } from "../model/draftDef";
import { useStore } from "../model/store";

export function DraftChoices() {
  const draft = useStore((s) => s.editing?.draft);
  const parts = useStore((s) => s.parts);
  const setDraftField = useStore((s) => s.setDraftField);
  if (draft?.type !== "draft") return null;
  const def: DraftDef = draft.draftDef ?? { tangent: true };
  const set = (change: Partial<DraftDef>) => setDraftField({ draftDef: withDraftDef(def, change) });
  const type = draftTypeOf(draft);
  const picked = (draft.picks ?? []).find((p) => p.ref.kind === "face")?.partId;
  const solids = parts.filter((p) => !p.surface);
  return (
    <>
      <div className="segmented two" role="radiogroup" aria-label="Draft type">
        {DRAFT_TYPES.map((t) => (
          <button type="button" key={t.id} role="radio" aria-checked={type === t.id} className={type === t.id ? "selected" : ""} title={t.help} onClick={() => set({ type: t.id })}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="dialog-hint field-hint">{DRAFT_TYPES.find((t) => t.id === type)?.help}</p>
      <label className="check-row" title="Faces that run smoothly on from the picked ones (rounded corners and the sides beyond them) are tapered too.">
        <input type="checkbox" checked={!!def.tangent} onChange={(e) => set({ tangent: e.target.checked })} />
        Tangent propagation
      </label>
      <label className="check-row" title="Picks every face of the part that runs along the pull — a whole cast or master tapered in one go.">
        <input
          type="checkbox"
          checked={!!def.allSides}
          onChange={(e) => set(e.target.checked ? { allSides: true, part: picked ? undefined : solids[solids.length - 1]?.id } : { allSides: false })}
        />
        Draft every side face
      </label>
      {def.allSides && <p className="dialog-hint field-hint">Every face running along the pull (square to the plane below) is tapered; faces you click are added to them.</p>}
    </>
  );
}
