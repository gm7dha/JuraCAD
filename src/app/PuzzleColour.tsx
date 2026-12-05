/**
 * The "Colour" part of the Island and Mountain puzzle windows: Plain (as before), Colour bands (a filament per band, for
 * an AMS) or Full colour (full-colour printers and services), the bands' colours and heights, and the downloads for the
 * banded and full-colour files. The maths and the files are in src/terrain/colour.ts and colourFiles.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  colourProblems,
  colourWarnings,
  filaments,
  LEAST_BANDS,
  MOST_BANDS,
  SPARE_COLOURS,
  type BandPart,
  type ColourBand,
  type ColourMode,
  type ColourSpec,
  type HeightScale,
  type MapRaster,
  type PreviewMesh,
  type PuzzleMap,
  type ColouredMesh,
  type MapHas,
  PATH_RED,
  ROAD_BLACK,
  followedBands,
  USUAL_SPOOLS,
  usualColour,
} from "../terrain/colour";
import { SpoolPick } from "./SpoolPick";
import { familyOf, inMaterial, matchNotes, USUAL_MATERIAL, type PuzzleMaterial } from "../terrain/puzzleMaterial";
import type { ColourJob, ColourReply } from "../terrain/colourJob";
import { allItems, bandPlateFile, colour3mfFiles, colourObjFiles, colourWrl, MANY_SWAPS, platedParts, plateItems, plateSwaps, zipDeflated, type BandedPuzzle } from "../terrain/colourFiles";
import { nozzleSwitches } from "../terrain/mountainInPlace";
import type { PuzzlePiece } from "../terrain/mountainPuzzle";
import { zipStored } from "../geometry/threeMf";
import type { Plate } from "../terrain/puzzle3mf";
import { downloadFile } from "./download";

const blobOf = (bytes: Uint8Array, type: string) => new Blob([new Uint8Array(bytes)], { type });

export const COLOUR_MODES: [ColourMode, string][] = [
  ["plain", "Plain (one filament)"],
  ["bands", "Colour bands (AMS, 2–8 filaments)"],
  ["full", "Full colour (full-colour printers and services)"],
];

/** "in red" while the usual colour is chosen, else "in the colour picked" (the label follows the swatch). */
const inColour = (chosen: string | null | undefined, usual: string, word: string) =>
  !chosen || chosen.toLowerCase() === usual.toLowerCase() ? `in ${word}` : "in the colour picked";

