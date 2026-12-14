/**
 * Everyday Onshape helpers next to Fit in the toolbar and over the 3D view: the selection filter, named views,
 * Select other's list, and the question asked before pasting features that use missing variables.
 */
import { Fragment, useMemo, useRef, useState } from "react";

import { stateNameProblem, type DisplayState } from "../model/displayStates";
import { viewNameProblem, type NamedView } from "../model/namedViews";
import { activeAssembly, activeDrawing, activeStudioId, studioParts, useStore, viewOwner } from "../model/store";
import { firstStudioId } from "../model/studios";
import { toggleAllPlanes } from "../model/visibility";
import { faceMenuItems, spaceMenuItems, type ViewMenuId, type ViewMenuItem } from "../viewport/viewMenu";
import { FILTER_OPTIONS, filtering, filterSummary, NO_FILTER, toggleFilter } from "../viewport/selectionFilter";
import { setSelectOther, useSelectOther } from "../viewport/selectOtherState";
import type { OtherChoice } from "../viewport/selectOther";
import { featureForFace } from "../viewport/featureFaces";
import { pickChoice, planeForFace, previewChoice, viewportApi } from "../viewport/Viewport";
import { additive } from "../viewport/touchKeys";
import { finishPaste } from "./featureClipboardApp";
import { facesToColour, openFaceColour } from "./FaceColourMenu";
import { Icons } from "./icons";
import { Modal } from "./Modal";
import { PlacedPopup } from "./PlacedPopup";

const boxOf = (el: HTMLElement | null) => {
  const r = el?.getBoundingClientRect();
  return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
};

const NO_VIEWS: NamedView[] = [];
const NO_STATES: DisplayState[] = [];

/** The display states of the Part Studio or assembly on show (a new array only when they change). */
function useOwnStates(): DisplayState[] {
  const all = useStore((s) => s.history.present.displayStates);
  const owner = useStore(viewOwner);
  return useMemo(() => (all?.length ? all.filter((v) => v.owner === owner) : NO_STATES), [all, owner]);
}

/** The named views of the Part Studio or assembly on show (a new array only when they change). */
function useOwnViews(): NamedView[] {
  const all = useStore((s) => s.history.present.namedViews);
  const owner = useStore(viewOwner);
  return useMemo(() => (all?.length ? all.filter((v) => v.owner === owner) : NO_VIEWS), [all, owner]);
}

function FilterIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.2" />
    </svg>
  );
}

