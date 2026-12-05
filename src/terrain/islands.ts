/**
 * Islands to choose from for the Island puzzle (pure): each a box on the OS grid round it, with sea all round, so
 * land running off the box's edge (the mainland) can be left out. Boxes are given by their middle (degrees) and size.
 * Also the query that fetches boundaries round an area from OpenStreetMap.
 */
import { ROAD_RANK, TIDY_MARKS, type MarkChoice } from "./mapMarks";
import type { IslandOnly } from "./islandPuzzle";
import { gridToLatLon, latLonToGrid, type GridPoint } from "./osGrid";
import { OVERPASS_SERVERS } from "./overpass";

export interface IslandPlace {
  id: string;
  name: string;
  /** South-west corner and size (m) on the OS grid. */
  sw: GridPoint;
  width: number;
  height: number;
  /** Just this island: points on it (and on land it may be joined to in the height data), on the OS grid. */
  only?: IslandOnly;
  /** Its name on things made for it (a base's engraving), when shorter than `name`. */
  title?: string;
  /** How the window starts when it's chosen from the list: a rectangle of sea, the lochs pressed in (missing: as usual). */
  start?: { seaFill?: true; lochs?: true };
}

type LatLon = [number, number];

/** A small island near a list island that may be taken in: its `apart` points (indexes), keep points of its own, sea points. */
interface Nearby {
  id: string;
  name: string;
  apart?: number[];
  keep?: LatLon[];
  sea?: LatLon[];
  /** Ticked at first in the window (it was in before the island had points of its own). */
  ticked?: boolean;
}

const around = (id: string, name: string, lat: number, lon: number, kmWide: number, kmTall: number, keep?: LatLon[], apart?: LatLon[], sea?: LatLon[], nearby?: Nearby[]): IslandPlace => {
  const c = latLonToGrid({ lat, lon });
  const width = kmWide * 1000;
  const height = kmTall * 1000;
  const place: IslandPlace = { id, name, sw: { e: Math.round(c.e - width / 2), n: Math.round(c.n - height / 2) }, width, height };
  const grid = ([la, lo]: LatLon) => {
    const g = latLonToGrid({ lat: la, lon: lo });
    return { e: Math.round(g.e), n: Math.round(g.n) };
  };
  if (keep)
    place.only = {
      keep: keep.map(grid),
      ...(apart ? { apart: apart.map(grid) } : {}),
      ...(sea ? { sea: sea.map(grid) } : {}),
      ...(nearby
        ? {
            nearby: nearby.map((n) => ({
              id: n.id,
              name: n.name,
              ...(n.apart ? { apart: n.apart } : {}),
              ...(n.keep ? { keep: n.keep.map(grid) } : {}),
              ...(n.sea ? { sea: n.sea.map(grid) } : {}),
              ...(n.ticked ? { ticked: true as const } : {}),
            })),
          }
        : {}),
    };
  return place;
};

/** Kilometres on the OS grid → a grid point (m). */
const km = (pts: [number, number][]) => pts.map(([e, n]) => ({ e: e * 1000, n: n * 1000 }));

/**
 * All of Britain and Ireland: from Tearaght (west of Kerry) to Lowestoft, from south of Jersey to Out Stack (Shetland's
 * northern tip), on the OS grid (it's stretched a little in Ireland's far west, ~1%, as any one flat map is). A rectangle
 * can't leave out France (Calais is north of Cornwall), so its coast is cut away by an outline drawn down the middle of
 * the Channel and the Strait of Dover (`leaveOut` 0), whatever the Land choice. The Channel Islands lie on France's side
 * of that line: an outline of their own (1), left out unless they're ticked. Ireland (2) is ticked at first; unticked,
 * it's Great Britain alone. The Isle of Man is always in.
 */