/** The colour choices: mode, bands, base, water, paths and roads colours, layer height. */
export function ColourPanel({
  spec,
  setSpec,
  usual,
  usualBase,
  usualWater,
  has,
  roadsAsked = false,
  ground,
  slots,
  setSlots,
  material = USUAL_MATERIAL,
  extraLoad,
  plaBands,
}: {
  /** The usual bands in the usual PLA colours (for the notes on how they map to the material's colours). */
  plaBands?: ColourBand[];
  /** More filaments to load beside the colours (the breakaway layers'), shown in the Load list. */
  extraLoad?: { n: number; label: string }[];
  /** The filament the puzzle is printed in: the usual colours are that line's nearest. */
  material?: PuzzleMaterial;
  spec: ColourSpec;
  setSpec: (s: ColourSpec) => void;
  /** The usual bands for the ground loaded now (Lowland, Midland, Upland, Snow). */
  usual: () => ColourBand[];
  usualBase: string | null;
  usualWater: string;
  /** What the map loaded now has to colour: lochs and rivers, footpaths and tracks, roads. */
  has: { water: boolean; paths: boolean; roads: boolean };
  /** "Everything" is chosen in From the map, so roads would be in the map if the area had any. */
  roadsAsked?: boolean;
  /** The ground's lowest and highest (m), for the hint. */
  ground: [number, number] | null;
  /** Filament slots in the AMS units (4 or 8), kept with the printer settings. */
  slots: 4 | 8;
  setSlots: (n: 4 | 8) => void;
}) {
  // The usual colours in the puzzle's material (as they are for the usual PLA), with the spools they come from.
  const usualSpools = (hexes: (string | null | undefined)[]): Record<string, string> => {
    if (material === USUAL_MATERIAL) return { ...USUAL_SPOOLS };
    const out: Record<string, string> = {};
    for (const h of hexes) {
      if (!h) continue;
      const m = inMaterial(h, material);
      if (m.code) out[m.hex.toLowerCase()] = m.code;
    }
    return out;
  };
  const inM = <T extends string | null>(hex: T): T => (hex ? (inMaterial(hex, material).hex as T) : hex);
  const opensOn = material === USUAL_MATERIAL ? undefined : familyOf(material);
  const choose = (mode: ColourMode) => {
    if (mode === "plain" || spec.bands.length) return setSpec({ ...spec, mode });
    const bands = usual();
    const next: ColourSpec = {
      ...spec,
      mode,
      base: inM(usualBase),
      water: inM(usualWater),
      paths: inM(PATH_RED),
      roads: inM(ROAD_BLACK),
      spools: { ...spec.spools, ...usualSpools([usualBase, usualWater, PATH_RED, ROAD_BLACK]), ...usualSpools(bandsUsualHexes(bands)) },
    };
    setSpec({ ...next, bands });
  };
  /** "Usual colours and heights": the usual bands, and the base back to its usual colour (if it has one). */
  const usualAgain = () => {
    const bands = usual();
    setSpec({ ...spec, bands, base: spec.base !== null ? inM(usualBase) ?? spec.base : null, spools: { ...spec.spools, ...usualSpools([usualBase, usualWater, PATH_RED, ROAD_BLACK]), ...usualSpools(bandsUsualHexes(bands)) } });
  };
  const notes = matchNotes(
    [
      ...(plaBands ?? []).map((b) => ({ name: b.name, hex: b.colour })),
      ...(usualBase && spec.base !== null ? [{ name: "the base", hex: usualBase }] : []),
      ...(has.water && spec.water !== null ? [{ name: "water", hex: usualWater }] : []),
      ...(has.paths && spec.paths ? [{ name: "paths", hex: PATH_RED }] : []),
      ...(has.roads && spec.roads ? [{ name: "roads", hex: ROAD_BLACK }] : []),
    ],
    material,
  );
  /** A colour picked from Bambu's list (code) or your own (no code). */
  const picked = (s: ColourSpec, hex: string, code?: string): ColourSpec => {
    const spools = { ...s.spools };
    if (code) spools[hex.toLowerCase()] = code;
    else delete spools[hex.toLowerCase()];
    return { ...s, spools: Object.keys(spools).length ? spools : undefined };
  };
  const band = (i: number, change: Partial<ColourBand>) => setSpec({ ...spec, bands: spec.bands.map((b, k) => (k === i ? { ...b, ...change } : b)) });
  const add = () => {
    const last = spec.bands[spec.bands.length - 1];
    const used = new Set(spec.bands.map((b) => b.colour.toLowerCase()));
    const colour = SPARE_COLOURS.find((c) => !used.has(c)) ?? "#808080";
    const top = ground ? ground[1] : last.from + 100;
    const from = Math.round((last.from + Math.max(top, last.from + 20)) / 2);
    // A new band goes under the snow, if there is one.
    const at = last.snow ? spec.bands.length - 1 : spec.bands.length;
    const nb: ColourBand = { name: `Band ${spec.bands.length + 1}`, colour, from: last.snow ? Math.round((spec.bands[at - 1].from + last.from) / 2) : from };
    setSpec({ ...spec, bands: [...spec.bands.slice(0, at), nb, ...spec.bands.slice(at)] });
  };
  const remove = (i: number) => setSpec({ ...spec, bands: spec.bands.filter((_, k) => k !== i) });
  const fs = filaments(spec, has);
  const problems = colourProblems(spec, has);
  const hasMap = has.water || has.paths || has.roads;
  return (
    <>
      <label className="mountain-row">
        <span>Colour</span>
        <select value={spec.mode} onChange={(e) => choose(e.target.value as ColourMode)} aria-label="Colour">
          {COLOUR_MODES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {spec.mode === "bands" && (
        <label className="mountain-row">
          <span>Filament slots</span>
          <select value={slots} onChange={(e) => setSlots(Number(e.target.value) === 8 ? 8 : 4)} aria-label="Filament slots" title="Kept with your printer settings">
            <option value={4}>4 (one AMS)</option>
            <option value={8}>8 (two AMS units)</option>
          </select>
        </label>
      )}
      {spec.mode === "bands" && (
        <p className="muted small">
          Each piece is split into a part per colour band, each set to its own filament, so Bambu Studio opens it ready to print
          with an AMS. Band edges are moved onto whole layers, so colours change from one layer to the next.
        </p>
      )}
      {spec.mode === "full" && (
        <p className="muted small">
          Full-colour files are for full-colour printers (like the Bambu Lab H3C) or print services (JLC3DP, 3D Alchemy and
          others): a smooth height tint with gentle hill shading lit from the north-west{spec.bands.some((b) => b.snow) ? ", snow on the gentler slopes above the snow line" : ""}
          {hasMap ? ", and the map's water, paths, roads and woods" : ""}. An ordinary printer can't print them in colour.
        </p>
      )}
      {spec.mode !== "plain" && (
        <div className="colour-bands">
          {spec.bands.map((b, i) => (
            <div key={i} className="colour-band">
              <SpoolPick
                opensOn={opensOn}
                value={b.colour}
                chosen={spec.spools?.[b.colour.toLowerCase()]}
                label={b.name}
                onPick={(hex, code) => setSpec(picked({ ...spec, bands: spec.bands.map((x, k) => (k === i ? { ...x, colour: hex } : x)) }, hex, code))}
              />
              <input className="colour-band-name" value={b.name} onChange={(e) => band(i, { name: e.target.value })} aria-label={`Band ${i + 1} name`} />
              {i === 0 ? (
                <span className="muted small">from the lowest ground</span>
              ) : (
                <span className="mountain-number">
                  <span className="muted small">from</span>
                  <input type="number" value={b.from} step={10} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && band(i, { from: e.target.valueAsNumber })} aria-label={`${b.name} starts at (m)`} />
                  <span className="muted">m</span>
                </span>
              )}
              {spec.bands.length > LEAST_BANDS && (
                <button className="text-button" onClick={() => remove(i)} title="Remove this band" aria-label={`Remove ${b.name}`}>
                  ✕
                </button>
              )}
            </div>
          ))}
          <div className="colour-band-actions">
            {spec.bands.length < MOST_BANDS && (
              <button className="text-button" onClick={add}>
                + Add a band
              </button>
            )}
            <button className="text-button" onClick={usualAgain}>
              Usual colours and heights
            </button>
          </div>
          {ground && <p className="muted small">The ground here goes from {Math.round(ground[0])} m to {Math.round(ground[1])} m.</p>}
          <label className="mountain-check">
            <input type="checkbox" checked={spec.base !== null} onChange={(e) => setSpec({ ...spec, base: e.target.checked ? inM(usualBase) ?? "#5a4a3a" : null, spools: e.target.checked && material !== USUAL_MATERIAL ? { ...spec.spools, ...usualSpools([usualBase]) } : spec.spools })} /> The base (below the
            ground) in its own colour
            {spec.base !== null && <SpoolPick opensOn={opensOn} value={spec.base} chosen={spec.spools?.[spec.base.toLowerCase()]} label="the base" onPick={(hex, code) => setSpec(picked({ ...spec, base: hex }, hex, code))} />}
          </label>
          <label className="mountain-check">
            <input type="checkbox" checked={spec.water !== null} onChange={(e) => setSpec({ ...spec, water: e.target.checked ? inM(usualWater) : null, spools: e.target.checked && material !== USUAL_MATERIAL ? { ...spec.spools, ...usualSpools([usualWater]) } : spec.spools })} /> Lochs and rivers from
            the map {inColour(spec.water, inM(usualWater), "blue")}
            {spec.water !== null && <SpoolPick opensOn={opensOn} value={spec.water} chosen={spec.spools?.[spec.water.toLowerCase()]} label="water" onPick={(hex, code) => setSpec(picked({ ...spec, water: hex }, hex, code))} />}
          </label>
          <label className="mountain-check">
            <input type="checkbox" checked={!!spec.paths} onChange={(e) => setSpec({ ...spec, paths: e.target.checked ? inM(PATH_RED) : null, spools: e.target.checked && material !== USUAL_MATERIAL ? { ...spec.spools, ...usualSpools([PATH_RED]) } : spec.spools })} /> Footpaths and tracks
            from the map {inColour(spec.paths, inM(PATH_RED), "red")}
            {!!spec.paths && <SpoolPick opensOn={opensOn} value={spec.paths} chosen={spec.spools?.[spec.paths.toLowerCase()]} label="paths" onPick={(hex, code) => setSpec(picked({ ...spec, paths: hex }, hex, code))} />}
          </label>
          <label className="mountain-check">
            <input type="checkbox" checked={!!spec.roads} onChange={(e) => setSpec({ ...spec, roads: e.target.checked ? inM(ROAD_BLACK) : null, spools: e.target.checked && material !== USUAL_MATERIAL ? { ...spec.spools, ...usualSpools([ROAD_BLACK]) } : spec.spools })} /> Roads from the map{" "}
            {inColour(spec.roads, inM(ROAD_BLACK), "black")}
            {!!spec.roads && <SpoolPick opensOn={opensOn} value={spec.roads} chosen={spec.spools?.[spec.roads.toLowerCase()]} label="roads" onPick={(hex, code) => setSpec(picked({ ...spec, roads: hex }, hex, code))} />}
          </label>
          {(spec.water !== null || !!spec.paths || !!spec.roads) && !hasMap && (
            <p className="muted small">Load the map's paths, rivers and lochs (From the map; roads with "Everything") to colour them.</p>
          )}
          {hasMap && !has.roads && !!spec.roads && (
            <p className="muted small">
              {roadsAsked ? "There are no roads in this area's map." : 'No roads in the map loaded — choose "Everything" in From the map to include them.'}
            </p>
          )}
          {spec.mode === "bands" && (
            <>
              <div className="mountain-row">
                <span>Layer height</span>
                <span className="mountain-number">
                  <input type="number" value={spec.layer} step={0.04} min={0.04} max={1} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setSpec({ ...spec, layer: e.target.valueAsNumber })} />
                  <span className="muted">mm — the same as in Bambu Studio</span>
                </span>
              </div>
              <div className="mountain-row">
                <span>First layer</span>
                <span className="mountain-number">
                  <input
                    type="number"
                    value={spec.firstLayer ?? spec.layer}
                    step={0.04}
                    min={0.04}
                    max={1}
                    onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setSpec({ ...spec, firstLayer: e.target.valueAsNumber })}
                  />
                  <span className="muted">mm — Bambu Studio's "Initial layer height" (0.2 mm on its usual profiles)</span>
                </span>
              </div>
              <p className="small">
                Load:{" "}
                {fs.map((f) => (
                  <span key={f.n} className="colour-filament">
                    <span className="colour-swatch" style={{ background: f.colour }} /> {f.n} {f.uses.join(", ")}
                    {f.spool ? <span className="muted"> — {f.spool}</span> : null}
                  </span>
                ))}
                {extraLoad?.map((x) => (
                  <span key={`extra${x.n}`} className="colour-filament">
                    {" "}
                    {x.n} {x.label}
                  </span>
                ))}
              </p>
            </>
          )}
          {notes.map((n) => (
            <p key={n} className="muted small">
              {n}
            </p>
          ))}
          {problems.map((p) => (
            <p key={p} className="error-text small">
              {p}
            </p>
          ))}
          {!problems.length &&
            colourWarnings(spec, has, ground, slots).map((w) => (
              <p key={w} className="mountain-warn small">
                {w}
              </p>
            ))}
        </div>
      )}
    </>
  );
}