/** The selection filter: which kinds of thing a click in the 3D view picks (Part Studios). */
/** `compact`: just the icon while nothing is filtered (the toolbar is short of room); what is picked shows when filtering. */
export function SelectFilterButton({ compact = false }: { compact?: boolean }) {
  const filter = useStore((s) => s.selectFilter);
  const set = useStore((s) => s.setSelectFilter);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const on = filtering(filter);
  return (
    <>
      <button
        ref={button}
        className={`tool-button${compact && !on ? " icon-only" : ""}${on ? " active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-label="Selection filter"
        aria-expanded={open}
        title={`Selection filter — choose what a click in the 3D view picks (now: ${filterSummary(filter).toLowerCase()})`}
      >
        <FilterIcon />
        {(on || !compact) && <span>{on ? filterSummary(filter) : "Pick"}</span>}
      </button>
      {open && (
        <PlacedPopup className="colour-popover view-tools-popup" role="dialog" label="Selection filter" anchor={() => boxOf(button.current)} owner={button} onClose={() => setOpen(false)} focusFirst>
          <p className="view-tools-note">Clicks in the 3D view pick only what's ticked. Nothing ticked: everything, as usual.</p>
          {FILTER_OPTIONS.map((o) => (
            <label key={o.kind} className="view-tools-check" title={o.hint}>
              <input type="checkbox" checked={filter.includes(o.kind)} onChange={() => set(toggleFilter(filter, o.kind))} />
              <span>
                {o.label} <small>{o.hint}</small>
              </span>
            </label>
          ))}
          <button className="text-button" onClick={() => set(NO_FILTER)} disabled={!on}>
            Pick everything again
          </button>
        </PlacedPopup>
      )}
    </>
  );
}

/** Named views: save the camera under a name, and go back to it (Part Studios and assemblies). */
export function NamedViewsButton({ compact = false }: { compact?: boolean }) {
  const views = useOwnViews();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} className={`tool-button${compact ? " icon-only" : ""}`} onClick={() => setOpen((o) => !o)} aria-label="Named views" aria-expanded={open} title="Views — save the way you're looking at the model, or what's hidden, see-through and coloured, under a name, and come back to it">
        <CameraIcon />
        {!compact && <span>Views</span>}
      </button>
      {open && (
        <PlacedPopup className="colour-popover view-tools-popup" role="dialog" label="Named views" anchor={() => boxOf(button.current)} owner={button} onClose={() => setOpen(false)} focusFirst>
          <NamedViewsList views={views} onGo={() => undefined} />
          <DisplayStatesList />
        </PlacedPopup>
      )}
    </>
  );
}

function NamedViewsList({ views, onGo }: { views: NamedView[]; onGo: (v: NamedView) => void }) {
  const doc = useStore((s) => s.history.present);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const save = () => {
    const api = viewportApi.current;
    if (!api) return;
    useStore.getState().saveNamedView(api.cameraState(), name);
    setName("");
  };
  const rename = () => {
    if (!renaming) return;
    if (!viewNameProblem(doc, renaming.id, renaming.text)) useStore.getState().renameNamedView(renaming.id, renaming.text);
    setRenaming(null);
  };
  const problem = renaming ? viewNameProblem(doc, renaming.id, renaming.text) : null;
  return (
    <div className="named-views">
      {views.length === 0 && <p className="view-tools-note">No views saved yet. Turn and zoom the model the way you like, then save it here.</p>}
      <ul className="named-view-list">
        {views.map((v) => (
          <li key={v.id}>
            {renaming?.id === v.id ? (
              <input
                autoFocus
                value={renaming.text}
                aria-label="New name"
                aria-invalid={!!problem}
                title={problem ?? "Enter to keep the new name, Esc to leave it"}
                onChange={(e) => setRenaming({ id: v.id, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") rename();
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
                onBlur={rename}
              />
            ) : (
              <button
                className="menu-item"
                onClick={() => {
                  viewportApi.current?.goToCamera(v);
                  onGo(v);
                }}
                title="Look at the model this way"
              >
                {v.name}
              </button>
            )}
            <button className="icon-button" onClick={() => setRenaming({ id: v.id, text: v.name })} title={`Rename ${v.name}`} aria-label={`Rename ${v.name}`}>
              ✎
            </button>
            <button className="icon-button" onClick={() => useStore.getState().deleteNamedView(v.id)} title={`Delete ${v.name}`} aria-label={`Delete ${v.name}`}>
              <Icons.Trash size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="named-view-save">
        <input value={name} placeholder="Name (e.g. Front left)" aria-label="Name for this view" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button className="primary-button" onClick={save} title="Save the way you're looking at the model now (a name already used is replaced)">
          Save this view
        </button>
      </div>
    </div>
  );
}

/**
 * Display states (Onshape's): what's hidden, see-through and what colour each part is (and, in an assembly, whether
 * it's exploded), saved under a name, to flip back to. Showing one never changes the shape of anything.
 */
function DisplayStatesList() {
  const states = useOwnStates();
  const doc = useStore((s) => s.history.present);
  const inAssembly = useStore((s) => !!activeAssembly(s));
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const save = () => {
    useStore.getState().saveDisplayState(name);
    setName("");
  };
  const rename = () => {
    if (!renaming) return;
    if (!stateNameProblem(doc, renaming.id, renaming.text)) useStore.getState().renameDisplayState(renaming.id, renaming.text);
    setRenaming(null);
  };
  const problem = renaming ? stateNameProblem(doc, renaming.id, renaming.text) : null;
  const what = inAssembly ? "which parts are hidden or see-through, their colours and whether it's exploded" : "which parts are hidden or see-through, and their colours";
  return (
    <div className="named-views display-states">
      <h4 className="view-tools-heading">Display states</h4>
      {states.length === 0 && <p className="view-tools-note">None saved yet. Hide parts, make them see-through or colour them, then save it here to come back to — {what}.</p>}
      <ul className="named-view-list">
        {states.map((v) => (
          <li key={v.id}>
            {renaming?.id === v.id ? (
              <input
                autoFocus
                value={renaming.text}
                aria-label="New name"
                aria-invalid={!!problem}
                title={problem ?? "Enter to keep the new name, Esc to leave it"}
                onChange={(e) => setRenaming({ id: v.id, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") rename();
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
                onBlur={rename}
              />
            ) : (
              <button className="menu-item" onClick={() => useStore.getState().applyDisplayState(v.id)} title={`Show the parts as saved in ${v.name} — ${what}`}>
                {v.name}
              </button>
            )}
            <button className="icon-button" onClick={() => useStore.getState().updateDisplayState(v.id)} title={`Update ${v.name} to what's on show now`} aria-label={`Update ${v.name}`}>
              ⟳
            </button>
            <button className="icon-button" onClick={() => setRenaming({ id: v.id, text: v.name })} title={`Rename ${v.name}`} aria-label={`Rename ${v.name}`}>
              ✎
            </button>
            <button className="icon-button" onClick={() => useStore.getState().deleteDisplayState(v.id)} title={`Delete ${v.name}`} aria-label={`Delete ${v.name}`}>
              <Icons.Trash size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="named-view-save">
        <input value={name} placeholder="Name (e.g. Lid off)" aria-label="Name for this display state" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button className="primary-button" onClick={save} title={`Save ${what} as they are now (a name already used is replaced)`}>
          Save what's shown
        </button>
      </div>
    </div>
  );
}

/** A choice of the named views for the Picture window: picking one turns the view to it. */
export function NamedViewChoice() {
  const views = useOwnViews();
  const [chosen, setChosen] = useState("");
  if (!views.length) return null;
  return (
    <>
      <span className="form-label">View</span>
      <select
        value={chosen}
        aria-label="View"
        onChange={(e) => {
          setChosen(e.target.value);
          const v = views.find((x) => x.id === e.target.value);
          if (v) viewportApi.current?.goToCamera(v, false);
        }}
      >
        <option value="">As it is now</option>
        {views.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </>
  );
}

/** Select other: everything under the pointer; hovering a row lights it up, clicking picks it. */
export function SelectOtherMenu() {
  const open = useSelectOther();
  if (!open) return null;
  const close = () => {
    previewChoice(null);
    setSelectOther(null);
  };
  // Onshape's right-click on a face: "Edit" the feature that made it.
  const face = open.choices.find((c): c is Extract<OtherChoice, { kind: "face" }> => c.kind === "face");
  const maker = face ? featureForFace(face.partId, face.index) : null;
  // What to do with the face (or, on empty space, with the view): viewport/viewMenu.ts.
  const actions = viewActions(face);
  return (
    <PlacedPopup
      className="context-menu select-other"
      role="menu"
      label={open.choices.length ? "Select other" : "View"}
      anchor={() => ({ left: open.at.x, right: open.at.x, top: open.at.y, bottom: open.at.y })}
      onClose={close}
      focusFirst
    >
      {maker && (
        <>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              close();
              useStore.getState().startEdit(maker.id);
            }}
            title="Open the feature that made the face under the pointer (double-clicking the face does this too)"
          >
            Edit {maker.name}…
          </button>
          <div className="menu-divider" role="separator" />
        </>
      )}
      {face && faceColourable(face.partId) && (
        <>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              close();
              openFaceColour({ at: open.at, faces: facesToColour(face.partId, face.index) });
            }}
            title="Give the face under the pointer (or the faces picked, if it's one of them) a colour of its own — carried into 3MF files for multi-colour prints"
          >
            {faceColourLabel(face.partId, face.index)}
          </button>
          {!!useStore.getState().history.present.faceAppearance?.[face.partId]?.length && (
            <button
              className="menu-item"
              role="menuitem"
              onClick={() => {
                close();
                useStore.getState().clearFaceColours(face.partId);
              }}
            >
              Clear face colours on this part
            </button>
          )}
          <div className="menu-divider" role="separator" />
        </>
      )}
      {actions.map((a) => (
        <Fragment key={a.id}>
          {a.divider && <div className="menu-divider" role="separator" />}
          <button
            className="menu-item"
            role="menuitem"
            title={a.title}
            onClick={() => {
              close();
              runViewAction(a.id, face);
            }}
          >
            {a.label}
          </button>
        </Fragment>
      ))}
      {open.choices.length > 0 && actions.length > 0 && <div className="menu-divider" role="separator" />}
      {open.choices.length > 0 && <div className="select-other-title">Select other</div>}
      {open.choices.map((c, i) => (
        <button
          key={i}
          className="menu-item"
          role="menuitem"
          onPointerEnter={() => previewChoice(c)}
          onFocus={() => previewChoice(c)}
          onPointerLeave={() => previewChoice(null)}
          onClick={(e) => {
            setSelectOther(null);
            pickChoice(c, additive(e.nativeEvent));
          }}
        >
          {open.labels[i]}
        </button>
      ))}
    </PlacedPopup>
  );
}