export const BRITAIN_AND_IRELAND: IslandPlace = {
  id: "great-britain",
  name: "Britain and Ireland",
  sw: { e: -205000, n: -92000 },
  width: 875000,
  height: 1322000,
  only: {
    keep: [],
    leaveOut: [
      // France (and Belgium past it): south and east of a line down the Channel's middle, between Alderney and Cap de la
      // Hague, Jersey and the Cotentin, and through the Strait of Dover.
      km([
        [300, -300],
        [300, -95],
        [320, -80],
        [375, -92],
        [408, -92],
        [411, -68],
        [409, -55],
        [396, -22],
        [400, -8],
        [450, 25],
        [560, 30],
        [625, 60],
        [641, 128],
        [655, 146],
        [700, 162],
        [1000, 162],
        [1000, -300],
      ]),
      // The Channel Islands: west of that line, east of 320 km.
      km([
        [320, -80],
        [330, -5],
        [400, -8],
        [396, -22],
        [409, -55],
        [411, -68],
        [408, -92],
        [375, -92],
      ]),
      // The island of Ireland (with Rathlin and Tory): west of the North Channel and the Irish Sea's middle.
      km([
        [-400, 120],
        [-400, 760],
        [60, 760],
        [100, 640],
        [140, 625],
        [152, 596],
        [185, 560],
        [186, 530],
        [190, 450],
        [180, 380],
        [150, 300],
        [140, 262],
        [110, 200],
        [-400, 120],
      ]),
    ],
    nearby: [
      { id: "ireland", name: "Ireland", leaveOut: [2], ticked: true },
      { id: "channel-islands", name: "The Channel Islands", leaveOut: [1] },
    ],
  },
};

/**
 * Scotland and all its isles (the owner's wish): from the Mull of Galloway to Out Stack (Shetland's northern tip), from
 * St Kilda's Soay to Shetland's Out Skerries (Bound Skerry), on the OS grid. North Rona, Sula Sgeir, Fair Isle and Foula
 * are in; Rockall isn't (300 km further west, it would halve the scale). The rectangle reaches England (Cumbria across
 * the Solway, Northumberland up to the Tweed) and the north of Ireland (Antrim and Donegal across the North Channel); both
 * are cut away by outlines whatever the Land choice: England's along the Border — the middle of the Solway Firth, the
 * Sark, Scots' Dike, Liddel Water and Kershope Burn, the Cheviot ridge (Peel Fell, Carter Bar, Windy Gyle, Auchope
 * Cairn), down to the Tweed at the Redden Burn and along it past Coldstream and Norham to Paxton, then to the coast at
 * Marshall Meadows (Berwick-upon-Tweed is England's) — and Ireland's as in BRITAIN_AND_IRELAND. The Isle of Man lies
 * just south of the rectangle. St Kilda (`leaveOut` 2), far out in the Atlantic, is ticked at first: it's Scottish, and the
 * rectangle is as tall as the bed allows either way (Scotland is taller than it is wide), so it costs nothing in scale.
 * It starts as a rectangle of sea with the lochs pressed in (`start`). Shetland (3, with Fair Isle and Foula) is ticked at
 * first too; unticked, the area ends just north of Orkney and east of Peterhead (`edges`, `placeArea`), so the rest of
 * Scotland prints about 30% bigger; St Kilda unticked brings the west side in to the Outer Hebrides the same way.
 */
