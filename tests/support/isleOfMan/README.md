The real Isle of Man, as the Island puzzle window loads it (fetched 4 December 2026), for tests/isleOfManReal.test.ts:

- `coast.bin.gz`: OpenStreetMap's `natural=coastline` ways in the window's coastline box (Overpass, 106 ways, 7,447
  nodes), packed (see isleOfMan.ts). © OpenStreetMap contributors, available under the Open Database Licence (ODbL),
  https://www.openstreetmap.org/copyright.
- `heights.bin.gz`, `amb.bin`: the zoom-11 terrarium height tiles the window reads (AWS Open Data "Terrain Tiles",
  https://registry.opendata.aws/terrain-tiles/ — sources and attribution listed there), only the pixels that can reach
  the land (every pixel with ground above sea level within one pixel), to the nearest metre (exactly, to 1/256 m, below
  3 m); the sea is −100 m.