type FaceChoice = Extract<OtherChoice, { kind: "face" }>;

/** The rows of the menu's top part: for the face under the pointer, else for the view (empty space). */
function viewActions(face: FaceChoice | undefined): ViewMenuItem[] {
  const s = useStore.getState();
  if (activeAssembly(s) || activeDrawing(s) || s.sketch) return [];
  const someHidden = studioParts(s).some((p) => s.hiddenParts.includes(p.id));
  if (face) {
    const part = s.parts.find((p) => p.id === face.partId);
    if (!part || !studioParts(s).some((p) => p.id === face.partId)) return [];
    return faceMenuItems({ flat: part.faceRefs?.[face.index]?.surface === "PLANE", part: part.name, someHidden, busy: !!s.editing || !!s.versionView });
  }
  const studio = activeStudioId(s) ?? firstStudioId(s.history.present);
  return spaceMenuItems({ someHidden, planesShown: !toggleAllPlanes(s.history.present, studio).visible });
}

/** Do what a row of the view menu says, with the app's own actions (as their keys and buttons do). */
function runViewAction(id: ViewMenuId, face: FaceChoice | undefined) {
  const s = useStore.getState();
  const api = viewportApi.current;
  const item = face ? { partId: face.partId, kind: "face" as const, index: face.index } : null;
  const all = studioParts(s).map((p) => p.id);
  switch (id) {
    case "sketchOnFace": {
      const plane = item && planeForFace(item);
      if (plane) s.startSketch(plane);
      return;
    }
    case "extrudeFace":
      if (!item) return;
      s.setSelection([item]);
      s.startCreate("extrude");
      return;
    case "viewNormal":
      if (!item) return;
      s.setSelection([item]);
      api?.viewNormalToSelection();
      return;
    case "hidePart":
      if (face) s.setPartsHidden([face.partId], true);
      return;
    case "isolatePart":
      if (!face) return;
      s.setPartsHidden(all, false);
      s.setPartsHidden(all.filter((x) => x !== face.partId), true);
      return;
    case "showAllParts":
      s.setPartsHidden(all, false);
      return;
    case "fit":
      api?.fit();
      return;
    case "showPlanes":
    case "hidePlanes":
      s.setAllPlanesVisible(id === "showPlanes");
      return;
    default:
      api?.setView(id.slice(5) as "front" | "top" | "right" | "iso");
  }
}