export const SCOTLAND: IslandPlace = {
  id: "scotland",
  name: "Scotland and its isles",
  title: "Scotland",
  sw: { e: -2000, n: 526000 },
  width: 478000,
  height: 698000,
  start: { seaFill: true, lochs: true },
  only: {
    keep: [],
    leaveOut: [
      // England: south-east of the Border (km on the OS grid), out into the Irish Sea and the North Sea.
      km([
        [200, 400],
        [270, 515],
        [284, 530],
        [300, 548],
        [307, 555],
        [316.4, 562],
        [323, 564.6],
        [330.5, 565.3],
        [333, 566.5],
        [333.2, 568.5],
        [334, 570.5],
        [338, 574],
        [343, 577],
        [347, 582],
        [355, 588],
        [362.6, 599.7],
        [369.8, 606.8],
        [378, 610],
        [385.5, 615.2],
        [389, 619],
        [385, 626],
        [380, 632],
        [377, 637],
        [384.3, 639.8],
        [389.7, 647.3],
        [393, 653],
        [398, 657.4],
        [405, 660],
        [700, 660],
        [700, 400],
      ]),
      // The island of Ireland (Northern Ireland and Donegal reach into the rectangle): as in BRITAIN_AND_IRELAND.
      BRITAIN_AND_IRELAND.only!.leaveOut![2],
      // St Kilda (Hirta, Soay, Boreray and the stacs): left out only when unticked.
      km([
        [-10, 880],
        [30, 880],
        [30, 920],
        [-10, 920],
      ]),
      // Shetland (with Fair Isle and Foula): north of Orkney (North Ronaldsay ends at 1056.4 km, Fair Isle starts at 1068)
      // and east of North Rona and Sula Sgeir. Left out only when unticked — and then the area ends below it anyway.
      km([
        [300, 1062],
        [600, 1062],
        [600, 1300],
        [300, 1300],
      ]),
    ],
    nearby: [
      // Unticked, the west side comes in to 5 km past the next most westerly land: Barra Head and Mingulay (54.7 km),
      // then the Monach Isles and Haskeir (59 km).
      { id: "st-kilda", name: "St Kilda", leaveOut: [2], ticked: true, edges: { w: 49000 } },
      // Unticked, the north side comes down to 4.6 km past North Ronaldsay (1056.4 km; North Rona and Sula Sgeir are
      // further south), and the east side in to 5.3 km past Peterhead's Keith Inch (413.7 km), Scotland's most easterly
      // point once Shetland's Out Skerries are gone: the rest of Scotland prints about 30% bigger.
      { id: "shetland", name: "Shetland (with Fair Isle and Foula)", leaveOut: [3], ticked: true, edges: { n: 1061000, e: 419000 } },
    ],
  },
};

/**
 * A list island's area with the nearby islands chosen: each one left out whose `edges` say so brings the area's sides in
 * (Scotland without Shetland, or St Kilda). Nothing to bring in: the place's own `sw` (the very same object), width and height.
 */
export function placeArea(place: IslandPlace, chosen: ReadonlySet<string>): { sw: GridPoint; width: number; height: number } {
  let [w, s, e, n] = [place.sw.e, place.sw.n, place.sw.e + place.width, place.sw.n + place.height];
  for (const x of place.only?.nearby ?? []) {
    if (!x.edges || chosen.has(x.id)) continue;
    if (x.edges.w !== undefined) w = Math.max(w, x.edges.w);
    if (x.edges.s !== undefined) s = Math.max(s, x.edges.s);
    if (x.edges.e !== undefined) e = Math.min(e, x.edges.e);
    if (x.edges.n !== undefined) n = Math.min(n, x.edges.n);
  }
  if (w === place.sw.e && s === place.sw.n && e - w === place.width && n - s === place.height) return { sw: place.sw, width: place.width, height: place.height };
  return { sw: { e: w, n: s }, width: e - w, height: n - s };
}

