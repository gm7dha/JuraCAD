/**
 * Island puzzle: pick an island (or all of Britain and Ireland, any area by grid reference, or an OpenStreetMap file's area), trim
 * its edges if wanted, fetch its heights, cut its land
 * into interlocking pieces — of about a chosen size, or along county / parish boundaries fetched from OpenStreetMap — and
 * download the pieces as print plates (3MF). "From the map" presses hill paths and lochs (and trunk roads and buildings) from
 * OpenStreetMap into the ground, fetched for the island or read from a map file. Nothing goes into the design. The maths is
 * in src/terrain/islandPuzzle.ts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CUSTOM_PRINTER, printerOf, PRINTERS } from "../model/printBed";
import { areaProblem, readHeights, zoomFor, type HeightGrid } from "../terrain/elevation";
import { baseForSeaTop, coastFits, COAST_UNUSED, featuresForIsland, MOST_SEA_STEP, seaTopOn, IN_PLACE_FIT, ISLAND_DEFAULTS, islandChecks, type Coast, type IslandBuilt, type IslandCuts, type IslandLand, type IslandOnly, type IslandSpec } from "../terrain/islandPuzzle";
import { BOUNDARY_LEVELS, boundaryQuery, fetchCovers, ISLANDS, MARKS_MOST, marksQuery, placeArea, type MarksFetched } from "../terrain/islands";
import { askOverpass, type OverpassAsk } from "../terrain/overpass";
import { TIDY_MARKS, WATER_ONLY, type MarkChoice } from "../terrain/mapMarks";
import { formatGridRef, parseGridRef, type GridPoint } from "../terrain/osGrid";
import { boundariesOnGrid, boundaryLevels, featuresOnGrid, featureSummary, levelName, MAX_OSM_BYTES, NO_FEATURES, OsmError, readOsm, type MapFeatures, type OsmData, type OsmDetail } from "../terrain/osm";
import { allPlatesZip, IN_PLACE_SETTINGS, plate3mf, platesByLevel, platesFor, platesInPlace, TOWER_ROOM, towerWhere, type BedRect } from "../terrain/puzzle3mf";
import { islandBands, mapOnPuzzle, mapRaster, NO_MAP, SEA_BLUE, USUAL_BASE, type HeightScale } from "../terrain/colour";
import { undersideLoops } from "../terrain/topOutline";
import { MOST_SEA_MARGIN, nearbyAtFirst, SEA_BELOW, SEA_MARGIN, seaPreview, withNearby, withSea } from "../terrain/islandSea";
import { ColourDownloads, ColourPanel, useBandsFollow, useColoured, useUsualColour } from "./PuzzleColour";
import { bandsIn, MaterialSelect, useMaterialFollow, usePuzzleMaterial } from "./PuzzleMaterial";
import { lochLayers } from "../terrain/groundMarks";
import { downloadFile, safeFileName } from "./download";
import type { IslandJob, IslandReply } from "./islandPuzzle.worker";
import { Modal } from "./Modal";
import { DETAILS, MarkChoices, markStroke, Mountain3D, TrimSliders } from "./MountainPuzzleDialog";
import { areaInside, ISLAND_MOST, osmIslandArea, trimmedIsland, type IslandArea } from "../terrain/islandArea";
import { NO_TRIM, noTrim, type Trim } from "../terrain/mountainCrop";
import { PickableView, type TopViewPick } from "./PathPicker";
import { idsOf, isDropped, islandViewBox, landIdsAfter, NONE_DROPPED, pickableLines, withoutDropped } from "../terrain/pickMarks";
import { openMountain } from "./mountainState";
import { coastBox, coastOnGrid, coastQuery, coastWaitMs } from "../terrain/coastline";
import { coastTiles, coastTolerance, fetchCoastTiles, needsTiles, readCoastWays, TILE_ATTEMPTS, TILE_LANES, TILE_RETRY_MS, TILE_SERVERS, TILE_WAIT_MS, tileKeepBox, tileQuery } from "../terrain/coastTiles";
import { keepCoast, keptCoast } from "./coastKeep";
import { fetchTilesOf } from "../terrain/coastTiles";
import { lochFeatures, lochKeepBox, lochLeastArea, lochPerimeter, lochTileQuery, lochTolerance, readLochTile, stitchLochs, LEAST_BIG_LOCH } from "../terrain/lochTiles";
import { sendPuzzleBase } from "./juraLinkApp";
import { loopsBox } from "../terrain/footprint";
import { BASE_ROOM, BASE_ROOM_KEY, LEAST_BASE_ROOM, MOST_BASE_ROOM, readBaseRoom } from "../terrain/baseOutline";
import { useBaseOutline } from "./baseOutlineRunner";
import { baseNamesQuery, baseWordsChoices, joinNames, listIsleWords, namesFromMap, NO_NAMES, type MapNames } from "../terrain/baseWords";
import { BASE_DETAILS_MOST, BASE_NAME_MOST } from "../terrain/puzzlePresets";
import { loadTerrainTile } from "./mountainTiles";
import { amsSlotsOf, loadPrinter, printerBed, savePrinter } from "./printerSetting";
import { ISLAND_COARSE, ISLAND_FLOOR, ISLAND_START, ISLAND_STEP, beatsKept, islandPrintsWell, mostPiecesSize, type CountedVerdict, type SearchResult, type SearchStep } from "../terrain/mostPieces";
import { MostPiecesNote } from "./MostPiecesNote";
import { mostPiecesTicked, setMostPiecesTicked } from "./mostPiecesState";
import { PuzzlePresets } from "./PuzzlePresets";
import { colourToKeep, type IslandPresetValues } from "../terrain/puzzlePresets";
import type { ColourSpec } from "../terrain/colour";

/** The widest area (m): all of Britain and Ireland. */
const MOST = ISLAND_MOST;

type Source = "island" | "ref" | "osm";

interface Area {
  sw: GridPoint;
  width: number;
  height: number;
  name: string;
  /** A list island's own land only. */
  only?: IslandOnly;
  /** The OpenStreetMap file the area came from: its paths, lochs and boundaries are the map. */
  osm?: OsmData;
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([new Uint8Array(bytes)], { type });

function areaFrom(source: Source, islandId: string, ref: string, km: [number, number], osm: { name: string; data: OsmData } | null, nearby: ReadonlySet<string>): Area | string {
  if (source === "osm") {
    if (!osm) return "Choose an OpenStreetMap file (.osm): on openstreetmap.org, zoom to the island, press Export and save the file.";
    const a = osmIslandArea(osm.data, osm.name);
    return typeof a === "string" ? a : { ...a, osm: osm.data };
  }
  if (source === "island") {
    const isl = ISLANDS.find((i) => i.id === islandId) ?? ISLANDS[0];
    // Nearby islands left out may bring its sides in (Scotland without Shetland): the same numbers when none do.
    const box = placeArea(isl, nearby);
    return areaProblem(box.sw, box.width, box.height, MOST, zoomFor(box.sw, box.width, box.height)) ?? { ...isl, ...box };
  }
  const centre = parseGridRef(ref);
  const [width, height] = [km[0] * 1000, km[1] * 1000];
  if (!centre) return areaProblem(null, width, height)!;
  const sw = { e: Math.round(centre.e - width / 2), n: Math.round(centre.n - height / 2) };
  return areaProblem(sw, width, height, MOST, zoomFor(sw, width, height)) ?? { sw, width, height, name: `Island at ${formatGridRef(centre, 6) ?? ref}` };
}

/** Asking OpenStreetMap's query service from the browser: tried again on busy or unreachable servers (overpass.ts). */
const browserAsk = (tryLimit: number | undefined, signal?: AbortSignal, retrying?: (attempt: number) => void): OverpassAsk => ({
  ...(tryLimit !== undefined ? { tryLimit } : {}),
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) =>
    new Promise<void>((done) => {
      const t = setTimeout(done, ms);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          done();
        },
        { once: true },
      );
    }),
  ...(signal ? { signal } : {}),
  ...(retrying ? { retrying } : {}),
});

/** How long (ms) boundaries or marks may take, all tries together, and one try before another server is asked. */
const MAP_WAIT_MS = 90_000;
const MAP_TRY_MS = 40_000;

/** A map from OpenStreetMap's query service, tried again when busy, within MAP_WAIT_MS. */
async function overpassMap(query: string, what: string): Promise<OsmData> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), MAP_WAIT_MS);
  try {
    return await askOverpass(query, what, browserAsk(MAP_TRY_MS, stop.signal));
  } finally {
    clearTimeout(timer);
  }
}

// How long the puzzle waits for the coastline before it's made from the heights alone grows with the area (coastWaitMs:
// 60 s for a small island, up to 150 s for Lewis and Harris, whose 18 MB coast has taken a server over a minute). Both
// servers are asked at once and no ask is cut short before that (no tryLimit), so a slow answer that's coming is kept.

/** Coastlines fetched this session, by area: fetched once, used again when the same island is loaded again. */
const coastCache = new Map<string, Coast>();

/** What's known about the coastline of the area loaded: being fetched, fetched (null lines = none there), or not to be had. */
type CoastState = { key: string; status: "fetching"; attempt?: number; since?: number; wait?: number; pieces?: [number, number] } | { key: string; status: "ready"; lines: Coast | null; from: "fetched" | "file" } | { key: string; status: "failed"; message: string };

/** What the note says while the coastline is being fetched: how long so far, and that big coasts are slow. */
function coastFetchingNote(state: CoastState | null, now: number): string {
  if (!state || state.status !== "fetching" || state.since === undefined) return "Getting the coastline from OpenStreetMap…";
  const s = Math.max(0, Math.round((now - state.since) / 1000));
  // A big area's coastline comes in pieces (coastTiles.ts).
  if (state.pieces) {
    const [done, all] = state.pieces;
    const t = s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
    return `Fetching the coastline from OpenStreetMap: ${done} of ${all} pieces (${t} so far)… An area this big has a lot of coast, so the first time can take several minutes; each piece is kept in this browser for next time.`;
  }
  const most = state.wait ? Math.round(state.wait / 1000) : 0;
  const busy = state.attempt ? ` One map server was busy, so it's being asked again (ask ${state.attempt}).` : "";
  const slow = s >= 10 ? ` Big, detailed coasts can take a couple of minutes — it waits up to ${most} s, and once it has the coastline this browser keeps it for next time.` : "";
  return `Getting the coastline from OpenStreetMap (asking both map servers, ${s} s so far)…${busy}${slow}`;
}

const NO_NEARBY: ReadonlySet<string> = new Set<string>();
/** The sea's height to sit flush in a base board when that's first ticked (mm): the 3 mm frame JuraCUT's base starts with. */
const FLUSH_USUAL = 3;
const areaKey = (a: Area) => `${a.sw.e},${a.sw.n},${a.width},${a.height}`;

/** The base's words typed this session, by the place they were typed for (a list isle, a grid reference and size, a map file). */
const typedWords = new Map<string, BaseTyped>();
interface BaseTyped {
  name?: string;
  details?: string;
}
const wordsKeyOf = (source: Source, islandId: string, ref: string, km: [number, number], osmName: string | undefined) =>
  source === "island" ? `isle:${islandId}` : source === "ref" ? `ref:${ref.trim().toUpperCase()}|${km[0]}x${km[1]}` : `osm:${osmName ?? ""}`;
/** Names fetched for a base's words this session, by area ("asking" while the answer is on its way). */
const fetchedNames = new Map<string, MapNames | "asking" | "failed">();

/** The room round the puzzle in a base's window kept in the browser (null when there's none or it can't be read). */
function storedBaseRoom(): string | null {
  try {
    return localStorage.getItem(BASE_ROOM_KEY);
  } catch {
    return null;
  }
}

const sameArea = (a: Area | null, b: Area | null) => !!a && !!b && a.sw.e === b.sw.e && a.sw.n === b.sw.n && a.width === b.width && a.height === b.height;

