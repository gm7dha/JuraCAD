/**
 * The "Presets" box at the top of the map puzzle windows: save the window's choices under a name, load them again next
 * time (or have the window start with one), delete them, and save or open them as a .json file to move them to another
 * computer. Kept in this browser by the pure src/terrain/puzzlePresets.ts.
 */
import { useEffect, useRef, useState } from "react";
import {
  addPresets,
  findPreset,
  nameProblem,
  presetsFile,
  readPresets,
  readPresetsFile,
  startingWith,
  tidyName,
  withoutPreset,
  withPreset,
  writePresets,
  type PresetList,
  type PresetValues,
  type PresetWindow,
} from "../terrain/puzzlePresets";
import { downloadFile, safeFileName } from "./download";

const FILE_NAMES: Record<PresetWindow, string> = { island: "Island puzzle presets", mountain: "Mountain puzzle presets", photo: "Photo relief presets" };

export function PuzzlePresets<W extends PresetWindow>({ window: w, current, apply }: { window: W; current: () => PresetValues<W>; apply: (values: PresetValues<W>) => string | void }) {
  const [list, setList] = useState<PresetList<PresetValues<W>>>(() => readPresets(w));
  const [chosen, setChosen] = useState<string>(() => list.startWith ?? list.presets[0]?.name ?? "");
  // Saving: the name being typed, and whether it would replace a preset of that name (asked first).
  const [naming, setNaming] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // The window opens with the preset chosen for it, if there is one.
  useEffect(() => {
    const start = list.startWith ? findPreset(list, list.startWith) : undefined;
    if (start) {
      const note = applyRef.current(start.values);
      setMessage({ text: `Started with your preset “${start.name}”.${note ? ` ${note}` : ""}` });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (naming !== null) nameInput.current?.focus();
  }, [naming !== null]);

  const keep = (next: PresetList<PresetValues<W>>, text: string) => {
    setList(next);
    const kept = writePresets(w, next);
    setMessage(kept ? { text } : { text: `${text} This browser wouldn't keep it, though (a private window?) — use Save to file to keep it.`, bad: true });
  };

  const picked = findPreset(list, chosen);

  const load = () => {
    if (!picked) return;
    const note = apply(picked.values);
    setMessage({ text: `Loaded “${picked.name}”.${note ? ` ${note}` : ""}` });
  };

  const save = (replace: boolean) => {
    if (naming === null) return;
    const problem = nameProblem(naming);
    if (problem) return setMessage({ text: problem, bad: true });
    const name = tidyName(naming);
    if (!replace && findPreset(list, name)) {
      setReplacing(true);
      return;
    }
    const next = withPreset(list, { name, values: current() });
    if (next === list) return setMessage({ text: "There are too many presets — delete some first.", bad: true });
    keep(next, `Saved “${name}”.`);
    setChosen(findPreset(next, name)?.name ?? name);
    setNaming(null);
    setReplacing(false);
  };

  const remove = () => {
    if (!picked) return;
    const next = withoutPreset(list, picked.name);
    keep(next, `Deleted “${picked.name}”.`);
    setChosen(next.presets[0]?.name ?? "");
  };

  const openFile = (file: File | undefined) => {
    if (!file) return;
    file
      .text()
      .then((text) => {
        const got = readPresetsFile(w, text);
        if (typeof got === "string") return setMessage({ text: got, bad: true });
        const { list: next, added } = addPresets(list, got);
        if (!added) return setMessage({ text: "There's no room for more presets — delete some first.", bad: true });
        keep(next, added === 1 ? `Added 1 preset from ${file.name}.` : `Added ${added} presets from ${file.name}.`);
        setChosen(next.presets[next.presets.length - added]?.name ?? chosen);
      })
      .catch(() => setMessage({ text: "That file couldn't be read.", bad: true }));
  };

  return (
    <div className="puzzle-presets" aria-label="Presets">
      <div className="mountain-row">
        <span>Presets</span>
        <span className="puzzle-presets-pick">
          <select value={picked?.name ?? ""} onChange={(e) => setChosen(e.target.value)} aria-label="Saved presets" disabled={!list.presets.length}>
            {!list.presets.length && <option value="">None saved yet</option>}
            {list.presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {list.startWith === p.name ? " (when the window opens)" : ""}
              </option>
            ))}
          </select>
          <button type="button" className="text-button" onClick={load} disabled={!picked}>
            Load
          </button>
          <button type="button" className="text-button" onClick={remove} disabled={!picked} title="Delete this preset">
            Delete
          </button>
        </span>
      </div>
      {naming === null ? (
        <div className="puzzle-presets-buttons">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setNaming(picked?.name ?? "");
              setReplacing(false);
              setMessage(null);
            }}
          >
            Save as preset…
          </button>
          <button type="button" className="text-button" onClick={() => downloadFile(new Blob([presetsFile(w, list.presets)], { type: "application/json" }), `${safeFileName(FILE_NAMES[w])}.json`)} disabled={!list.presets.length} title="Save your presets as a file, to take them to another computer">
            Save to file…
          </button>
          <button type="button" className="text-button" onClick={() => fileInput.current?.click()} title="Add presets from a file saved on another computer">
            Open file…
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              openFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <div className="puzzle-presets-name" data-keeps-escape>
          <input
            ref={nameInput}
            value={naming}
            maxLength={60}
            placeholder="A name, like “Mull for Mum”"
            aria-label="Preset name"
            onChange={(e) => {
              setNaming(e.target.value);
              setReplacing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") save(replacing);
              if (e.key === "Escape") setNaming(null);
            }}
          />
          {replacing ? (
            <>
              <span className="small">There's already a preset called “{tidyName(naming)}”.</span>
              <button type="button" className="primary-button" onClick={() => save(true)}>
                Replace it
              </button>
            </>
          ) : (
            <button type="button" className="primary-button" onClick={() => save(false)}>
              Save
            </button>
          )}
          <button type="button" className="text-button" onClick={() => setNaming(null)}>
            Cancel
          </button>
        </div>
      )}
      {picked && (
        <label className="mountain-check small">
          <input
            type="checkbox"
            checked={list.startWith === picked.name}
            onChange={(e) => keep(startingWith(list, e.target.checked ? picked.name : null), e.target.checked ? `The window will open with “${picked.name}”.` : "The window will open with its usual choices.")}
          />{" "}
          Use “{picked.name}” when the window opens
        </label>
      )}
      {message && <p className={message.bad ? "error-text small" : "muted small"}>{message.text}</p>}
    </div>
  );
}