export const ISLANDS: IslandPlace[] = [
  // Britain and Ireland (the owner's wish; it was Great Britain alone, on the grid's own square, with Ireland and France
  // running off its edges): see BRITAIN_AND_IRELAND. The id stays, so presets saved with it still load.
  BRITAIN_AND_IRELAND,
  SCOTLAND,
  // Arran without Holy Isle or Pladda, which the height data can join to it across the narrow sounds at Lamlash and
  // Kildonan (and Lamlash Bay, closed in between, would then be filled as land): points on Goatfell, Beinn Bharrain and
  // the southern moors; others on Holy Isle's top and on Pladda.
  // Either may be taken in (the window's ticks): Holy Isle with Lamlash Bay kept as sea between them.
  around("arran", "Isle of Arran", 55.58, -5.22, 32, 40, [[55.626, -5.192], [55.635, -5.3], [55.5, -5.21]], [[55.525, -5.071], [55.427, -5.119]], undefined, [
    { id: "holy-isle", name: "Holy Isle", apart: [0], sea: [[55.532, -5.1]] },
    { id: "pladda", name: "Pladda", apart: [1] },
  ]),
  // Tiny (about 1.2 × 0.9 km, 338 m high), so a small area: it's then printed about 10 cm long.
  around("ailsa-craig", "Ailsa Craig", 55.2525, -5.1158, 3, 3, [[55.2525, -5.1158]]),
  // The Isle of Wight without the mainland (the height data may join it across the Solent's narrows at Hurst): points at
  // Carisbrooke, on St Boniface Down, on Afton Down and on Tennyson Down (west of the Western Yar, whose head nearly
  // reaches Freshwater Bay, so West Wight is kept even if the data parts it there).
  around("wight", "Isle of Wight", 50.67, -1.33, 46, 28, [[50.6873, -1.3143], [50.6035, -1.1987], [50.677, -1.4848], [50.6654, -1.5428]]),
  // The Isle of Man: points on Snaefell, South Barrule, the northern plain near Andreas and on Langness (so the low
  // peninsula south of Castletown is kept whatever its narrow neck at Derbyhaven) and on St Michael's Isle (joined on by
  // its causeway; OpenStreetMap's coastline has it here; a point on sea takes the nearest land, so it's harmless where
  // the data has no islet there). Another on the middle of the Calf of Man (well clear of Calf Sound, so it survives the
  // parting), so it's cut away if the height data joins it across the Sound.
  // The Calf may be taken in, and is at first (it always was before the island had points): with Kitterland, the rock in
  // Calf Sound, where the data has it.
  around(
    "man",
    "Isle of Man",
    54.23,
    -4.55,
    42,
    60,
    [[54.2636, -4.4617], [54.15, -4.668], [54.36, -4.44], [54.058, -4.624], [54.0746, -4.6044]],
    [[54.0528, -4.8203]],
    undefined,
    [{ id: "calf-of-man", name: "Calf of Man", apart: [0], keep: [[54.0623, -4.7967]], ticked: true }],
  ),
  // Anglesey (with Holy Island, joined to it by its causeways) without the mainland, which the height data joins to it
  // across the narrow Menai Strait (its bridges): points at Llangefni, Llannerch-y-medd and on Holyhead Mountain; others
  // at Llanrug and Bangor on the mainland side.
  around(
    "anglesey",
    "Anglesey",
    53.28,
    -4.37,
    52,
    42,
    [[53.2557, -4.3109], [53.3301, -4.3756], [53.313, -4.6763]],
    [[53.1475, -4.1935], [53.226, -4.1286]],
  ),
  // Mull itself (the owner's map): without Ulva and Gometra (the height data joins Ulva across its narrow sound), Inch
  // Kenneth, Erraid (a tidal channel off Fidden), Iona, Calve Island (Tobermory), the Treshnish Isles, Little Colonsay,
  // Coll, Kerrera, Lismore or the mainland. Points on Ben More, Dùn da Ghaoithe (east, above Craignure), Ben Buie
  // (Lochbuie), north Mull between Dervaig and Loch Frisa, the Ross of Mull east of Bunessan and inland from Fionnphort
  // (so the Ross's end is kept whatever its own waist); others on Ulva, Gometra, Inch Kenneth, Erraid, Iona, Calve Island
  // and Morvern (above Lochaline). Loch Spelve, Loch Don, Loch na Keal and Loch Scridain stay sea even where the height
  // data closes their mouths (Loch Spelve's narrows are a couple of hundred metres wide).
  around(
    "mull",
    "Isle of Mull",
    56.45,
    -6.05,
    60,
    50,
    [[56.4241, -6.0152], [56.4603, -5.7803], [56.3744, -5.8819], [56.573, -6.1369], [56.321, -6.1419], [56.3248, -6.3447]],
    [[56.4771, -6.2077], [56.4905, -6.2888], [56.4417, -6.1632], [56.2943, -6.3687], [56.3342, -6.4105], [56.6175, -6.0423], [56.556, -5.8256]],
    [[56.388, -5.73], [56.431, -5.672], [56.4729, -6.0366], [56.366, -6.084]],
    [
      { id: "ulva", name: "Ulva", apart: [0] },
      { id: "gometra", name: "Gometra", apart: [1] },
      { id: "inch-kenneth", name: "Inch Kenneth", apart: [2] },
      { id: "erraid", name: "Erraid", apart: [3] },
      { id: "iona", name: "Iona", apart: [4] },
      { id: "calve", name: "Calve Island", apart: [5] },
    ],
  ),
  // Islay without Jura (across the Sound of Islay): points in its east, on the Rinns and on the Oa.
  around("islay", "Islay", 55.76, -6.27, 46, 44, [[55.82, -6.17], [55.76, -6.42], [55.62, -6.25]]),
  // Jura without Islay, Scarba or Knapdale: points north and south of Loch Tarbert, where it's narrowest.
  around("jura", "Jura", 55.98, -5.89, 40, 48, [[55.89, -5.97], [56.05, -5.83]]),
  // Skye without the mainland, which the height data joins to it at the Skye Bridge (Kyle Akin) and Kylerhea, or the
  // Small Isles: points in the Cuillin, Trotternish, Duirinish, Sleat, the Kyleakin hills and Beinn na Caillich (so
  // east Skye, beside the joins, is kept whatever its own waist); others on Lochalsh, Glenelg, Applecross and Knoydart.
  around(
    "skye",
    "Isle of Skye",
    57.33,
    -6.22,
    90,
    92,
    [[57.23, -6.2], [57.507, -6.183], [57.4, -6.65], [57.1, -5.94], [57.245, -5.75], [57.235, -5.975]],
    // Then Raasay (Dùn Caan), Rona, Scalpay, Soay and Pabay, so they're cut away if the height data joins them on.
    [[57.31, -5.6], [57.2, -5.58], [57.45, -5.7], [57.07, -5.6], [57.393, -6.03], [57.555, -5.978], [57.3, -5.97], [57.152, -6.225], [57.268, -5.855]],
    undefined,
    // Small islands round it that may be taken in (not the mainland, nor the Small Isles further south); Raasay also by a
    // point in its north, near Brochel.
    [
      { id: "raasay", name: "Raasay", apart: [4], keep: [[57.46, -6.04]] },
      { id: "rona", name: "Rona", apart: [5] },
      { id: "scalpay", name: "Scalpay", apart: [6] },
      { id: "soay", name: "Soay", apart: [7] },
      { id: "pabay", name: "Pabay", apart: [8] },
    ],
  ),
  // Lewis and Harris, the one main island, alone (the owner's wish): without Scalpay (bridged across a 300 m narrows),
  // Great Bernera (bridged in Loch Roag), Little Bernera, Vacasay (Loch Roag), Scarp (the Kyle of Scarp off Huisinis),
  // Taransay, the Shiant Isles, Seaforth Island (in Loch Seaforth), Eilean Liubhaird (off Lemreway), Eilean Chalaibrigh
  // (Loch Erisort) and Eilean Chaluim Chille beside it (tidal, joined to Lewis at Crobeag at low tide), Stockinish Island
  // (Bays of Harris), Soay Mòr (West Loch Tarbert), Vuia Mòr (West Loch Roag), the Sound of Harris islands (Ensay,
  // Killegray, Berneray, Vaccasay) or North Uist, whose north runs into the box. Keep points all along it — Cross (Ness),
  // Muirneag (the Barvas moor), Garrabost (Point, beyond the Braighe), Lews Castle (Stornoway), Achmore, Callanish,
  // Mealaisbhal (Uig), Beinn Mhòr and the middle of Pairc, the Clisham, Huisinis, Tarbert on its isthmus, Roineabhal and
  // Chaipaval (Toe Head) — so no part of it is given away wherever its own necks are; others on each island left out
  // (Pabbay lies outside the box). Its sea lochs stay sea where the height data closes their mouths: Loch Seaforth (outer
  // and upper), Loch Erisort, Loch Leurbost, Loch Shell, East and West Loch Tarbert, Loch Resort, Loch Roag (east and
  // west) and Little Loch Roag (just off its east shore, by the crannog at Scaliscro).
  around(
    "lewis-harris",
    "Lewis and Harris",
    58.1,
    -6.65,
    70,
    105,
    [
      [58.4717, -6.2876],
      [58.3561, -6.3102],
      [58.2159, -6.2192],
      [58.2116, -6.3944],
      [58.1713, -6.5748],
      [58.1974, -6.7451],
      [58.1313, -7.0611],
      [57.9896, -6.6481],
      [58.0, -6.567],
      [57.9637, -6.8125],
      [57.9948, -7.0977],
      [57.8974, -6.8051],
      [57.7667, -6.9754],
      [57.8187, -7.1014],
    ],
    [
      [57.865, -6.6775],
      [58.23, -6.85],
      [58.2653, -6.8733],
      [58.2245, -6.7913],
      [58.025, -7.127],
      [57.9, -7.017],
      [57.8989, -6.366],
      [58.001, -6.7292],
      [58.0009, -6.4327],
      [58.1129, -6.4449],
      [57.7632, -7.0852],
      [57.7399, -7.0836],
      [57.7164, -7.1526],
      [57.6585, -7.0721],
      [57.6311, -7.127],
      [58.105, -6.4405],
      [57.8068, -6.8216],
      [57.9381, -6.9644],
      [58.209, -6.8898],
    ],
    [
      [57.955, -6.6996],
      [58.0523, -6.6545],
      [58.0954, -6.509],
      [58.1312, -6.4608],
      [58.0041, -6.4958],
      [57.8686, -6.7528],
      [57.927, -6.935],
      [58.0447, -6.9803],
      [58.1977, -6.8814],
      [58.2405, -6.9129],
      [58.1252, -6.8706],
    ],
    [
      { id: "scalpay", name: "Scalpay", apart: [0] },
      { id: "great-bernera", name: "Great Bernera", apart: [1] },
      { id: "little-bernera", name: "Little Bernera", apart: [2] },
      { id: "vacasay", name: "Vacasay", apart: [3] },
      { id: "vuia-mor", name: "Vuia Mòr", apart: [18] },
      { id: "scarp", name: "Scarp", apart: [4] },
      { id: "taransay", name: "Taransay", apart: [5] },
      { id: "soay-mor", name: "Soay Mòr", apart: [17] },
      { id: "shiants", name: "The Shiant Isles", apart: [6] },
      { id: "seaforth-island", name: "Seaforth Island", apart: [7] },
      { id: "eilean-liubhaird", name: "Eilean Liubhaird", apart: [8] },
      { id: "eilean-chalaibrigh", name: "Eilean Chalaibrigh", apart: [9] },
      { id: "eilean-chaluim-chille", name: "Eilean Chaluim Chille", apart: [15] },
      { id: "stockinish", name: "Stockinish Island", apart: [16] },
      { id: "ensay", name: "Ensay", apart: [10] },
      { id: "killegray", name: "Killegray", apart: [11] },
      { id: "berneray", name: "Berneray", apart: [12] },
    ],
  ),
  around("orkney", "Orkney", 59.06, -2.9, 72, 82),
  around("shetland", "Shetland", 60.36, -1.35, 90, 125),
];