export function IslandPuzzleDialog() {
  const close = () => openMountain(false);
  const [source, setSource] = useState<Source>("island");
  // "An OpenStreetMap file": the area it covers, and its paths, lochs and boundaries.
  const [osmFile, setOsmFile] = useState<{ name: string; data: OsmData } | null>(null);
  const [osmError, setOsmError] = useState<string | null>(null);
  // How much of the area is trimmed off each side before the island is made (as the Mountain puzzle's).
  const [trim, setTrim] = useState<Trim>(NO_TRIM);
  const [islandId, setIslandId] = useState("arran");
  const [ref, setRef] = useState("NR 95 36");
  const [km, setKm] = useState<[number, number]>([30, 40]);

  const [printer, setPrinter] = useState(() => loadPrinter());
  const bed = printerBed(printer);
  const [spec, setSpec] = useState<Omit<IslandSpec, "bed">>(() => ({ ...ISLAND_DEFAULTS }));
  // A border of sea round the coast (on at first): its width (mm on the puzzle) and whether it's on.
  const [seaOn, setSeaOn] = useState(true);
  const [seaMm, setSeaMm] = useState(SEA_MARGIN);
  // A rectangle of sea instead: the whole area printed, the sea round every island.
  const [seaFill, setSeaFill] = useState(false);
  // In a rectangle of sea a list island keeps every other island too (only its own list's apart land, and the mainland, go).
  const withRectangle = (o: IslandOnly | undefined): IslandOnly | undefined => (seaFill && o?.keep.length ? { ...o, keepOthers: true } : o);
  // A list island's nearby small islands taken in (at first those ticked in its list entry — the Calf of Man —, else
  // none; put back so when another island is chosen).
  const firstNearby = (id: string): ReadonlySet<string> => {
    const at = nearbyAtFirst(ISLANDS.find((i) => i.id === id)?.only);
    return at.size ? at : NO_NEARBY;
  };
  const [nearby, setNearby] = useState<ReadonlySet<string>>(() => firstNearby(islandId));
  // Chosen from the list by hand: a list entry may start the window its own way (Scotland: a rectangle of sea, lochs in).
  const chooseIsland = (id: string) => {
    setIslandId(id);
    setNearby(firstNearby(id));
    const start = ISLANDS.find((i) => i.id === id)?.start;
    if (start?.seaFill) setSeaFill(true);
    if (start?.lochs) {
      setDetail("water");
      setMarks(WATER_ONLY);
    }
  };
  // The sea's top at a set height, so the puzzle sits flush in a base board that thick (JuraCUT's base): off, or the height (mm).
  const [flush, setFlush] = useState(false);
  const [seaTop, setSeaTop] = useState(FLUSH_USUAL);
  // The room left round the puzzle (pushed together) in a base's window: kept in the browser and in presets.
  const [baseRoom, setBaseRoomShown] = useState(() => readBaseRoom(storedBaseRoom()));
  const setBaseRoom = (v: number) => {
    setBaseRoomShown(v);
    try {
      localStorage.setItem(BASE_ROOM_KEY, String(v));
    } catch {
      /* not kept: fine for this visit */
    }
  };
  // The sea a step below the coast (v0.137–v0.141's way, so a low coast shows in one colour): off — flush with the coast,
  // the owner's wish — or the step (mm).
  const [stepOn, setStepOn] = useState(false);
  const [seaStep, setSeaStep] = useState(SEA_BELOW);
  // How the island is cut: into pieces, along boundaries, or not at all — one solid model ("one").
  const [cutBy, setCutBy] = useState<"pieces" | "boundaries" | "one">("pieces");
  const onePiece = cutBy === "one";
  const [level, setLevel] = useState(6);
  const [map, setMap] = useState<{ name: string; data: OsmData; covers?: IslandArea } | null>(null);
  const [mapBusy, setMapBusy] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  // "From the map": what to press into the ground, and the map it comes from (fetched, or a file).
  const [detail, setDetail] = useState<OsmDetail>("area");
  const [marks, setMarks] = useState<MarkChoice>(TIDY_MARKS);
  const [marksMap, setMarksMap] = useState<{ name: string; data: OsmData; fetched: MarksFetched | null; covers?: IslandArea } | null>(null);
  const [marksBusy, setMarksBusy] = useState(false);
  const [marksError, setMarksError] = useState<string | null>(null);
  // A very big area's lochs (lochTiles.ts), fetched in pieces for the area loaded: progress, then the lochs.
  const [bigLochs, setBigLochs] = useState<{ key: string; lochs: [number, number][][][] } | null>(null);
  const [lochPieces, setLochPieces] = useState<[number, number] | null>(null);
  const lochStops = useRef<AbortController | null>(null);

  const [loaded, setLoaded] = useState<{ area: Area; grid: HeightGrid } | null>(null);
  // OpenStreetMap's coastline round the area loaded: it, not the heights, says where the sea is (the heights read narrow
  // sea passages and the mouths of sea lochs as low land, so lochs got closed off and filled in).
  const [coastState, setCoastState] = useState<CoastState | null>(null);
  // "Try again" after the coastline couldn't be had: fetched afresh (failures are never kept).
  const [coastTry, setCoastTry] = useState(0);
  // A big area's coastline, fetched in pieces: stopped by "Stop and use the heights".
  const coastStops = useRef<AbortController | null>(null);
  const coastKey = loaded ? areaKey(loaded.area) : null;
  const coast: Coast | undefined = coastState && coastState.key === coastKey && coastState.status === "ready" ? coastState.lines ?? undefined : undefined;
  const coastPending = !!loaded && (!coastState || coastState.key !== coastKey || coastState.status === "fetching");
  // While the coastline is coming, the note counts the seconds (a big coast can take a couple of minutes).
  const [coastNow, setCoastNow] = useState(() => Date.now());
  const coastFetching = coastState?.status === "fetching";
  useEffect(() => {
    if (!coastFetching) return;
    const t = setInterval(() => setCoastNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [coastFetching]);
  // Whether the coastline fits the heights, judged once on the whole area loaded: a trim or "put together" (which cuts
  // the area down to the island) then uses the very same land, never judging it again on a smaller box.
  const coastOk = useMemo(() => (loaded && coast ? coastFits(loaded.grid, loaded.area.sw, loaded.area.width, loaded.area.height, coast) : undefined), [loaded, coast]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [puzzle, setPuzzle] = useState<IslandBuilt | null>(null);
  // What the island is made from: the area loaded, less what's trimmed off each side (the same grid when nothing is).
  // Which land is kept ("every island", a list island's own land) is decided on the whole area, so a trim through the
  // island doesn't make its cut edge "the area's edge" and drop it.
  const used = useMemo(
    () => (loaded ? trimmedIsland(loaded.area, loaded.grid, trim, { sea: spec.sea, land: spec.land, only: withRectangle(withNearby(loaded.area.only, nearby)), ...(coast ? { coast, coastOk } : {}) }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded, trim, spec.sea, spec.land, coast, coastOk, nearby, seaFill],
  );
  // The map file the heights came from, if they did: it is the map for marks (and boundaries, if it has them).
  const fileMap = loaded?.area.osm ? { name: loaded.area.name, data: loaded.area.osm, fetched: null } : null;
  // The area whose heights are loaded now: an answer from OpenStreetMap for another one is ignored.
  const loadedKey = useRef<string | null>(null);
  loadedKey.current = loaded ? areaKey(loaded.area) : null;
  const [working, setWorking] = useState(false);
  const builder = useRef(new IslandBuilder());
  // "As many pieces as will print well": the piece size is found by building a few sizes in a worker of its own.
  const [most, setMostShown] = useState(() => mostPiecesTicked("island"));
  const setMost = (on: boolean) => {
    setMostPiecesTicked("island", on);
    setMostShown(on);
  };
  const searchBuilder = useRef(new IslandBuilder());
  const [search, setSearch] = useState<{ key: string; steps: SearchStep[]; result: SearchResult | null } | null>(null);
  // The puzzle the search built at the size it found, so it isn't built again (with what it was built from).
  const found = useRef<{ specKey: string; inputs: unknown[]; puzzle: IslandBuilt } | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [explode, setExplode] = useState(0);
  // Colour bands with the usual colours to start with (the owner's wish); the bands follow the ground until changed.
  // The last island's highest ground, so the bands don't jump while a new puzzle is being made.
  const lastHigh = useRef(500);
  if (puzzle) lastHigh.current = puzzle.high;
  // The filament it's printed in: the usual colours are that line's nearest (the usual PLA: as they've always been).
  const [material, setMaterial] = usePuzzleMaterial();
  const usualBands = bandsIn(islandBands(lastHigh.current), material);
  const [colour, setColour, autoBands] = useUsualColour(usualBands, SEA_BLUE);
  useBandsFollow(colour, setColour, autoBands, usualBands);
  useMaterialFollow(colour, setColour, material, { bands: islandBands(lastHigh.current), base: USUAL_BASE, water: SEA_BLUE });
  // A preset's colours go in after the material has changed (so they aren't swapped for the new material's usual ones),
  // and count as chosen by hand: the bands no longer follow the ground.
  const [presetColour, setPresetColour] = useState<ColourSpec | null>(null);
  useEffect(() => {
    if (!presetColour) return;
    autoBands.current = [];
    setColour(presetColour);
    setPresetColour(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetColour]);
  // Put together in colour: the prime tower will be turned off in Bambu Studio, so no room is kept for it.
  const [towerOff, setTowerOff] = useState(false);
  const colourOn = colour.mode !== "plain";

  const area = areaFrom(source, islandId, ref, km, osmFile, nearby);
  const areaReady = typeof area !== "string";
  const fresh = areaReady && sameArea(loaded?.area ?? null, area);
  const areaWordsNow = typeof area === "string" ? area : areaKey(area);
  // Too big for one request for its marks: only the big lochs, fetched in pieces (getBigLochs).
  const bigArea = !!used && Math.max(used.width, used.height) > MARKS_MOST;

  const getHeights = async () => {
    if (typeof area === "string") return;
    setLoading(true);
    setError(null);
    try {
      const z = zoomFor(area.sw, area.width, area.height);
      // About a thousand samples across the longer side: narrow straits stay sea.
      const spacing = Math.max(15, Math.max(area.width, area.height) / 1000);
      const grid = await readHeights(loadTerrainTile, area.sw, area.width, area.height, spacing, z);
      // Another area: its trims start again (shares of the old area's sides would mean something else on this one).
      if (!sameArea(loaded?.area ?? null, area)) setTrim(NO_TRIM);
      setLoaded({ area, grid });
      setMap(null);
      setMarksMap(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // A nearby island ticked or unticked by hand while the heights were in may change the area (Scotland without Shetland
  // ends north of Orkney): its heights are then got again at once, as if "Get the heights" was pressed.
  const tickRefetch = useRef(false);
  useEffect(() => {
    if (!tickRefetch.current || loading) return;
    tickRefetch.current = false;
    if (areaReady && !fresh) void getHeights();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaWordsNow, fresh, loading]);

  // The coastline: from the heights' own map file when that has one, else fetched from OpenStreetMap (once per area).
  useEffect(() => {
    if (!loaded) return;
    const key = areaKey(loaded.area);
    const { osm, sw, width, height } = loaded.area;
    if (osm) {
      const lines = osm.coastline?.length ? coastOnGrid(osm.coastline) : null;
      setCoastState({ key, status: "ready", lines, from: "file" });
      return;
    }
    const cached = coastCache.get(key);
    if (cached) {
      setCoastState({ key, status: "ready", lines: cached.length ? cached : null, from: "fetched" });
      return;
    }
    // Too big for one request (all of Britain and Ireland): fetched in pieces, a few at a time, and stitched together.
    if (needsTiles(width, height)) {
      const since = Date.now();
      const tol = coastTolerance(width, height);
      setCoastState({ key, status: "fetching", since, pieces: [0, coastTiles(sw, width, height).length] });
      let gone = false;
      const stop = new AbortController();
      coastStops.current = stop;
      (async () => {
        try {
          const lines = await fetchCoastTiles(sw, width, height, {
            kept: (t) => keptCoast(tileKeepBox(t, tol), stop.signal),
            keep: (t, l) => void keepCoast(tileKeepBox(t, tol), l),
            fetch: async (t) => {
              const one = new AbortController();
              const timer = setTimeout(() => one.abort(), TILE_WAIT_MS);
              const off = () => one.abort();
              stop.signal.addEventListener("abort", off);
              try {
                return await askOverpass(tileQuery(t), "coastline", { ...browserAsk(undefined, one.signal), lanes: TILE_LANES, servers: TILE_SERVERS, attempts: TILE_ATTEMPTS, retryWait: TILE_RETRY_MS }, readCoastWays);
              } finally {
                clearTimeout(timer);
                stop.signal.removeEventListener("abort", off);
              }
            },
            progress: (done, all) => !gone && setCoastState({ key, status: "fetching", since, pieces: [done, all] }),
            signal: stop.signal,
            sleep: browserAsk(undefined, stop.signal).sleep,
          });
          coastCache.set(key, lines);
          if (!gone) setCoastState({ key, status: "ready", lines: lines.length ? lines : null, from: "fetched" });
        } catch (e) {
          if (!gone)
            setCoastState({
              key,
              status: "failed",
              message: stop.signal.aborted ? "Stopped: the coastline wasn't fetched. (The pieces already fetched are kept, so Try again carries on from there.)" : e instanceof Error ? e.message : String(e),
            });
        }
      })();
      return () => {
        gone = true;
        stop.abort();
      };
    }
    const query = coastQuery(sw, width, height);
    if (!query) {
      setCoastState({ key, status: "ready", lines: null, from: "fetched" });
      return;
    }
    const wait = coastWaitMs(width, height);
    const since = Date.now();
    setCoastState({ key, status: "fetching", since, wait });
    let gone = false;
    // The puzzle waits for the coastline: past `wait` (both servers together) it's made from the heights, and "Try
    // again" is offered. A coastline fetched before (in this browser, within a month) is used straight away.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), wait);
    const box = coastBox(sw, width, height) ?? key;
    (async () => {
      try {
        // (Nothing is kept for a box whose fetch failed, so "Try again" looks too — and finds nothing — then fetches.)
        const kept = await keptCoast(box, stop.signal);
        if (gone) return;
        if (kept) {
          coastCache.set(key, kept);
          setCoastState({ key, status: "ready", lines: kept.length ? kept : null, from: "fetched" });
          return;
        }
        const data = await askOverpass(query, "coastline", browserAsk(undefined, stop.signal, (attempt) => !gone && setCoastState({ key, status: "fetching", attempt, since, wait })));
        const lines = data.coastline?.length ? coastOnGrid(data.coastline) : [];
        coastCache.set(key, lines);
        void keepCoast(box, lines);
        if (!gone) setCoastState({ key, status: "ready", lines: lines.length ? lines : null, from: "fetched" });
      } catch (e) {
        if (!gone) setCoastState({ key, status: "failed", message: e instanceof Error ? e.message : String(e) });
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      gone = true;
      clearTimeout(timer);
      stop.abort();
    };
  }, [loaded, coastTry]);

  const getBoundaries = async () => {
    if (!loaded) return;
    setMapBusy(true);
    setMapError(null);
    try {
      // Just the part being made (the area less its trims).
      const covers = used ?? loaded.area;
      const { sw, width, height } = covers;
      const asked = areaKey(loaded.area);
      const data = await overpassMap(boundaryQuery(sw, width, height, level), "boundaries");
      if (loadedKey.current !== asked) return;
      setMap({ name: `${levelName(level)} from OpenStreetMap`, data, covers: { sw: covers.sw, width: covers.width, height: covers.height } });
    } catch (e) {
      setMap(null);
      setMapError(e instanceof Error ? e.message : String(e));
    } finally {
      setMapBusy(false);
    }
  };

  /** One request to OpenStreetMap's query service for the island's paths, rivers and lochs (and roads), on a click. */
  const getMarks = async () => {
    if (!loaded || detail === "area") return;
    if (bigArea) return getBigLochs();
    const covers = used ?? loaded.area;
    const { sw, width, height } = covers;
    const query = marksQuery(sw, width, height, detail, marks);
    if (!query) return;
    setMarksBusy(true);
    setMarksError(null);
    const asked = areaKey(loaded.area);
    try {
      const data = await overpassMap(query, "paths, lochs and roads");
      // Heights for another area were fetched meanwhile: this map is for the old one.
      if (loadedKey.current !== asked) return;
      setMarksMap({ name: "OpenStreetMap", data, fetched: { detail, choice: marks }, covers: { sw: covers.sw, width: covers.width, height: covers.height } });
    } catch (e) {
      setMarksError(e instanceof OsmError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setMarksBusy(false);
    }
  };

  /** A very big area's lochs, lakes and reservoirs (only the big ones), in pieces as its coastline is (lochTiles.ts). */
  const getBigLochs = async () => {
    if (!loaded) return;
    const { sw, width, height } = loaded.area;
    const key = areaKey(loaded.area);
    const tol = lochTolerance(width, height);
    const least = lochLeastArea(width, height);
    const perimeter = lochPerimeter(least);
    const tiles = coastTiles(sw, width, height);
    const stop = new AbortController();
    lochStops.current?.abort();
    lochStops.current = stop;
    setMarksBusy(true);
    setMarksError(null);
    setLochPieces([0, tiles.length]);
    try {
      const got = await fetchTilesOf(
        tiles,
        {
          kept: (t) => keptCoast(lochKeepBox(t, perimeter, tol), stop.signal),
          keep: (t, l) => void keepCoast(lochKeepBox(t, perimeter, tol), l),
          fetch: async (t) => {
            const one = new AbortController();
            const timer = setTimeout(() => one.abort(), TILE_WAIT_MS);
            const off = () => one.abort();
            stop.signal.addEventListener("abort", off);
            try {
              return await askOverpass(lochTileQuery(t, perimeter), "lochs", { ...browserAsk(undefined, one.signal), lanes: TILE_LANES, servers: TILE_SERVERS, attempts: TILE_ATTEMPTS, retryWait: TILE_RETRY_MS }, (status, text) => readLochTile(status, text, tol, least));
            } finally {
              clearTimeout(timer);
              stop.signal.removeEventListener("abort", off);
            }
          },
          progress: (done, all) => !stop.signal.aborted && setLochPieces([done, all]),
          signal: stop.signal,
          sleep: browserAsk(undefined, stop.signal).sleep,
        },
        "the lochs",
      );
      if (loadedKey.current !== key) return;
      setBigLochs({ key, lochs: stitchLochs(got) });
    } catch (e) {
      if (!stop.signal.aborted || loadedKey.current === key) setMarksError(stop.signal.aborted ? "Stopped: the lochs weren't fetched. (The pieces already fetched are kept, so getting them again carries on from there.)" : e instanceof Error ? e.message : String(e));
    } finally {
      if (lochStops.current === stop) {
        setMarksBusy(false);
        setLochPieces(null);
      }
    }
  };

  const chooseOsmFile = (file: File | undefined) => {
    if (!file) return;
    setOsmError(null);
    if (file.size > MAX_OSM_BYTES) {
      setOsmFile(null);
      setOsmError("That map file is too big — export a smaller area (a few kilometres across).");
      return;
    }
    file
      .text()
      .then((text) => {
        setOsmFile({ name: file.name.replace(/\.(osm|xml)$/i, "").replace(/^map$/i, "My map") || "My map", data: readOsm(text) });
        // A map file is for its marks: start with its paths and lochs pressed in.
        setDetail((d) => (d === "area" ? "water" : d));
      })
      .catch((e) => {
        setOsmFile(null);
        setOsmError(e instanceof OsmError ? e.message : "That file couldn't be read as an OpenStreetMap file.");
      });
  };

  const chooseMarksFile = (file: File | undefined) => {
    if (!file) return;
    setMarksError(null);
    file
      .text()
      .then((text) => setMarksMap({ name: file.name, data: readOsm(text), fetched: null }))
      .catch((e) => {
        setMarksMap(null);
        setMarksError(e instanceof OsmError ? e.message : "That file couldn't be read as an OpenStreetMap file.");
      });
  };

  const chooseFile = (file: File | undefined) => {
    if (!file) return;
    setMapError(null);
    file
      .text()
      .then((text) => setMap({ name: file.name, data: readOsm(text) }))
      .catch((e) => {
        setMap(null);
        setMapError(e instanceof OsmError ? e.message : "That file couldn't be read as an OpenStreetMap file.");
      });
  };

  // Boundaries fetched or read win; else the heights' own map file, when it has any.
  const fileBoundaries = useMemo(() => (fileMap && boundaryLevels(fileMap.data).length ? fileMap : null), [loaded]);
  const boundaryMap = map ?? fileBoundaries;
  const levels = useMemo(() => (boundaryMap ? boundaryLevels(boundaryMap.data) : []), [boundaryMap]);
  // The level asked for if the map has it, else its finest.
  const usedLevel = levels.some(([l]) => l === level) ? level : levels.length ? levels[levels.length - 1][0] : level;
  const cuts: IslandCuts | undefined = useMemo(() => (cutBy === "boundaries" && boundaryMap ? boundariesOnGrid(boundaryMap.data, usedLevel) : undefined), [cutBy, boundaryMap, usedLevel]);
  // Fetched for a smaller area than is being made now (a trim was taken back): fetch again to cover it all.
  const shortOf = (m: { covers?: IslandArea } | null) => !!m?.covers && !!used && !areaInside(used, m.covers);

  // The heights' own map file, else what was fetched or read for the marks.
  const marksSource = fileMap ?? marksMap;
  // What the usual rules keep from the map, then less the paths and roads clicked off on the top view.
  // A very big area (all of Scotland) takes only its big lochs, fetched in pieces (getBigLochs), unless it's from a map file.
  const bigLochsHere = !fileMap && detail !== "area" && bigLochs && loaded && bigLochs.key === areaKey(loaded.area) ? bigLochs.lochs : null;
  const mapFeatures: MapFeatures = useMemo(
    () => (bigLochsHere ? lochFeatures(bigLochsHere) : detail !== "area" && marksSource ? featuresOnGrid(marksSource.data, detail, marks, loaded?.grid) : NO_FEATURES),
    [detail, marksSource, marks, loaded, bigLochsHere],
  );
  const [dropped, setDropped] = useState<ReadonlySet<string>>(NONE_DROPPED);
  // A new area starts with everything kept (kept by the map's own way ids, so fetching the same area again keeps the choice).
  const droppedArea = loaded ? areaKey(loaded.area) : "";
  // The map's ways whose lines are on the land, as the latest puzzle knows (see landIdsAfter): only those are offered.
  const landIds = useRef<ReadonlySet<string>>(new Set<string>());
  useEffect(() => {
    setDropped(NONE_DROPPED);
    landIds.current = new Set<string>();
  }, [droppedArea]);
  const features: MapFeatures = useMemo(() => withoutDropped(mapFeatures, dropped), [mapFeatures, dropped]);

  // A preset loaded: what depends on the area (trims, nearby islands, paths left off) waits until its heights are in —
  // fetched here as if "Get the heights" was pressed; a map file has to be chosen again first.
  const [presetArea, setPresetArea] = useState<IslandPresetValues | null>(null);
  // The area the preset asked for (once it's known): changed by hand meanwhile, the preset's trims etc. are dropped.
  const presetKey = useRef<string | null>(null);
  // From a map file: the file open when the preset was loaded (it waits for one chosen afresh).
  const presetFile = useRef<unknown>(null);
  const askedFor = useRef<IslandPresetValues | null>(null);
  const areaWords = typeof area === "string" ? area : areaKey(area);
  useEffect(() => {
    const p = presetArea;
    if (!p) return;
    // The source was changed by hand since: the preset's area is no longer wanted.
    if (p.source !== source) return setPresetArea(null);
    if (p.source === "osm" && osmFile === presetFile.current) return;
    // Another area chosen by hand since (a map file's is known only once it's chosen again): not the preset's any more.
    if (typeof area !== "string") {
      if (presetKey.current === null) presetKey.current = areaWords;
      else if (presetKey.current !== areaWords && p.source !== "osm") return setPresetArea(null);
    }
    // Heights still coming for an area asked for before: they would replace these (and reset the trims), so wait.
    if (fresh && loaded && !loading) {
      setTrim(p.trim);
      setNearby(p.nearby.length ? new Set(p.nearby) : NO_NEARBY);
      setDropped(p.dropped.length ? new Set(p.dropped) : NONE_DROPPED);
      setPresetArea(null);
      return;
    }
    if (p.source === "osm" || typeof area === "string" || loading || askedFor.current === p) return;
    askedFor.current = p;
    void getHeights();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetArea, source, areaWords, fresh, loaded, loading, osmFile]);
  const presetNow = (): IslandPresetValues => ({
    source,
    islandId,
    ref,
    km,
    trim,
    cutBy,
    level,
    most,
    scale: spec.scale,
    piece: spec.piece,
    base: spec.base,
    relief: spec.relief,
    fit: spec.fit,
    seed: spec.seed,
    sea: spec.sea,
    land: spec.land,
    inPlace: !!spec.inPlace,
    seaOn,
    seaMm,
    ...(seaFill ? { seaFill: true } : {}),
    ...(flush ? { seaTop } : {}),
    ...(stepOn ? { seaStep } : {}),
    baseRoom,
    ...(typed.name !== undefined ? { baseName: typed.name } : {}),
    ...(typed.details !== undefined ? { baseDetails: typed.details } : {}),
    nearby: [...nearby],
    nearbyOff: [...nearbyAtFirst(ISLANDS.find((i) => i.id === islandId)?.only)].filter((id) => !nearby.has(id)),
    detail,
    marks,
    dropped: [...dropped],
    towerOff,
    material,
    colour: colourToKeep(colour),
  });
  const loadPreset = (v: IslandPresetValues): string | void => {
    setSource(v.source);
    setIslandId(v.islandId);
    // Set now, not once the heights are in: a nearby island left out may change the area (Scotland without Shetland).
    setNearby(v.nearby.length ? new Set(v.nearby) : NO_NEARBY);
    setRef(v.ref);
    setKm(v.km);
    setCutBy(v.cutBy);
    setLevel(v.level);
    setMost(v.most);
    setSpec((s) => ({ ...s, scale: v.cutBy === "one" || v.inPlace ? Math.min(v.scale, 1) : v.scale, piece: v.piece, base: v.base, relief: v.relief, fit: v.fit, seed: v.seed, sea: v.sea, land: v.land, inPlace: v.inPlace }));
    setSeaOn(v.seaOn);
    setSeaMm(v.seaMm);
    setSeaFill(!!v.seaFill);
    setFlush(v.seaTop !== undefined);
    if (v.seaTop !== undefined) setSeaTop(v.seaTop);
    setStepOn(v.seaStep !== undefined);
    if (v.seaStep !== undefined) setSeaStep(v.seaStep);
    if (v.baseRoom !== undefined) setBaseRoom(v.baseRoom);
    // The base's words, for the place the preset is of (none kept: the suggestions).
    const words: BaseTyped = { ...(v.baseName !== undefined ? { name: v.baseName } : {}), ...(v.baseDetails !== undefined ? { details: v.baseDetails } : {}) };
    const key = wordsKeyOf(v.source, v.islandId, v.ref, v.km, osmFile?.name);
    if (words.name !== undefined || words.details !== undefined) typedWords.set(key, words);
    else typedWords.delete(key);
    if (key === wordsKey) setTyped(words);
    setDetail(v.detail);
    setMarks(v.marks);
    setTowerOff(v.towerOff);
    setMaterial(v.material);
    setExplode(0);
    if (v.colour) setPresetColour(v.colour);
    askedFor.current = null;
    presetKey.current = null;
    presetFile.current = osmFile;
    setPresetArea(v);
    if (v.source === "island" && v.gone) return "The island it was saved with isn't in the list any more, so another is chosen — pick the island you want.";
    if (v.source === "osm") return "It was made from a map file: choose the file again and press Get the heights — the trims and the paths you left off come back then.";
  };
  // Fetched for less than is asked for now ("Everything" needs the roads, rivers and every path need fetching too).
  const fetchedTooLittle = !fileMap && detail !== "area" && !!marksMap?.fetched && (!fetchCovers(marksMap.fetched, detail, marks) || shortOf(marksMap));
  const needsFetch = detail !== "area" && (bigArea ? !bigLochsHere : !marksMap || fetchedTooLittle);
  const canFetch = !!used && fresh && Math.max(used.width, used.height) <= MARKS_MOST;

  // Put together, the island is sized on Bambu Studio's own bed (it centres the file there) and keeps out of the printer's
  // no-print corner (and, on the H2D, of what only the other nozzle reaches); in several filaments it leaves a spot for the
  // prime tower.
  const printerInfo = printerOf(printer.printer);
  // In one piece the island is always printed where it sits (the land filling the bed), as one plate.
  const putTogether = !!spec.inPlace || onePiece;
  const placeBed: [number, number, number] = putTogether ? (printerInfo?.slicerBed ?? bed) : bed;
  const keepOut: BedRect[] = [...(printerInfo?.bedExclude ?? []), ...(printerInfo?.oneNozzleOnly ?? [])];
  const only = withRectangle(withNearby(loaded?.area.only, nearby));
  const hasSea = seaFill || (seaOn && seaMm > 0);
  const layersNow = lochLayers(colourOn, colour, features, hasSea);
  // Flush in a base board: the sea's top on the print layer nearest the board's thickness, the base raised to stand above it.
  // With no sea, the land at sea level (the base) is that high instead, so the frame comes up to the coast.
  const flushTop = flush ? seaTopOn(seaTop, layersNow.printLayer) : null;
  const fullSpec: IslandSpec = {
    ...(putTogether ? { ...spec, inPlace: true, bed: placeBed, keepOut, tower: colourOn && !towerOff } : { ...spec, bed }),
    ...(onePiece ? { onePiece: true, scale: Math.min(spec.scale, 1) } : {}),
    // Trimmed: the land was already chosen on the whole area (trimmedIsland), so build all that's left.
    // (Its sea lochs still stay sea: `only` with no keep points.)
    ...(used?.decided ? { land: "all" as const, ...(only?.sea ? { only: { keep: [], sea: only.sea } } : {}) } : only ? { only } : {}),
    // Lochs' flat tops on the colour panel's layers (only with water, so other layer changes don't rebuild).
    ...layersNow,
    ...(seaFill ? { seaFill: true } : seaOn && seaMm > 0 ? { seaMargin: seaMm } : {}),
    ...(hasSea && stepOn ? { seaStep } : {}),
    // In a base: flush, the base is the sea's height (the land at 0 m level with it); with a step, that much above it.
    ...(flushTop !== null
      ? hasSea
        ? { seaTop, base: stepOn ? Math.max(spec.base, baseForSeaTop(seaTop, layersNow.printLayer, seaStep)) : baseForSeaTop(seaTop, layersNow.printLayer) }
        : { base: baseForSeaTop(seaTop, layersNow.printLayer) }
      : {}),
  };
  const problems = islandChecks(fullSpec);
  const specKey = JSON.stringify(fullSpec);
  const autoPieces = most && cutBy === "pieces";
  // Everything but the piece size: what the search for the smallest pieces is for.
  const { piece: _piece, ...specButPiece } = fullSpec;
  void _piece;
  const searchKey = JSON.stringify(specButPiece);
  useEffect(() => {
    if (!autoPieces || !loaded || !used || coastPending || islandChecks({ ...fullSpec, piece: ISLAND_FLOOR }).length) {
      searchBuilder.current.stop();
      setSearch(null);
      return;
    }
    let stopped = false;
    const inputs: unknown[] = [used, cuts, features, coast, coastOk];
    // Only the best puzzle so far is kept (every size tried, each a full set of meshes, filled the tab's memory).
    let kept: { size: number; pieces: number; puzzle: IslandBuilt } | null = null;
    setSearch({ key: searchKey, steps: [], result: null });
    const timer = setTimeout(() => {
      mostPiecesSize({
        start: ISLAND_START,
        floor: ISLAND_FLOOR,
        top: 150,
        coarse: ISLAND_COARSE,
        step: ISLAND_STEP,
        stopped: () => stopped,
        onStep: (steps) => !stopped && setSearch({ key: searchKey, steps, result: null }),
        test: (piece) =>
          new Promise<CountedVerdict>((resolve) => {
            searchBuilder.current.build(
              { grid: used.grid, sw: used.sw, width: used.width, height: used.height, spec: { ...fullSpec, piece }, cuts, features, ...(coast ? { coast, ...(coastOk !== undefined ? { coastOk } : {}) } : {}) },
              (reply) => {
                // Too slow or too big for the browser depends on the size; anything else (no land, say) doesn't.
                if ("error" in reply) resolve(/took too long|part-way/.test(reply.error) ? { ok: false, why: "smaller pieces couldn't be made in time", pieces: 0 } : { ok: false, why: reply.error, pieces: 0, final: true });
                else {
                  const verdict: CountedVerdict = { ...islandPrintsWell(reply.puzzle), pieces: reply.puzzle.pieces.length };
                  if (beatsKept(kept, piece, verdict)) kept = { size: piece, pieces: verdict.pieces, puzzle: reply.puzzle };
                  resolve(verdict);
                }
              },
            );
          }),
      })
        .then((result) => {
          if (stopped) return;
          // Done: the search's worker (and what it holds) goes.
          searchBuilder.current.stop();
          if (result.size !== null) {
            const best: { size: number; puzzle: IslandBuilt } | null = kept;
            if (best && best.size === result.size) found.current = { specKey: JSON.stringify({ ...fullSpec, piece: result.size }), inputs, puzzle: best.puzzle };
            set("piece", result.size);
          }
          kept = null;
          setSearch({ key: searchKey, steps: result.steps, result });
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      stopped = true;
      clearTimeout(timer);
      searchBuilder.current.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPieces, loaded, used, searchKey, cuts, features, coast, coastOk, coastPending]);
  useEffect(() => {
    if (autoPieces && loaded && !problems.length && !coastPending) {
      // Ticked: the puzzle shown is the one the search found (never built twice); until then, nothing.
      const f = found.current;
      const inputs: unknown[] = [used, cuts, features, coast, coastOk];
      if (f && f.specKey === specKey && f.inputs.every((x, i) => x === inputs[i])) {
        builder.current.stop();
        landIds.current = landIdsAfter(landIds.current, idsOf(f.puzzle.marks.lines), dropped);
        setPuzzle(f.puzzle);
        setBuildError(null);
        setWorking(false);
        return;
      }
      if (!search || search.key !== searchKey || !search.result || search.result.size === null) {
        builder.current.stop();
        setPuzzle(null);
        setWorking(!search?.result);
        return;
      }
    }
    if (!loaded || problems.length || coastPending) {
      // A build still running for the old settings mustn't show its puzzle beside the problem.
      builder.current.stop();
      setPuzzle(null);
      setWorking(coastPending && !problems.length);
      return;
    }
    setWorking(true);
    const askedDropped = dropped;
    const timer = setTimeout(() => {
      if (!used) return;
      builder.current.build({ grid: used.grid, sw: used.sw, width: used.width, height: used.height, spec: fullSpec, cuts, features, ...(coast ? { coast, ...(coastOk !== undefined ? { coastOk } : {}) } : {}) }, (reply) => {
        if ("error" in reply) {
          setPuzzle(null);
          setBuildError(reply.error);
        } else {
          landIds.current = landIdsAfter(landIds.current, idsOf(reply.puzzle.marks.lines), askedDropped);
          setPuzzle(reply.puzzle);
          setBuildError(null);
        }
        setWorking(false);
      });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, used, specKey, cuts, features, coast, coastOk, coastPending, autoPieces, search]);

  // Stop the builders when the window closes.
  useEffect(
    () => () => {
      builder.current.stop();
      searchBuilder.current.stop();
    },
    [],
  );

  // Colour bands: pieces at different heights get plates of their own, so a plate changes colour on the same layers.
  const byLevel = colourOn && colour.mode === "bands";
  const inPlace = putTogether;
  // Put together: one plate, every piece where it sits in the finished puzzle (it must fit the bed less its margins).
  // The finished puzzle's outside size, as it's put together (mm): what a base board's window is cut to.
  // Not a rectangle of sea: the window follows the puzzle's own outline (the coast, or the border of sea's edge), and the
  // size is that outline's box.
  const shape = !fullSpec.seaFill && puzzle?.footprint?.length ? puzzle.footprint : null;
  const shapeBox = shape ? loopsBox(shape) : null;
  const finished: [number, number] = shapeBox ? [shapeBox[2] - shapeBox[0], shapeBox[3] - shapeBox[1]] : puzzle ? [puzzle.width, puzzle.height] : [0, 0];
  // The base's window: the puzzle pushed together (as the pieces close up when the base stands on a stand), with a little
  // room round it. JuraCUT cuts the window exactly to it.
  const { base: baseShape, working: baseWorking } = useBaseOutline(puzzle?.cells, baseRoom, !!shape);
  const baseBuilt = baseShape && shape ? (baseShape.built ?? null) : null;
  const pushedShape = shape && baseShape?.pushed?.length ? baseShape.pushed : null;
  const pushedBox = pushedShape ? loopsBox(pushedShape) : null;
  const pushed: [number, number] | null = baseShape ? [baseShape.pushedWidth, baseShape.pushedHeight] : null;
  const atOrigin = (rings: [number, number][][], box: [number, number, number, number]) =>
    rings.map((r) => r.map(([x, y]): [number, number] => [Math.round((x - box[0]) * 1000) / 1000, Math.round((y - box[1]) * 1000) / 1000]));
  // In one piece there are no gaps to close: the window is the model's own outline.
  const oneModel = !puzzle?.cells;
  // The words engraved on the base: suggested from the map (a list isle: its card), each box typed over as wanted.
  const wordsKey = wordsKeyOf(source, islandId, ref, km, osmFile?.name);
  const [typed, setTyped] = useState<BaseTyped>(() => typedWords.get(wordsKey) ?? {});
  useEffect(() => setTyped(typedWords.get(wordsKey) ?? {}), [wordsKey]);
  const typeWords = (w: BaseTyped) => {
    const next: BaseTyped = { ...typed, ...w };
    typedWords.set(wordsKey, next);
    setTyped(next);
  };
  const suggestAgain = () => {
    typedWords.delete(wordsKey);
    setTyped({});
  };
  // Names for an area round a grid reference (summits, places, lochs): fetched once per area; a map file has its own.
  const [namesTick, setNamesTick] = useState(0);
  const namesArea = source === "ref" && loaded && puzzle ? loaded.area : null;
  const namesKey = namesArea ? areaKey(namesArea) : "";
  useEffect(() => {
    if (!namesArea || fetchedNames.has(namesKey)) return;
    const query = baseNamesQuery(namesArea.sw, namesArea.width, namesArea.height);
    if (!query) return;
    fetchedNames.set(namesKey, "asking");
    setNamesTick((t) => t + 1);
    overpassMap(query, "names")
      .then((d) => fetchedNames.set(namesKey, namesFromMap(d)))
      .catch(() => fetchedNames.set(namesKey, "failed"))
      .finally(() => setNamesTick((t) => t + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namesKey]);
  const namesFetched = namesKey ? fetchedNames.get(namesKey) : undefined;
  const baseChoices = useMemo(() => {
    if (!puzzle) return [];
    const o = puzzle.origin ?? used?.sw ?? loaded?.area.sw ?? { e: 0, n: 0 };
    const box = { sw: o, width: puzzle.width / puzzle.k, height: puzzle.height / puzzle.k, high: puzzle.high };
    if (source === "island") {
      const isl = ISLANDS.find((i) => i.id === islandId);
      return [listIsleWords(isl?.title ?? isl?.name ?? loaded?.area.name ?? "Island", islandId, baseWordsChoices(box, NO_NAMES)[0].details)];
    }
    const fetched = namesFetched && typeof namesFetched === "object" ? namesFetched : NO_NAMES;
    return baseWordsChoices(box, joinNames(namesFromMap(marksSource?.data), fetched));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzle, source, islandId, marksSource, loaded, namesFetched, namesTick]);
  const baseFirst = baseChoices[0];
  const baseName = typed.name ?? baseFirst?.name ?? "";
  const baseDetailsLine = typed.details ?? baseFirst?.details ?? "";
  const namesNote =
    source !== "ref"
      ? ""
      : namesFetched === "asking"
        ? "Looking up names on the map for the suggestions…"
        : namesFetched === "failed"
          ? "Names couldn't be fetched from OpenStreetMap just now, so the suggestions use only the summits JuraCAD knows."
          : namesArea && !baseNamesQuery(namesArea.sw, namesArea.width, namesArea.height)
            ? "The area is too big to look up names on the map: the suggestions use only the summits JuraCAD knows."
            : "";
  const makeBase = () => {
    if (!puzzle || (!oneModel && !baseShape)) return;
    // As built and pushed together, both with the room round them (so the pushed size is never bigger).
    const builtBox = baseBuilt ? loopsBox(baseBuilt) : null;
    const windows = baseBuilt && builtBox ? atOrigin(baseBuilt, builtBox) : oneModel && shape && shapeBox ? atOrigin(shape, shapeBox) : null;
    const edited = (["name", "details"] as const).filter((k) => typed[k] !== undefined && typed[k]!.trim() !== baseFirst?.[k]);
    void sendPuzzleBase({
      width: baseShape ? baseShape.width : Math.round(finished[0] * 100) / 100,
      height: baseShape ? baseShape.height : Math.round(finished[1] * 100) / 100,
      ...(flushTop !== null ? { seaTop: flushTop } : {}),
      ...(windows ? { windows } : {}),
      ...(baseShape
        ? { pushed: { width: baseShape.pushedWidth, height: baseShape.pushedHeight, ...(pushedShape && pushedBox ? { windows: atOrigin(pushedShape, pushedBox) } : {}) } }
        : {}),
      name: baseName.trim() || "Island",
      details: baseDetailsLine.trim(),
      ...(edited.length ? { edited } : {}),
      ...(source === "island" ? { islandId } : {}),
    });
  };
  const placed = useMemo(() => (puzzle && inPlace ? platesInPlace(puzzle.pieces, placeBed, puzzle.room) : null), [puzzle, placeBed[0], placeBed[1], placeBed[2], inPlace]);
  const plates = useMemo(
    () => (!puzzle ? [] : placed ? (placed.fits ? placed.plates : []) : (byLevel ? platesByLevel : platesFor)(puzzle.pieces, bed)),
    [puzzle, placed, bed[0], bed[1], bed[2], byLevel],
  );
  const settings = inPlace ? IN_PLACE_SETTINGS : undefined;
  // Where the prime tower goes, in plain words (Bambu Studio's tower can be dragged, not typed in).
  const towerAt = puzzle?.tower?.at ?? null;
  const where = towerAt ? towerWhere(towerAt, placeBed) : null;
  const towerText = towerOff
    ? " Turn the prime tower off in Bambu Studio (Others › Prime tower) before slicing."
    : !where
      ? ""
      : where.usual
        ? " For several filaments Bambu Studio adds a prime tower. It should already sit in the free space at the back left; if it lands on the island, drag it into that free space."
        : ` For several filaments Bambu Studio adds a prime tower at the back left, which is on the island here: drag it to the free space ${where.words} of the bed.`;
  // Offered when room for the tower would cost the island size (or there's no room at all).
  const offerTowerOff = inPlace && colourOn && (towerOff || !!puzzle?.tower?.shrunk || (!!puzzle?.tower && !puzzle.tower.at));
  // In one piece it's printed where it sits, which can't go past 100%.
  const chooseOnePiece = () => {
    setCutBy("one");
    setSpec((s) => ({ ...s, scale: Math.min(s.scale, 1) }));
    setExplode(0);
  };
  const chooseInPlace = (on: boolean) => {
    setSpec((s) => ({ ...s, inPlace: on, scale: on ? Math.min(s.scale, 1) : s.scale }));
    if (on) setExplode(0);
  };
  const fileName = safeFileName(`${loaded?.area.name ?? "Island"} puzzle`, "Island puzzle");
  // How ground heights sit in the puzzle (base + height × relief / highest), and the map over it, for colouring.
  const scaleKey = puzzle ? [fullSpec.base, spec.relief, puzzle.high].join(",") : "";
  const scale: HeightScale | null = useMemo(() => (puzzle ? { z0: fullSpec.base, h0: 0, mmPerM: spec.relief / Math.max(puzzle.high, 1) } : null), [scaleKey]);
  const puzzleMap = useMemo(() => (puzzle && loaded ? mapOnPuzzle(withSea(featuresForIsland(features, puzzle.k).features, puzzle.sea), (puzzle.origin ?? used?.sw ?? loaded.area.sw).e, (puzzle.origin ?? used?.sw ?? loaded.area.sw).n, puzzle.k) : NO_MAP), [puzzle, features]);
  const mapSize: [number, number] = puzzle ? [puzzle.width, puzzle.height] : [1, 1];
  const paintMap = useMemo(() => mapRaster(puzzleMap, mapSize[0], mapSize[1]), [puzzleMap]);
  const { coloured, working: colouring, error: colourError } = useColoured(colourOn ? puzzle?.pieces ?? null : null, colour, scale, puzzleMap, mapSize, paintMap);
  const set = <K extends keyof typeof spec>(key: K, value: (typeof spec)[K]) => setSpec((s) => ({ ...s, [key]: value }));
  const numberBox = (value: number, onChange: (v: number) => void, step: number, min: number, max: number, unit: string, disabled = false) => (
    <span className="mountain-number">
      <input type="number" value={value} step={step} min={min} max={max} disabled={disabled} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && onChange(e.target.valueAsNumber)} />
      <span className="muted">{unit}</span>
    </span>
  );
  const named = puzzle?.pieces.filter((p) => p.region).length ?? 0;
  // Plain, with a border of sea: the sea's top drawn blue in the 3D view.
  const plainPaint = useMemo(() => (!colourOn && puzzle?.seaLevel !== undefined ? puzzle.pieces.map((p) => seaPreview(p.bodies, puzzle.seaLevel!)) : null), [puzzle, colourOn]);
  const nearbyIslands = typeof area !== "string" ? (area.only?.nearby ?? []) : [];

  return (
    <Modal title="Island puzzle" onClose={close} width={1280}>
      <div className="mountain-layout">
        <div className="mountain-side">
          <PuzzlePresets window="island" current={presetNow} apply={loadPreset} />
          <h3 className="library-heading">1. The island</h3>
          <div className="mountain-choices" role="radiogroup" aria-label="Which island">
            <label>
              <input type="radio" name="island-source" checked={source === "island"} onChange={() => setSource("island")} /> An island from the list
            </label>
            <label>
              <input type="radio" name="island-source" checked={source === "ref"} onChange={() => setSource("ref")} /> Round a grid reference
            </label>
            <label>
              <input type="radio" name="island-source" checked={source === "osm"} onChange={() => setSource("osm")} /> An OpenStreetMap file
            </label>
          </div>
          {source === "osm" ? (
            <>
              <label className="mountain-row">
                <span>Map file</span>
                <input type="file" accept=".osm,.xml,application/xml,text/xml" onChange={(e) => chooseOsmFile(e.target.files?.[0])} />
              </label>
              <p className="muted small">
                On openstreetmap.org, zoom to the island, press <strong>Export</strong> and save the .osm file. The puzzle covers the area the file
                covers; the heights still come from the height data, and the map's paths, lochs and roads (and any boundaries in it) are used from the
                file. Trim the edges below once the heights are in. A map of part of the mainland? Choose “All the land in the area”.
              </p>
              {osmError && <p className="error-text small">{osmError}</p>}
            </>
          ) : source === "island" ? (
            <label className="mountain-row">
              <span>Island</span>
              <select value={islandId} onChange={(e) => chooseIsland(e.target.value)}>
                {ISLANDS.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <label className="mountain-row">
                <span>Middle at</span>
                <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="NR 95 36" />
              </label>
              <div className="mountain-row">
                <span>Area</span>
                <span>
                  {numberBox(km[0], (v) => setKm([v, km[1]]), 1, 0.2, 1300, "km west to east")} {numberBox(km[1], (v) => setKm([km[0], v]), 1, 0.2, 1300, "km south to north")}
                </span>
              </div>
              <p className="muted small">Leave sea all round the island; land running off the edge (the mainland) can be left out.</p>
            </>
          )}
          {typeof area !== "string" && area.only?.keep.length ? (
            <p className="muted small">
              {seaFill
                ? `In a rectangle of sea every island in the area is kept with ${area.name}: only the mainland, other land running off the edge, and the islands unticked below are printed as sea.`
                : `Only ${area.name} itself is used. Other land in the area is left out, and any land the height data wrongly joins on (at a bridge or narrow strait) is cut away.`}
            </p>
          ) : (
            <div className="mountain-row">
              <span>Land</span>
              <select value={spec.land} onChange={(e) => set("land", e.target.value as IslandLand)}>
                <option value="islands">Every island (not the mainland)</option>
                <option value="biggest">Just the biggest island</option>
                <option value="all">All the land in the area</option>
              </select>
            </div>
          )}
          {nearbyIslands.length > 0 && (
            <fieldset className="mountain-choices island-nearby">
              <legend className="small">{typeof area !== "string" && !area.only?.keep.length ? "Include" : "Include nearby small islands"}</legend>
              {nearbyIslands.map((n) => (
                <label key={n.id} className="mountain-check">
                  <input
                    type="checkbox"
                    checked={nearby.has(n.id)}
                    onChange={(e) => {
                      const next = new Set(nearby);
                      if (e.target.checked) next.add(n.id);
                      else next.delete(n.id);
                      // Its area changes with this tick (Shetland left out of Scotland): the heights are got again.
                      const isl = source === "island" ? ISLANDS.find((i) => i.id === islandId) : undefined;
                      if (fresh && isl) {
                        const [a, b] = [placeArea(isl, nearby), placeArea(isl, next)];
                        if (a.sw.e !== b.sw.e || a.sw.n !== b.sw.n || a.width !== b.width || a.height !== b.height) tickRefetch.current = true;
                      }
                      setNearby(next);
                    }}
                  />{" "}
                  {n.name}
                </label>
              ))}
              {nearbyIslands.some((n) => n.edges) && <p className="muted small">Left out, the area ends nearer the rest, so it prints bigger.</p>}
              <p className="muted small">
                {seaFill
                  ? "In the rectangle of sea, everything left out is printed as sea."
                  : seaOn
                    ? "With the border of sea, sea between them and the island is printed too, so they join the puzzle."
                    : "Without the border of sea, each prints as loose pieces of its own."}
              </p>
            </fieldset>
          )}
          {typeof area === "string" ? (
            <p className="error-text small">{area}</p>
          ) : (
            <button className="primary-button mountain-fetch" onClick={getHeights} disabled={loading || fresh}>
              {loading ? "Getting heights…" : fresh ? "Heights ready" : "Get the heights"}
            </button>
          )}
          {error && <p className="error-text small">{error}</p>}
          {loaded && !fresh && areaReady && <p className="muted small">The area has changed — get the heights again to use it.</p>}
          {loaded && (
            <>
              <TrimSliders trim={trim} setTrim={setTrim} size={[loaded.area.width, loaded.area.height]} unit={(v) => formatDistance(v)} />
              <AreaView grid={loaded.grid} area={loaded.area} used={used} sea={spec.sea} trimmed={!noTrim(trim)} />
              <p className="muted small">
                {coastPending
                  ? coastFetchingNote(coastState, coastNow)
                  : coastState?.status === "failed"
                    ? `${coastState.message} For now the heights decide where the sea is (narrow sea lochs may come out filled in). `
                    : !coast
                      ? "No coastline here on OpenStreetMap, so the heights decide where the sea is."
                      : coastOk === false
                        ? COAST_UNUSED
                        : working || !puzzle
                        ? `Coastline from OpenStreetMap${coastState?.status === "ready" && coastState.from === "file" ? " (your map file)" : ""}${working ? ": the puzzle is being made with it…" : "."}`
                        : puzzle.coastline
                          ? `Coastline from OpenStreetMap${coastState?.status === "ready" && coastState.from === "file" ? " (your map file)" : ""}: it decides where the sea is, so sea lochs and narrow straits stay open${spec.inPlace ? " — printed put together too" : ""}.`
                          : COAST_UNUSED}
                {coastState?.status === "failed" && (
                  <button type="button" className="link-button" onClick={() => setCoastTry((n) => n + 1)}>
                    Try again
                  </button>
                )}
                {coastState?.status === "fetching" && coastState.pieces && coastState.key === coastKey && (
                  <button type="button" className="link-button" onClick={() => coastStops.current?.abort()}>
                    Stop and use the heights
                  </button>
                )}
              </p>
            </>
          )}

          <h3 className="library-heading">2. Pieces</h3>
          <div className="mountain-choices" role="radiogroup" aria-label="How it's cut">
            <label>
              <input type="radio" name="island-cut" checked={cutBy === "pieces"} onChange={() => setCutBy("pieces")} /> Into pieces of about{" "}
              {numberBox(spec.piece, (v) => set("piece", v), 5, ISLAND_FLOOR, 150, "mm", autoPieces || onePiece)}
            </label>
            <label>
              <input type="radio" name="island-cut" checked={cutBy === "boundaries"} onChange={() => setCutBy("boundaries")} /> Along real boundaries
            </label>
            <label>
              <input type="radio" name="island-cut" checked={onePiece} onChange={() => chooseOnePiece()} /> In one piece (a solid model, not a puzzle)
            </label>
          </div>
          {onePiece && (
            <p className="muted small">
              The island prints as one solid model — no cuts, no dovetails. Any other islands kept print as pieces of their own, where they sit beside it.
            </p>
          )}
          {cutBy === "pieces" && (
            <>
              <label className="mountain-check">
                <input type="checkbox" checked={most} onChange={(e) => setMost(e.target.checked)} /> As many pieces as will print well
              </label>
              {autoPieces && <MostPiecesNote search={search} noun="Pieces" pieces={puzzle?.pieces.length ?? null} floorWords={`${ISLAND_FLOOR} mm is the smallest piece size this window makes`} looking="Finding the piece size that gives the most pieces that print well…" foundWords="most pieces that print well" />}
            </>
          )}
          {cutBy === "boundaries" && (
            <>
              <label className="mountain-row">
                <span>Boundaries</span>
                <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
                  {BOUNDARY_LEVELS.map(([l, label]) => (
                    <option key={l} value={l}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="text-button mountain-fetch" onClick={getBoundaries} disabled={!loaded || !fresh || mapBusy}>
                {mapBusy ? "Getting boundaries…" : "Get the boundaries from OpenStreetMap"}
              </button>
              <label className="mountain-row">
                <span>Or a map file</span>
                <input type="file" accept=".osm,.xml,application/xml,text/xml" onChange={(e) => chooseFile(e.target.files?.[0])} />
              </label>
              {!loaded && <p className="muted small">Get the heights first.</p>}
              {mapError && <p className="error-text small">{mapError}</p>}
              {boundaryMap && (
                <p className="muted small">
                  {levels.length
                    ? `${boundaryMap.name}: ${levels.map(([l, n]) => `${levelName(l).toLowerCase()} (${n} lines)`).join(", ")}.${usedLevel !== level ? ` Using ${levelName(usedLevel).toLowerCase()}.` : ""}`
                    : `${boundaryMap.name} has no boundaries in it — try another level.`}
                  {shortOf(map) ? " They were fetched for a smaller area than you're making now — get them again to cover it all." : ""}
                </p>
              )}
            </>
          )}

          <h3 className="library-heading">3. From the map</h3>
          <label className="mountain-row">
            <span>From the map</span>
            <select value={detail} onChange={(e) => setDetail(e.target.value as OsmDetail)}>
              {DETAILS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {detail !== "area" && fileMap && (
            <>
              <MarkChoices choice={marks} onChange={setMarks} roads={detail === "all"} />
              <p className="muted small">
                From your map file, {fileMap.name}: {featureSummary(features)}.{puzzle?.marks.tooSmall ? ` ${puzzle.marks.tooSmall} too small to show at this scale are left off.` : ""} Paths
                {detail === "all" ? " and roads" : ""} become thin, shallow grooves in the ground, lochs flat water{detail === "all" ? ", buildings small blocks" : ""}. Marks stop at
                the coast and at the trimmed edges.
              </p>
            </>
          )}
          {detail !== "area" && !fileMap && (
            <>
              <MarkChoices choice={marks} onChange={setMarks} roads={detail === "all"} />
              {bigArea && fresh ? (
                <>
                  <button className="text-button mountain-fetch" onClick={getMarks} disabled={marksBusy}>
                    {marksBusy ? (lochPieces ? `Getting the lochs: ${lochPieces[0]} of ${lochPieces[1]} pieces…` : "Getting the lochs…") : needsFetch ? "Get the lochs from OpenStreetMap" : "Get the lochs again"}
                  </button>
                  {marksBusy && (
                    <button className="text-button" onClick={() => lochStops.current?.abort()}>
                      Stop
                    </button>
                  )}
                  <p className="muted small">
                    An area this big gets only its lochs, lakes and reservoirs from OpenStreetMap — the big ones, at least {LEAST_BIG_LOCH} mm² on the puzzle
                    {puzzle ? ` (${formatArea(LEAST_BIG_LOCH / (puzzle.k * puzzle.k))} on the ground)` : ""} — fetched in pieces, each kept in this browser for next time; paths and roads would be far too many.
                    Sea lochs come with the coastline.{bigLochsHere ? ` ${bigLochsHere.length} lochs fetched.` : ""}
                  </p>
                </>
              ) : canFetch || !loaded ? (
                <button className="text-button mountain-fetch" onClick={getMarks} disabled={!loaded || !fresh || marksBusy}>
                  {marksBusy ? "Getting the map…" : needsFetch ? "Get them from OpenStreetMap" : "Get them again from OpenStreetMap"}
                </button>
              ) : (
                <p className="muted small">This area is too big to fetch from OpenStreetMap — use a map file (an Export from openstreetmap.org) instead.</p>
              )}
              <label className="mountain-row">
                <span>Or a map file</span>
                <input type="file" accept=".osm,.xml,application/xml,text/xml" onChange={(e) => chooseMarksFile(e.target.files?.[0])} />
              </label>
              {!loaded && <p className="muted small">Get the heights first.</p>}
              {marksError && <p className="error-text small">{marksError}</p>}
              <p className="muted small">
                Paths{detail === "all" ? " and roads" : ""} become thin, shallow grooves in the ground, lochs flat water{detail === "all" ? ", buildings small blocks (buildings only from a map file — fetched, a town would be too much)" : ""}. Marks stop at the coast; grooves are kept shallow on the dovetails and narrow strips so nothing gets weak.
              </p>
              {marksMap && (
                <p className="muted small">
                  {marksMap.name}: {featureSummary(features)}.{puzzle?.marks.tooSmall ? ` ${puzzle.marks.tooSmall} too small to show at this scale are left off.` : ""}
                  {fetchedTooLittle ? (shortOf(marksMap) ? " They were fetched for a smaller area than you're making now — get them again to cover it all." : " Get them again for what you've added.") : ""}
                </p>
              )}
            </>
          )}

          <h3 className="library-heading">4. Size</h3>
          <label className="mountain-row">
            <span>Printer</span>
            <select value={printer.printer} onChange={(e) => setPrinter(savePrinter({ printer: e.target.value }))} title="Also changes the printer in the 3D print panel">
              {PRINTERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {printer.printer === CUSTOM_PRINTER && <option value={CUSTOM_PRINTER}>My own size</option>}
            </select>
          </label>
          {!onePiece && (
          <label className="mountain-row">
            <span>Print</span>
            <span>
              <input type="checkbox" checked={inPlace} onChange={(e) => chooseInPlace(e.target.checked)} /> Print it put together (in place)
            </span>
          </label>
          )}
          <p className="muted small">
            {onePiece
              ? "The island prints on one plate, as big as the bed allows."
              : inPlace
              ? `The whole island prints on one plate with every piece where it sits in the finished puzzle, so it can be as big as the bed. The gap between pieces is what keeps them apart — nothing is printed there. At a fit gap of ${IN_PLACE_FIT} mm the narrowest gap between pieces comes out about 0.3 mm, the room print-in-place parts need with a 0.4 mm nozzle. Print a small test first.`
              : "Pieces are laid out apart on as many plates as they need. Tick this to print the island put together on one plate instead."}
          </p>
          <div className="mountain-row">
            <span>Scale</span>
            <span>
              {numberBox(Math.round(spec.scale * 100), (v) => set("scale", v / 100), 10, 20, inPlace ? 100 : 1000, "%")}
              <span className="muted small">
                {inPlace
                  ? ` 100% = the island fills the bed (${placeBed[0]} × ${placeBed[1]} mm, less 5 mm round the edge${keepOut.length ? " and clear of the parts of the bed it can't print on" : ""}), in the middle, where Bambu Studio puts it; it can't be bigger`
                  : ` 100% = the finished puzzle covers the bed (${bed[0]} × ${bed[1]} mm)`}
              </span>
            </span>
          </div>
          <div className="mountain-row">
            <span>Base</span>
            <span>
              {numberBox(flush && !(hasSea && stepOn) ? fullSpec.base : spec.base, (v) => set("base", v), 0.5, 1.5, 30, "mm", flush && !(hasSea && stepOn))}
              <span className="muted small"> thick at the coast</span>
            </span>
          </div>
          <div className="mountain-row">
            <span>Sea</span>
            <span className="mountain-choices" role="radiogroup" aria-label="Sea">
              <label className="mountain-check">
                <input type="radio" name="island-sea" checked={!seaFill && !seaOn} onChange={() => {
                    setSeaFill(false);
                    setSeaOn(false);
                  }} /> None — just the land
              </label>
              <label className="mountain-check">
                <input type="radio" name="island-sea" checked={!seaFill && seaOn} onChange={() => {
                    setSeaFill(false);
                    setSeaOn(true);
                  }} /> A border round the coast:
              </label>{" "}
              {numberBox(seaMm, (v) => setSeaMm(v), 1, 0, MOST_SEA_MARGIN, "mm", seaFill || !seaOn)}
              <label className="mountain-check">
                <input type="radio" name="island-sea" checked={seaFill} onChange={() => setSeaFill(true)} /> Fill the whole rectangle
              </label>
            </span>
          </div>
          {seaFill && (
            <p className="muted small">
              The whole area (after any trims) is printed as one rectangle: the land as usual, and everything else flat sea level with the coast, cut into pieces
              with the land — so every island, however small, is held in the puzzle by the sea round it. Land left out (the mainland running off the edge,
              say) is printed as sea too. Put together, the whole rectangle fills the bed. In colour the sea prints in the water's colour.
            </p>
          )}
          {!seaFill && seaOn && (
            <p className="muted small">
              The sea follows the coast's shape, flat and level with the coast, and is cut into pieces with it (so narrow bits of land get more to hold on to). Where two coasts are close, the sea between them is printed too; sea lochs and inlets come out as sea. In colour it prints in the water's colour.
            </p>
          )}
          {hasSea && (
            <div className="mountain-row">
              <span>Sea's height</span>
              <span>
                <label className="mountain-check">
                  <input type="checkbox" checked={stepOn} onChange={(e) => setStepOn(e.target.checked)} /> Sea a step below the coast:
                </label>{" "}
                {numberBox(seaStep, (v) => setSeaStep(v), 0.2, 0.2, MOST_SEA_STEP, "mm", !stepOn)}
              </span>
            </div>
          )}
          {hasSea && (
            <p className="muted small">
              {stepOn
                ? "The sea's flat top sits this far below the coast, so the coastline stands out as a little cliff — handy for a low coast in a single colour. In colour the sea's colour already shows the coast, so you won't need it then."
                : "The sea's flat top is level with the land at sea level, so there's no step at the coast: the land rises straight out of the sea. In colour the sea's colour shows the coast. For a low coast in a single colour, tick “Sea a step below the coast” so the coastline stands out."}
            </p>
          )}
          <div className="mountain-row">
            <span>Sit in a base</span>
            <span>
              <label className="mountain-check">
                <input type="checkbox" checked={flush} onChange={(e) => setFlush(e.target.checked)} /> {hasSea ? "The sea's top" : "The coast"}
              </label>{" "}
              {numberBox(seaTop, (v) => setSeaTop(v), 0.5, 1.5, 25, "mm", !flush)}
              <span className="muted small"> above the bed, so it sits flush in a base board that thick</span>
            </span>
          </div>
          {flush && flushTop !== null && hasSea && (
            <p className="muted small">
              The sea's flat top comes out {fmt2(flushTop)} mm above the bed{Math.abs(flushTop - seaTop) > 1e-6 ? ` — the print layer nearest ${fmt2(seaTop)} mm` : ", on a print layer"}
              {stepOn
                ? fullSpec.base > spec.base + 1e-6 ? `, so the base is ${fmt2(fullSpec.base)} mm at the coast (the land stands ${fmt2(fullSpec.base - flushTop)} mm above the sea)` : ""
                : `, and the base is the same ${fmt2(fullSpec.base)} mm at the coast, so the land rises straight from the sea`}. Drop the
              puzzle into a frame board {fmt2(flushTop)} mm thick (JuraCUT's “Base for a printed puzzle”, below) and the sea is level with the frame.
            </p>
          )}
          {flush && flushTop !== null && !hasSea && (
            <p className="muted small">
              The base is {fmt2(flushTop)} mm thick at the coast{Math.abs(flushTop - seaTop) > 1e-6 ? ` (the print layer nearest ${fmt2(seaTop)} mm)` : ""}, in place of the Base above. Drop the puzzle into a frame
              board {fmt2(flushTop)} mm thick with a window shaped to the coast (JuraCUT's “Base for a printed puzzle”, below): the frame comes up level with the land at the shore, as if it were the sea.
            </p>
          )}
          <div className="mountain-row">
            <span>Hills</span>
            <span>
              {numberBox(spec.relief, (v) => set("relief", v), 1, 0, 150, "mm")}
              <span className="muted small"> the highest ground stands above the base</span>
            </span>
          </div>
          {!onePiece && (
            <>
          <div className="mountain-row">
            <span>Fit gap</span>
            <span>
              {numberBox(spec.fit, (v) => set("fit", v), 0.01, 0, 0.5, "mm each side")}
              <span className="muted small">
                {inPlace
                  ? " Printed put together: pieces that come off stuck together need a wider gap (0.15 makes about 0.4 mm between them); keep it at 0.1 or more."
                  : " Too loose? Lower it by 0.02–0.05 mm. Too tight? Raise it."}
              </span>
            </span>
          </div>
          <div className="mountain-row">
            <span>Pattern</span>
            <span>
              {numberBox(spec.seed, (v) => set("seed", Math.round(v)), 1, 1, 999999, "")}
              <span className="muted small"> where the pieces and tabs go</span>
            </span>
          </div>
            </>
          )}

          <h3 className="library-heading">5. Colour</h3>
          <MaterialSelect value={material} onChange={setMaterial} />
          <ColourPanel
            material={material}
            plaBands={islandBands(lastHigh.current)}
            spec={colour}
            setSpec={setColour}
            usual={() => bandsIn(islandBands(lastHigh.current), material)}
            slots={amsSlotsOf(printer)}
            setSlots={(n) => setPrinter(savePrinter({ amsSlots: n }))}
            usualBase={USUAL_BASE}
            usualWater={SEA_BLUE}
            has={paintMap}
            roadsAsked={detail === "all"}
            ground={puzzle ? [0, puzzle.high] : null}
          />
        </div>

        <div className="mountain-main">
          {!loaded ? (
            <div className="mountain-empty muted">
              {error && !loading ? (
                // A failed download said where the eye is, not only under the button.
                <p className="error-text" role="alert">
                  {error}{" "}
                  {areaReady && (
                    <button type="button" className="text-button" onClick={getHeights}>
                      Try again
                    </button>
                  )}
                </p>
              ) : (
                <p>
                  Choose an island and press <strong>Get the heights</strong>.
                </p>
              )}
              <p className="small">Heights come free from Amazon's open Terrain Tiles; boundaries from OpenStreetMap.</p>
            </div>
          ) : (
            <>
              <div className="mountain-previews">
                <IslandTopView
                  puzzle={puzzle}
                  pick={puzzle && loaded ? { lines: pickableLines(featuresForIsland(mapFeatures, puzzle.k).features.lines, dropped, landIds.current), dropped, onChange: setDropped, pending: working } : null}
                  origin={puzzle ? (puzzle.origin ?? used?.sw ?? loaded?.area.sw ?? null) : null}
                  onePiece={onePiece}
                />
                <Mountain3D puzzle={puzzle} explode={onePiece ? 0 : explode} paint={colourOn ? (coloured?.preview ?? null) : plainPaint} />
              </div>
              {!onePiece && (
                <label className="mountain-explode small">
                  Pull apart <input type="range" min={0} max={20} value={explode} onChange={(e) => setExplode(Number(e.target.value))} />
                </label>
              )}
              {problems.map((p) => (
                <p key={p} className="error-text small">
                  {p}
                </p>
              ))}
              {buildError && <p className="error-text small">{buildError}</p>}
              {working && <p className="muted small">Working…</p>}
              {puzzle && (
                <div className="island-finished">
                  <p>
                    <strong>
                      The finished puzzle: {fmt1(finished[0])} × {fmt1(finished[1])} mm
                    </strong>{" "}
                    <span className="muted small">
                      — {shape ? `the box round its outline put together (${shape.length === 1 ? "one shape" : `${shape.length} shapes`})` : "its outside edge put together"}
                      {flushTop !== null ? `, ${hasSea ? "the sea's top" : "the coast"} ${fmt2(flushTop)} mm above the bed` : ""}.
                    </span>
                  </p>
                  {!oneModel && (
                    <>
                      <label className="mountain-row small">
                        Room round the puzzle in the base{" "}
                        {numberBox(baseRoom, (v) => setBaseRoom(Math.min(MOST_BASE_ROOM, Math.max(LEAST_BASE_ROOM, Math.round(v * 1000) / 1000))), 0.01, LEAST_BASE_ROOM, MOST_BASE_ROOM, "mm")}
                        {baseRoom !== BASE_ROOM && (
                          <button className="text-button" onClick={() => setBaseRoom(BASE_ROOM)}>
                            Usual ({BASE_ROOM} mm)
                          </button>
                        )}
                      </label>
                      <p className="small">
                        {pushed ? (
                          <>
                            The base's window: {fmt2(pushed[0])} × {fmt2(pushed[1])} mm{" "}
                            <span className="muted">
                              — the puzzle's outline with its pieces pushed together, as they close up when it stands in a base, and {fmt2(baseRoom)} mm of room all
                              round. JuraCUT cuts the window exactly to this: more room makes the window bigger all round.
                            </span>
                          </>
                        ) : (
                          <span className="muted">{baseWorking ? "Working out the base's window…" : ""}</span>
                        )}
                      </p>
                    </>
                  )}
                  <div className="base-words small">
                    <label className="mountain-row">
                      Name on the base{" "}
                      <input type="text" value={baseName} maxLength={BASE_NAME_MOST} onChange={(e) => typeWords({ name: e.target.value })} aria-label="Name on the base" style={{ width: "16em" }} />
                    </label>
                    <label className="mountain-row">
                      Details line{" "}
                      <input type="text" value={baseDetailsLine} maxLength={BASE_DETAILS_MOST} onChange={(e) => typeWords({ details: e.target.value })} aria-label="Details line" style={{ width: "26em" }} />
                    </label>
                    <div className="mountain-row">
                      {baseChoices.length > 1 && (
                        <select
                          value=""
                          aria-label="Other suggestions"
                          onChange={(e) => {
                            const c = baseChoices[Number(e.target.value)];
                            if (c) typeWords({ name: c.name, details: c.details });
                          }}
                        >
                          <option value="">Other suggestions…</option>
                          {baseChoices.map((c, i) => (
                            <option key={c.kind + i} value={i}>
                              {c.label} — {c.details}
                            </option>
                          ))}
                        </select>
                      )}
                      {(typed.name !== undefined || typed.details !== undefined) && (
                        <button type="button" className="text-button" onClick={suggestAgain}>
                          Suggest again
                        </button>
                      )}
                    </div>
                    <span className="muted">
                      {source === "island"
                        ? "As on the island's card. "
                        : "Suggested from the map — a loch the area is about, its highest named summit, the nearest place or the grid reference. "}
                      Type over either to change it: JuraCUT engraves the name in Coast & Contour's capitals with a dash each side, and the details line under it.
                      {namesNote ? ` ${namesNote}` : ""}
                    </span>
                  </div>
                  <button className="text-button" onClick={makeBase} disabled={!oneModel && !baseShape} title="Opens JuraCUT's “Base for a printed puzzle” with this size filled in">
                    Make a base in JuraCUT
                  </button>
                  <span className="muted small">
                    {shape
                      ? ` A laser-cut board with a window shaped to the ${hasSea ? "border of sea's edge" : "coast"} (and a backing under it), engraved round the edge.`
                      : " A laser-cut board with a window this size (and a backing under it), engraved round the edge."}
                  </span>
                </div>
              )}
              {puzzle && (
                <div className="mountain-summary small">
                  <p>
                    <strong>{onePiece ? (puzzle.pieces.length === 1 ? "Printed as one piece" : `Printed as one piece, with ${puzzle.pieces.length - 1} other ${puzzle.pieces.length === 2 ? "island" : "islands"} beside it`) : `${puzzle.pieces.length} pieces`}</strong>
                    {puzzle.alongBoundaries ? ` cut along ${levelName(usedLevel).toLowerCase()}${named ? ` (${named} named)` : ""}` : ""} — finished{" "}
                    {placed ? `${Math.round(placed.size[0])} × ${Math.round(placed.size[1])}` : `${Math.round(finished[0])} × ${Math.round(finished[1])}`} mm, {fmt2(fullSpec.base)} mm thick at the coast and {Math.round(fullSpec.base + spec.relief)} mm
                    on the highest ground ({Math.round(puzzle.high)} m){puzzle.sea ? (fullSpec.seaFill ? ", in a rectangle of sea" : `, with ${fullSpec.seaMargin ?? seaMm} mm of sea round the coast`) : ""}. 1 mm is {formatDistance(1 / puzzle.k)} across.
                  </p>
                  <p className="muted">
                    {onePiece ? "" : `${puzzle.joins} dovetails hold the pieces together`}
                    {onePiece || puzzle.warnings.some((w) => w.includes("fewer than two")) ? "" : ` — at least two on every piece${puzzle.loose ? " that has a neighbour" : ""}`}
                    {onePiece ? "" : "."}
                    {puzzle.marks.shown ? ` ${puzzle.marks.shown} things from the map are pressed into the ground.` : ""}
                  </p>
                  {[...(used?.notes ?? []).filter((w) => !puzzle.warnings.includes(w)), ...puzzle.warnings].map((w) => (
                    <p key={w} className="mountain-warn">
                      {w}
                    </p>
                  ))}
                </div>
              )}
              {placed && !placed.fits && (
                <p className="error-text small">
                  Put together, the island is {Math.round(placed.size[0])} × {Math.round(placed.size[1])} mm — too big for the free part of the bed. Lower the scale{onePiece ? "." : ", or untick “Print it put together”."}
                </p>
              )}
              {placed?.fits && (
                <p className="muted small">
                  {onePiece
                    ? "One plate. It comes in with no brim and elephant-foot compensation on, so the bottom edge stays crisp."
                    : "One plate, the pieces put together as above. In Bambu Studio don't use Arrange (it would spread the pieces out); each piece comes in with no brim and elephant-foot compensation on, so the first layer doesn't join them."}
                  {" "}Bambu Studio puts the island in the middle of the bed when it opens the file; it's sized to fit there.
                  {printerInfo?.bedExclude?.length ? " It keeps clear of the front-left corner, where this printer wipes its nozzle." : ""}
                  {printerInfo?.oneNozzleOnly?.length ? " It stays within what one nozzle reaches." : ""}
                  {colourOn ? towerText : ""}
                  {colourOn && puzzle?.tower?.shrunk
                    ? ` The island is a little smaller than the bed allows, so the back-left corner (${TOWER_ROOM} × ${TOWER_ROOM} mm) stays free for the prime tower.`
                    : ""}
                  {colourOn && puzzle?.tower && !puzzle.tower.at ? " There's no free spot for the prime tower: lower the scale to make room for it." : ""}
                  {colour.mode === "full" ? " The full-colour files can't carry those settings: turn the brim off and elephant-foot compensation on yourself." : ""}
                </p>
              )}
              {offerTowerOff && (
                <div className="small">
                  <label>
                    <input type="checkbox" checked={towerOff} onChange={(e) => setTowerOff(e.target.checked)} /> I'll turn the prime tower off in Bambu Studio — keep the
                    island full size
                  </label>
                  <p className="muted">
                    The prime tower can be turned off in Bambu Studio (Others › Prime tower). Colour changes then flush only into the chute at the back, which can
                    leave a little more colour bleed where colours change.
                  </p>
                </div>
              )}
              {colourOn && colouring && <p className="muted small">Colouring the pieces…</p>}
              {colourOn && colourError && <p className="error-text small">{colourError}</p>}
              {colourOn && puzzle && coloured && scale && plates.length > 0 && (
                <ColourDownloads spec={colour} coloured={coloured} plates={plates} scale={scale} map={paintMap} fileName={fileName} bedWidth={bed[0]} settings={settings} inPlace={inPlace} onePiece={onePiece} />
              )}
              {!colourOn && puzzle && plates.length > 0 && (
                <div className="mountain-downloads">
                  <span className="small">
                    {plates.length === 1 ? "One plate" : `${plates.length} plates`} for Bambu Studio:
                  </span>
                  {plates.map((p, i) => (
                    <button
                      key={i}
                      className="text-button"
                      onClick={() => downloadFile(blobOf(plate3mf(p, `${fileName} - plate ${i + 1}`, settings), "model/3mf"), `${fileName} - plate ${i + 1} of ${plates.length}.3mf`)}
                      title={p.pieces.map((x) => x.piece.name).join(", ")}
                    >
                      {plates.length > 1 ? `Plate ${i + 1} (${p.pieces.length})` : onePiece ? "The model (.3mf)" : `All ${p.pieces.length} pieces (.3mf)`}
                    </button>
                  ))}
                  {plates.length > 1 && (
                    <button className="primary-button" onClick={() => downloadFile(blobOf(allPlatesZip(plates, fileName, settings), "application/zip"), `${fileName}.zip`)}>
                      All plates (.zip)
                    </button>
                  )}
                </div>
              )}
              {puzzle && !onePiece && <p className="muted small">Pieces are numbered from the north-west, as on the map above.</p>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** The longest a puzzle is given before the work is taken as lost (a worker can die without saying so). */
const BUILD_LIMIT_MS = 120_000;

/**
 * Builds puzzles in a worker, one at a time: a new build stops one still running (the worker is started afresh), so
 * only the latest settings' answer arrives. Stopping drops the answer that was waited for.
 */
class IslandBuilder {
  private worker: Worker | null = null;
  private busy = false;
  private next = 1;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  build(job: Omit<IslandJob, "id">, done: (reply: IslandReply) => void) {
    if (this.busy) this.stop();
    if (!this.worker) this.worker = new Worker(new URL("./islandPuzzle.worker.ts", import.meta.url), { type: "module", name: "juracad-island" });
    const id = this.next++;
    this.busy = true;
    const finish = (reply: IslandReply) => {
      this.clearWatchdog();
      this.busy = false;
      done(reply);
    };
    this.worker.onmessage = (e: MessageEvent<IslandReply>) => {
      if (e.data.id === id) finish(e.data);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.stop();
      finish({ id, error: "The puzzle couldn't be made — the browser stopped the work part-way. Try smaller pieces or a smaller area." });
    };
    this.watchdog = setTimeout(() => {
      this.stop();
      finish({ id, error: "Making the puzzle took too long and was stopped. Try bigger pieces, a smaller area or a lower scale." });
    }, BUILD_LIMIT_MS);
    this.worker.postMessage({ ...job, id } satisfies IslandJob);
  }
  stop() {
    this.clearWatchdog();
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
  }
  private clearWatchdog() {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }
}

/** "120 m", "2.5 km". */
const fmt1 = (v: number) => String(Math.round(v * 10) / 10);
const fmt2 = (v: number) => String(Math.round(v * 100) / 100);
const formatArea = (m2: number) => (m2 < 1e6 ? `${Math.round(m2 / 1e4)} hectares` : `${(m2 / 1e6).toFixed(m2 < 1e7 ? 1 : 0)} km²`);
const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

/**
 * The whole area loaded, from above, north up: land green (lighter higher up), sea blue, and what the trims cut off
 * dimmed — so the trims can be set before the island is made.
 */
function AreaView({ grid, area, used, sea, trimmed }: { grid: HeightGrid; area: IslandArea; used: IslandArea | null; sea: number; trimmed: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // The picture of the heights only changes with the heights (and the sea level).
  const picture = useMemo(() => {
    const most = 300;
    const s = Math.min(most / area.width, most / area.height);
    const [w, h] = [Math.max(1, Math.round(area.width * s)), Math.max(1, Math.round(area.height * s))];
    let high = 1;
    for (const v of grid.h) high = Math.max(high, v);
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        // Row 0 is the north edge.
        const i = Math.min(grid.nx - 1, Math.round(((x + 0.5) / s) / grid.spacing));
        const j = Math.min(grid.ny - 1, Math.round(((h - y - 0.5) / s) / grid.spacing));
        const v = grid.h[j * grid.nx + i];
        const k = (y * w + x) * 4;
        if (v > sea) {
          const t = Math.min(1, v / high);
          [px[k], px[k + 1], px[k + 2]] = [90 + 120 * t, 140 + 70 * t, 80 + 110 * t];
        } else [px[k], px[k + 1], px[k + 2]] = [79, 127, 174];
        px[k + 3] = 255;
      }
    return { w, h, s, px };
  }, [grid, area.width, area.height, sea]);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { w, h, s, px } = picture;
    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(new ImageData(px, w, h), 0, 0);
    if (!used || !trimmed) return;
    // Dim everything but the part kept, then outline it.
    const x0 = (used.sw.e - area.sw.e) * s;
    const x1 = x0 + used.width * s;
    const y0 = h - (used.sw.n - area.sw.n + used.height) * s;
    const y1 = h - (used.sw.n - area.sw.n) * s;
    ctx.fillStyle = "rgba(10,15,25,0.55)";
    ctx.fillRect(0, 0, w, y0);
    ctx.fillRect(0, y1, w, h - y1);
    ctx.fillRect(0, y0, x0, y1 - y0);
    ctx.fillRect(x1, y0, w - x1, y1 - y0);
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
  }, [picture, used, trimmed, area.sw.e, area.sw.n]);
  return (
    <figure className="mountain-figure">
      <canvas ref={ref} className="mountain-top" />
      <figcaption className="muted small">The whole area, north up{trimmed ? "; what's trimmed off is dimmed" : ""}.</figcaption>
    </figure>
  );
}

/** From above, north up: each piece in its own colour with its number. */
function IslandTopView({ puzzle, pick, origin, onePiece = false }: { puzzle: IslandBuilt | null; pick: TopViewPick | null; origin: { e: number; n: number } | null; onePiece?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (!puzzle) {
      canvas.width = 380;
      canvas.height = 260;
      ctx.clearRect(0, 0, 380, 260);
      return;
    }
    const size = 380;
    const s = Math.min(size / puzzle.width, size / puzzle.height);
    const [w, h] = [Math.round(puzzle.width * s), Math.round(puzzle.height * s)];
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.font = "10px system-ui, sans-serif";
    ctx.textAlign = "center";
    puzzle.pieces.forEach((p, n) => {
      ctx.fillStyle = `hsl(${(n * 137) % 360} 45% 62%)`;
      // The underside's outline loops (not its triangles: thousands of sub-paths took the browser a minute to fill).
      ctx.beginPath();
      for (const loop of undersideLoops(p.bodies[0])) {
        ctx.moveTo(loop[0] * s, h - loop[1] * s);
        for (let k = 2; k < loop.length; k += 2) ctx.lineTo(loop[k] * s, h - loop[k + 1] * s);
        ctx.closePath();
      }
      ctx.fill("nonzero");
    });
    // The map's marks, only where there's land (drawn onto the pieces just painted).
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    const px = ([x, y]: [number, number]): [number, number] => [x * s, h - y * s];
    for (const shape of puzzle.marks.shapes) {
      ctx.beginPath();
      for (const ring of shape.rings) ring.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
      ctx.fillStyle = shape.kind === "water" ? "rgba(60,120,200,0.85)" : "rgba(60,50,40,0.9)";
      ctx.fill("evenodd");
    }
    for (const line of puzzle.marks.lines) {
      // Left off since this puzzle was made: not drawn now, so the view says what the files will have.
      if (pick && isDropped(line, pick.dropped)) continue;
      ctx.beginPath();
      line.pts.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
      const stroke = markStroke(line.kind, line.thin);
      ctx.strokeStyle = stroke.colour;
      ctx.lineWidth = stroke.width;
      ctx.setLineDash(stroke.dash);
      ctx.stroke();
    }
    ctx.restore();
    ctx.setLineDash([]);
    // The sea under it all, then the numbers.
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#4f7fae";
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    ctx.fillStyle = "rgba(20,30,40,0.9)";
    puzzle.pieces.forEach((p) => {
      const [[x0, y0], , [x1, y1]] = p.outline;
      if ((x1 - x0) * s > 14 && (y1 - y0) * s > 10) ctx.fillText(p.name.split(" ")[0], ((x0 + x1) / 2) * s, h - ((y0 + y1) / 2) * s + 3);
    });
  }, [puzzle, pick?.dropped]);
  return (
    <figure className="mountain-figure">
      <PickableView pick={pick} box={puzzle && origin ? islandViewBox(puzzle, origin) : null}>
        <canvas ref={ref} className="mountain-top" />
      </PickableView>
      <figcaption className="muted small">
        {puzzle?.pieces.length === 1 || onePiece ? "From above, north up: the outline is the model, with the map's paths, rivers and lochs." : "From above, north up: each piece numbered, with the map's paths, rivers and lochs."}
      </figcaption>
    </figure>
  );
}