/** A band list's colours (none mapped: they're the dialog's usual ones already). */
const bandsUsualHexes = (bands: ColourBand[]) => bands.map((b) => b.colour);

export interface Coloured {
  /** What it was made for (pieces + choices), so an old one isn't used for new pieces. */
  pieces: PuzzlePiece[];
  key: string;
  banded?: BandedPuzzle;
  full?: Map<PuzzlePiece, ColouredMesh>;
  /** For the 3D view, piece by piece. */
  preview: PreviewMesh[];
}

/** The longest colouring is given before the work is taken as lost. */
const COLOUR_LIMIT_MS = 120_000;

/**
 * Colours puzzles in a worker, one job at a time: a new job while one is running starts the worker afresh (so only the
 * latest choices' answer comes back); the pieces are sent only when they're new to the worker.
 */
class ColourRunner {
  private worker: Worker | null = null;
  private sent: PuzzlePiece[] | null = null;
  private busy = false;
  private next = 1;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  run(job: Omit<ColourJob, "id" | "pieces">, pieces: PuzzlePiece[], done: (reply: ColourReply) => void) {
    if (this.busy) this.stop();
    if (!this.worker) {
      this.worker = new Worker(new URL("./puzzleColour.worker.ts", import.meta.url), { type: "module", name: "juracad-colour" });
      this.sent = null;
    }
    const id = this.next++;
    this.busy = true;
    const finish = (reply: ColourReply) => {
      if (this.watchdog !== null) clearTimeout(this.watchdog);
      this.watchdog = null;
      this.busy = false;
      done(reply);
    };
    this.worker.onmessage = (e: MessageEvent<ColourReply>) => {
      if (e.data.id === id) finish(e.data);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.stop();
      finish({ id, error: "The colours couldn't be worked out — the browser stopped the work part-way. Try fewer or bigger pieces." });
    };
    this.watchdog = setTimeout(() => {
      this.stop();
      finish({ id, error: "Colouring the puzzle took too long and was stopped. Try bigger pieces or a lower scale." });
    }, COLOUR_LIMIT_MS);
    const fresh = this.sent !== pieces;
    this.sent = pieces;
    this.worker.postMessage({ ...job, id, ...(fresh ? { pieces: pieces.map((p) => ({ bodies: p.bodies, z0: p.z0, height: p.height, top: p.top })) } : {}) } satisfies ColourJob);
  }
  stop() {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.worker?.terminate();
    this.worker = null;
    this.sent = null;
    this.busy = false;
  }
}