/** Overpass API (OpenStreetMap's query service, which lets any web page ask): free, no key, CORS allowed. */
export const OVERPASS_URL = OVERPASS_SERVERS[0];

/** The query for one level of boundaries round an area, with their lines and label points, as an .osm file. */
export function boundaryQuery(sw: GridPoint, width: number, height: number, level: number): string {
  const corners = [
    gridToLatLon(sw),
    gridToLatLon({ e: sw.e + width, n: sw.n }),
    gridToLatLon({ e: sw.e, n: sw.n + height }),
    gridToLatLon({ e: sw.e + width, n: sw.n + height }),
  ];
  const r = (x: number) => x.toFixed(4);
  const box = [Math.min(...corners.map((c) => c.lat)), Math.min(...corners.map((c) => c.lon)), Math.max(...corners.map((c) => c.lat)), Math.max(...corners.map((c) => c.lon))].map(r).join(",");
  return `[out:xml][timeout:120];relation["boundary"="administrative"]["admin_level"="${Math.round(level)}"](${box});(._;>;);out body;`;
}

/** Boundary levels offered, in words, coarsest first (OpenStreetMap's admin_level in Great Britain). */
export const BOUNDARY_LEVELS: [number, string][] = [
  [4, "Countries (England, Scotland, Wales)"],
  [6, "Counties and council areas"],
  [8, "Districts"],
  [10, "Parishes and communities"],
];