/** Faces can be coloured in a Part Studio (not in an assembly, a drawing, a sketch, an open feature or an old version). */
function faceColourable(partId: string): boolean {
  const s = useStore.getState();
  return !s.editing && !s.sketch && !s.versionView && !activeAssembly(s) && !activeDrawing(s) && studioParts(s).some((p) => p.id === partId);
}

function faceColourLabel(partId: string, index: number): string {
  const faces = facesToColour(partId, index);
  const n = Object.values(faces).reduce((k, l) => k + l.length, 0);
  return n > 1 ? `Colour the ${n} picked faces…` : "Colour this face…";
}

/** Before pasting features that use variables this design doesn't have: add them? */
export function PasteDialog() {
  const ask = useStore((s) => s.pasteAsk);
  if (!ask) return null;
  const close = () => useStore.getState().askPaste(null);
  const n = ask.missing.length;
  return (
    <Modal
      title="Paste features"
      onClose={close}
      footer={
        <>
          <button className="text-button" onClick={close}>
            Cancel
          </button>
          <button className="text-button" onClick={() => finishPaste(ask.clip, false)}>
            Paste without {n === 1 ? "it" : "them"}
          </button>
          <button className="primary-button" autoFocus onClick={() => finishPaste(ask.clip, true)}>
            Add {n === 1 ? "it" : "them"} and paste
          </button>
        </>
      }
    >
      <p>
        {n === 1 ? "These features use a variable" : "These features use variables"} this design doesn't have: <strong>{ask.missing.join(", ")}</strong>. Add{" "}
        {n === 1 ? "it" : "them"} with the {n === 1 ? "value it had" : "values they had"} where you copied from?
      </p>
    </Modal>
  );
}