let mapIds = 0;
const mapIdOf = new WeakMap<PuzzleMap, number>();

/**
 * The colour choices a puzzle window starts with: colour bands with the usual colours (`usualColour`). The third value
 * holds the bands made automatically; `useBandsFollow` keeps them in step with the ground until they're changed by hand.
 */
export function useUsualColour(bands: ColourBand[], water: string): [ColourSpec, (s: ColourSpec) => void, { current: ColourBand[] }] {
  const [spec, setSpec] = useState<ColourSpec>(() => usualColour(bands, water));
  const auto = useRef<ColourBand[]>(spec.bands);
  return [spec, setSpec, auto];
}

/**
 * While the bands are still the usual ones (made automatically, or put back with "Usual colours and heights"), they follow
 * `usual` (the usual bands for the ground now); bands changed by hand stay as they are (`followedBands`).
 */
export function useBandsFollow(spec: ColourSpec, setSpec: (s: ColourSpec) => void, auto: { current: ColourBand[] }, usual: ColourBand[]) {
  const now = useRef(spec);
  now.current = spec;
  const key = JSON.stringify(usual);
  useEffect(() => {
    const before = auto.current;
    auto.current = usual;
    const next = followedBands(now.current.bands, before, usual);
    if (next) setSpec({ ...now.current, bands: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/**
 * The pieces coloured for the choices, worked out in a worker a moment after the last change — or null while there's
 * nothing to colour. `map` is the map on the puzzle (`mapSize` mm); keep it the same object while it doesn't change.
 */
export function useColoured(
  pieces: PuzzlePiece[] | null,
  spec: ColourSpec,
  scale: HeightScale | null,
  map: PuzzleMap,
  mapSize: [number, number],
  has: MapHas,
): { coloured: Coloured | null; working: boolean; error: string | null } {
  const [coloured, setColoured] = useState<Coloured | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runner = useRef<ColourRunner | null>(null);
  const key = JSON.stringify([spec, scale]);
  const ok = !!pieces && !!scale && spec.mode !== "plain" && !colourProblems(spec, has).length;
  useEffect(() => () => runner.current?.stop(), []);
  useEffect(() => {
    if (!ok || !pieces || !scale) {
      runner.current?.stop();
      setColoured(null);
      setWorking(false);
      return;
    }
    setWorking(true);
    const timer = setTimeout(() => {
      let mapId = mapIdOf.get(map);
      if (mapId === undefined) mapIdOf.set(map, (mapId = ++mapIds));
      runner.current ??= new ColourRunner();
      runner.current.run({ spec, scale, map, mapSize, mapId }, pieces, (reply) => {
        setWorking(false);
        if ("error" in reply) {
          setColoured(null);
          setError(reply.error);
          return;
        }
        setError(null);
        if (reply.mode === "bands")
          setColoured({ pieces, key, banded: { parts: new Map(pieces.map((p, i) => [p, reply.parts[i]])), uncut: reply.uncut }, preview: reply.preview });
        else setColoured({ pieces, key, full: new Map(pieces.map((p, i) => [p, reply.full[i]])), preview: reply.preview });
      });
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pieces, key, map, ok]);
  const current = coloured && coloured.pieces === pieces && coloured.key === key ? coloured : null;
  return { coloured: current, working, error };
}

/** The downloads for colour bands or full colour, and the filament changes per plate. */
export function ColourDownloads({
  spec,
  coloured,
  plates,
  scale,
  map,
  fileName,
  bedWidth,
  settings,
  inPlace,
  onePiece,
  breakaway,
  blocked,
}: {
  /** Printed stacked with breakaway layers: their parts (by piece), filament, name, nozzle per filament, layer height. */
  breakaway?: {
    parts: Map<PuzzlePiece, { filament: number; vertices: number[]; triangles: number[]; low: number; high: number }[]>;
    slot: number;
    label: string;
    nozzles?: number[];
    layer: number;
    /** The second nozzle's name when the breakaway layers are on it. */
    second: string | null;
  };
  /** Nothing to download yet (a choice above needs changing first; it says why). */
  blocked?: boolean;
  spec: ColourSpec;
  coloured: Coloured;
  plates: Plate[];
  scale: HeightScale;
  map: MapRaster;
  fileName: string;
  bedWidth: number;
  /** Each piece's own Bambu Studio settings in the colour-band plates (printed put together). */
  settings?: Readonly<Record<string, string>>;
  /** The pieces are on one plate where they sit in the finished puzzle. */
  inPlace?: boolean;
  /** A solid model in one piece, not a puzzle (the wording talks of the model, not pieces). */
  onePiece?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const plateName = (i: number) => `${fileName} - plate ${i + 1} of ${plates.length}`;
  // One plate (a model in one piece, or a puzzle put together): no zip, and the button says what it is.
  const plateLabel = (i: number, n: number) => (plates.length > 1 ? `Plate ${i + 1} (${n})` : onePiece ? "The model (.3mf)" : `All ${n} pieces (.3mf)`);
  const bandedOnly = spec.mode === "bands" ? coloured.banded ?? null : null;
  // With breakaway layers, their pieces are parts of the plate too (their own filament).
  const banded = useMemo(
    () => (bandedOnly && breakaway ? { parts: new Map<PuzzlePiece, BandPart[]>([...bandedOnly.parts, ...breakaway.parts]), uncut: bandedOnly.uncut } : bandedOnly),
    [bandedOnly, breakaway],
  );
  // On the second nozzle, the breakaway layers are nozzle changes, not filament changes: counted apart.
  const swaps = useMemo(() => (banded ? plateSwaps(plates, breakaway?.second ? bandedOnly! : banded, spec.layer) : []), [banded, bandedOnly, plates, spec.layer, breakaway]);
  const nozzleChanges = useMemo(
    () => (banded && breakaway?.second ? plates.map((pl) => nozzleSwitches(platedParts(pl, banded), spec.layer, breakaway.slot)) : null),
    [banded, plates, spec.layer, breakaway],
  );
  // The painted paths and roads, and what the count would be without them.
  const lineFilaments = useMemo(() => {
    const fs = filaments(spec, map);
    return fs.filter((f) => (f.uses.includes("Paths") || f.uses.includes("Roads")) && f.uses.every((u) => u === "Paths" || u === "Roads")).map((f) => f.n);
  }, [spec, map]);
  const quieter = useMemo(() => (banded && lineFilaments.length ? plateSwaps(plates, banded, spec.layer, lineFilaments) : null), [banded, plates, spec.layer, lineFilaments]);
  const save = async (what: string, make: () => Promise<[Uint8Array, string, string]>) => {
    setBusy(what);
    try {
      // Let the window show "Making…" first: big files take a moment.
      await new Promise((r) => setTimeout(r, 30));
      const [bytes, type, name] = await make();
      downloadFile(blobOf(bytes, type), name);
    } finally {
      setBusy(null);
    }
  };
  if (blocked) return null;
  if (banded) {
    const ctx = { spec, scale, map };
    const file = (i: number) =>
      bandPlateFile(plates[i], `${fileName} - plate ${i + 1}`, banded, ctx, settings, breakaway ? { labels: { [breakaway.slot]: breakaway.label }, nozzles: breakaway.nozzles } : undefined);
    return (
      <>
        <div className="mountain-downloads">
          <span className="small">
            {plates.length === 1 ? "One plate" : `${plates.length} plates`} in colour bands for Bambu Studio:
          </span>
          {plates.map((p, i) => (
            <button
              key={i}
              className="text-button"
              disabled={!!busy}
              onClick={() => save(`p${i}`, async () => [await file(i), "model/3mf", `${plateName(i)}.3mf`])}
              title={`${p.pieces.map((x) => x.piece.name).join(", ")} — about ${swaps[i]} filament changes`}
            >
              {plateLabel(i, p.pieces.filter((x) => x.piece.col >= 0 || !x.piece.bodies.some((b) => b.part === "breakaway")).length)}
            </button>
          ))}
          {plates.length > 1 && <button
            className="primary-button"
            disabled={!!busy}
            onClick={() =>
              save("all", async () => {
                const files: { name: string; data: Uint8Array }[] = [];
                for (let i = 0; i < plates.length; i++) files.push({ name: `${plateName(i)}.3mf`, data: await file(i) });
                return [zipStored(files), "application/zip", `${fileName} - colour bands.zip`];
              })
            }
          >
            All plates (.zip)
          </button>}
          {busy && <span className="muted small">Making the file…</span>}
        </div>
        <p className="muted small">
          {swaps.length === 1 ? `About ${swaps[0]} filament changes` : `Filament changes, roughly: ${swaps.map((n, i) => `plate ${i + 1} about ${n}`).join(", ")}`}
          {breakaway ? (breakaway.second ? `, and about ${nozzleChanges?.reduce((a, b) => a + b, 0) ?? 0} changes to the ${breakaway.second} nozzle and back for the breakaway layers` : ", the breakaway layers' included") : ""}.{" "}
          {breakaway
            ? "The whole mountain is on one plate, stacked as it's put together, with the breakaway layers between its layers."
            : onePiece
            ? "Everything is on one plate."
            : inPlace
            ? "The whole island is on one plate, put together, so every piece changes colour on the same layers."
            : "Pieces standing at different heights in the puzzle are on plates of their own, so every piece on a plate changes colour on the same layers."}
          {banded.uncut ? (onePiece ? " The model couldn't be split, so it stays one colour." : ` ${banded.uncut} ${banded.uncut === 1 ? "piece" : "pieces"} couldn't be split and stay one colour.`) : ""}
        </p>
        {quieter && quieter.some((n, i) => n < swaps[i]) && (
          <p className="muted small">
            The painted {spec.paths && map.paths ? (spec.roads && map.roads ? "paths and roads" : "paths") : "roads"} climb the hills, so they need a filament
            change on every layer they cross. Switch them off to bring this down to about {quieter.reduce((a, b) => a + b, 0)} in all (now{" "}
            {swaps.reduce((a, b) => a + b, 0)}).
          </p>
        )}
        {swaps.some((n) => n > MANY_SWAPS) && (
          <p className="mountain-warn small">
            {swaps.filter((n) => n > MANY_SWAPS).length === 1 ? "A plate needs" : "Some plates need"} over {MANY_SWAPS} filament changes — each one flushes
            filament, so that's a long, wasteful print. Fewer bands, "Main hill routes only" and "Main trunk roads only" under From the map, or paths and roads switched off, bring it down.
          </p>
        )}
      </>
    );
  }
  if (spec.mode === "full" && coloured.full) {
    const full = coloured.full;
    const plate3mf = async (i: number) => zipDeflated(colour3mfFiles(plateItems(plates[i], full), `${fileName} - plate ${i + 1}`));
    return (
      <>
        <div className="mountain-downloads">
          <span className="small">Full colour, 3MF:</span>
          {plates.map((p, i) => (
            <button key={i} className="text-button" disabled={!!busy} onClick={() => save(`p${i}`, async () => [await plate3mf(i), "model/3mf", `${plateName(i)} - full colour.3mf`])} title={p.pieces.map((x) => x.piece.name).join(", ")}>
              {plateLabel(i, p.pieces.filter((x) => x.piece.col >= 0 || !x.piece.bodies.some((b) => b.part === "breakaway")).length)}
            </button>
          ))}
          {plates.length > 1 && <button
            className="text-button"
            disabled={!!busy}
            onClick={() =>
              save("all", async () => {
                const files: { name: string; data: Uint8Array }[] = [];
                for (let i = 0; i < plates.length; i++) files.push({ name: `${plateName(i)} - full colour.3mf`, data: await plate3mf(i) });
                return [zipStored(files), "application/zip", `${fileName} - full colour 3MF.zip`];
              })
            }
          >
            All plates (.zip)
          </button>}
        </div>
        <div className="mountain-downloads">
          <span className="small">{onePiece ? "For print services, in one file:" : "For print services, every piece in one file:"}</span>
          <button
            className="text-button"
            disabled={!!busy}
            onClick={() =>
              save("obj", async () => {
                const base = fileName;
                const { obj, mtl, png } = colourObjFiles(allItems(plates, full, bedWidth), base);
                return [await zipDeflated([{ name: `${base}.obj`, data: obj }, { name: `${base}.mtl`, data: mtl }, { name: `${base}.png`, data: png }]), "application/zip", `${fileName} - OBJ with texture.zip`];
              })
            }
          >
            OBJ + texture (.zip)
          </button>
          <button
            className="text-button"
            disabled={!!busy}
            onClick={() =>
              save("wrl", async () => [await zipDeflated([{ name: `${fileName}.wrl`, data: colourWrl(allItems(plates, full, bedWidth), fileName) }]), "application/zip", `${fileName} - VRML.zip`])
            }
          >
            VRML (.wrl, zipped)
          </button>
          <button
            className="text-button"
            disabled={!!busy}
            onClick={() => save("one3mf", async () => [await zipDeflated(colour3mfFiles(allItems(plates, full, bedWidth), fileName)), "model/3mf", `${fileName} - full colour.3mf`])}
          >
            3MF (every piece)
          </button>
          {busy && <span className="muted small">Making the file…</span>}
        </div>
        <p className="muted small">
          Sizes are in millimetres (tell the service so for OBJ and VRML). The 3MF has a colour for every corner of every triangle; the OBJ's
          texture gives each tiny triangle one colour; VRML has a colour for every corner.
        </p>
      </>
    );
  }
  return null;
}