/** The widest area (m, the longer side) whose paths, lochs and roads are fetched from OpenStreetMap; bigger needs a map file. */
export const MARKS_MOST = 130_000;

/**
 * The query for what "From the map" puts on an island, round an area, as an .osm file. With `choice` tidy (the usual):
 * paths, footways, steps, bridleways and tracks with the walking routes they're on and the towns, parks and woods they're
 * judged against,
 * lochs, lakes and reservoirs ("water"), and motorways, trunk roads and A roads too ("all"; only the first two for "trunk"). With everything chosen: also
 * rivers and streams, and every main road. Buildings aren't fetched (a town is tens of thousands, and
 * at an island's scale almost all are too small to print): they come only from a map file. Null when the area is too big.
 */
export function marksQuery(sw: GridPoint, width: number, height: number, detail: "water" | "all", choice: MarkChoice = TIDY_MARKS): string | null {
  if (Math.max(width, height) > MARKS_MOST) return null;
  const corners = [
    gridToLatLon(sw),
    gridToLatLon({ e: sw.e + width, n: sw.n }),
    gridToLatLon({ e: sw.e, n: sw.n + height }),
    gridToLatLon({ e: sw.e + width, n: sw.n + height }),
  ];
  const r = (x: number) => x.toFixed(4);
  const box = [Math.min(...corners.map((c) => c.lat)), Math.min(...corners.map((c) => c.lon)), Math.max(...corners.map((c) => c.lat)), Math.max(...corners.map((c) => c.lon))].map(r).join(",");
  const paths = choice.paths !== "none";
  const parts = [
    ...(paths
      ? [
          // Footways too: England's public footpaths often are, and so are some hill paths (pavements are told apart later).
          `way["highway"~"^(path|footway|bridleway|steps|track)$"](${box});`,
          // Towns, parks and woods, which hill routes are judged against.
          `way["landuse"~"^(residential|commercial|retail|industrial)$"](${box});`,
          `way["leisure"~"^(park|garden|golf_course|recreation_ground)$"](${box});`,
        ]
      : []),
    `way["natural"="water"](${box});`,
    `relation["type"="multipolygon"]["natural"="water"](${box});`,
    `way["landuse"="reservoir"](${box});`,
    `relation["type"="multipolygon"]["landuse"="reservoir"](${box});`,
  ];
  if (choice.paths === "hills") parts.push(`way["natural"="wood"](${box});`, `way["landuse"="forest"](${box});`);
  if (choice.water === "all") parts.push(`way["waterway"~"^(river|canal|stream|burn)$"](${box});`);
  if (detail === "all" && choice.roads !== "none")
    parts.push(
      choice.roads === "all"
        ? `way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified)$"](${box});`
        : choice.roads === "main"
          ? `way["highway"~"^(motorway|trunk|primary)$"](${box});`
          : `way["highway"~"^(motorway|trunk)$"](${box});`,
    );
  // One request, at most 120 s and 60 MB of answer — the same as the biggest map file read. Walking routes come as
  // relations only (which ways they hold), not every member far outside the area.
  if (!paths) return `[out:xml][timeout:120][maxsize:62914560];(${parts.join("")});(._;>;);out qt;`;
  return `[out:xml][timeout:120][maxsize:62914560];relation["route"~"^(hiking|foot|walking)$"](${box})->.hr;(${parts.join("")});(._;>;);(._;.hr;);out qt;`;
}

/** What one fetch of marks asked for. */
export interface MarksFetched {
  detail: "water" | "all";
  choice: MarkChoice;
}

/** Does a fetch hold everything `detail` and `choice` need (everything fetched covers the tidy choices too)? */
export function fetchCovers(fetched: MarksFetched, detail: "water" | "all", choice: MarkChoice): boolean {
  if (detail === "all" && fetched.detail !== "all") return false;
  if (choice.water === "all" && fetched.choice.water !== "all") return false;
  if (choice.paths === "hills" && fetched.choice.paths !== "hills") return false;
  if (choice.paths === "all" && fetched.choice.paths === "none") return false;
  if (detail === "all" && ROAD_RANK[fetched.choice.roads] < ROAD_RANK[choice.roads]) return false;
  return true;
}
