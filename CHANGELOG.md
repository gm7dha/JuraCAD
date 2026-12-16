# JuraCAD versions

JuraCAD was called PartSmith up to v0.24; older entries below use the old name.

Each version is a safe point to go back to. To roll back, ask for "go back to vX.Y" — the change is made as a
pull request that undoes everything after that point (your `.juracad` and `.partsmith` files aren't touched, but
designs that use newer tools won't open in an older version until those tools are back).

The point in the history for each version is the commit shown (see https://github.com/gm7dha/JuraCAD/commits/main).

## v0.175 — Strength check
- New **Strength** tool (in the 3D print ▾ on the toolbar): hold faces still, push on others with a force (or a weight in kg) and see how far the part bends, the highest stress, and whether it's comfortably strong, close to its limit or likely to break.
- The part is coloured by stress, or shown bent (exaggerated so you can see it), with a key, and a "Make it stronger" hint says where and what helps.
- Materials from PLA to steel; printed plastics come with a reminder that prints are weaker between layers.
- Runs in the background with a progress bar and Cancel. Nothing is saved in the design.

## v0.174 — Sketching and pictures on drawings
- Draw lines, rectangles, circles, arcs and polylines straight onto a drawing sheet. They snap to the views' corners and middles and to each other, and line up level or upright (hold Shift for no snapping). Set each one's line weight and dashes; drag to move; Delete removes.
- Hatch region: click inside any closed area on the sheet to fill it with section hatching (holes inside are left clear).
- Insert image: put a PNG, JPEG or SVG (a company logo…) on a sheet; drag it and resize it by its corner (it keeps its shape). It's saved in the drawing and comes out in PDF and SVG files (DXF gets its outline). Drawing templates keep their logos.
- Claude can draw lines, hatch areas and add a picture to a sheet too.

## v0.173 — OBJ and glTF export; sheet metal for Claude
- Export now saves **OBJ** (with its colours in a .mtl file, both in a .zip) and **glTF (.glb)** with each part's colour and finish — metal, glossy and see-through parts look right in other programs. Parts and whole assemblies, at the quality you choose.
- Claude can make sheet metal: a sheet from a sketch or from a hollowed part, flanges, hems, tabs, bends, jogs and corner breaks; it lists each sheet's bends and flat-pattern size, and can save the flat pattern for the laser.
- Claude's export_model also saves OBJ and glTF.

## v0.172 — Mates you can see, and quicker mating
- Every mate now shows as a small icon in the 3D view where it joins its parts; hover it to light up the parts, click to pick it, double-click to change it. "Show mates" in the assembly toolbar hides them.
- While making a mate, the part is shown see-through where it would go as soon as you point at the second face.
- After accepting a mate, the next one of the same kind is ready to pick — press Esc to finish.
- New Snap mode: drag a part by a face onto another part's face and it's fastened there.

## v0.171 — Draft for moulds
- Draft has a **Parting line** type: the part is split by a plane and both sides taper away from it, ready for a two-part mould.
- **Tangent propagation** (on for new drafts): one side of a rounded box tapers the whole smooth ring.
- **Draft every side face**: one tick tapers every upright face (and hole) of the part.
- Clear messages where a draft can't work, e.g. draft before rounding top edges.
- Claude can make drafts with all these options.

## v0.170 — Bend table
- Sheet metal drawings can have a **bend table**: each bend line on the flat pattern is labelled B1, B2… and listed with its direction, angle, inside radius, K-factor and bend allowance. Add it from the drawing toolbar; drag it anywhere; it's in PDF, SVG and DXF.
- The Part Studio's **Flat pattern** window lists the same bends and labels them on the picture.
- Claude can add or remove the bend table on a drawing.

## v0.169 — Loch depth model

- New: **Loch depth model**, which opens when JuraCUT's new Loch depths window sends a loch (traced from the
  Bathymetrical Survey's charts, Murray & Pullar 1897–1909). The loch is sunk into a block, one step per depth on the
  chart — every step the same height, or in proportion to the real depths down to the deepest point — with a floor
  under the deepest and land round the edge you can set.
- Every depth is its own part with its own AMS slot (the land on slot 1, then pale to dark blues), so Bambu Studio
  prints each depth in its own colour straight away. "Save the model (.3mf)" gives the file; pick one AMS or two.

## v0.168 — Exploded views along the mates · commit `2e5bfa4`
- The exploded view now slides mated parts apart along their mates, like Onshape: a nut and washer come off the end of their bolt, a lid lifts straight off its box. Saved explode steps are unchanged.
- Making a mate on a thin face or a small part now picks the face — a corner is only picked when the pointer is right on it.
- Balloon leader lines on drawings no longer cross each other.

## v0.167 — Rebuild status, quieter measuring, shortcut sheet · commit `a5912cd`
- A rebuild that takes a while shows a small "Rebuilding…" spinner over the view; when nothing needed rebuilding the corner says "Up to date".
- Assemblies: picking a copy shows a one-line Measure chip instead of a big box (click it for the rest).
- Library sketches made for the laser say "This sketch is for Export for laser" instead of "Under-defined" / "No closed shapes yet".
- The first part in an empty Part Studio is zoomed to fit when you accept it.
- Plane names are faint while sketching, so they don't clash with the sketch's badges.
- Hole dialog: diameter and depth come before the other options.
- The Design library remembers your last search for the session.
- Press ? for a sheet of every keyboard shortcut.

## v0.166 — Assemblies and drawings tidied
- An assembly copy can now change every copy of its part at once ("Change every copy"), as Onshape's Replace all instances — handy after re-making a part.
- Auto dimension on an assembly drawing adds just the overall sizes instead of every edge of every part.
- Auto dimension no longer prints chained sizes on top of each other on small parts (it uses tidy ordinate numbers there), and a centred hole's size points away from the other dimensions.
- Balloons on assembly drawings stay inside the border, off the title block, parts list and other views.

## v0.165 — Extrude a face, Ctrl+A, useful right-click menus
- Extrude a part's flat face directly (click it, Shift+E): a boss, or with Remove a pocket — no sketch needed. It follows the face when the part changes.
- Ctrl/⌘+A selects everything in a sketch, every part in a Part Studio, every copy in an assembly — never the page's text.
- Right-click a face for New sketch on this face, Extrude, View normal to, Hide / Show only this part, Fit; right-click empty space for Fit, planes and views.
- Draft started with a block's top face picked uses it as the neutral plane; engine errors are always in plain words now (no more "Standard_ConstructionError").
- Shift+W opens Revolve.

## v0.164 — A calmer 3D view
- The 3D view is now drawn only when something changes, instead of non-stop. With nothing happening it uses no drawing time at all — kinder to laptops' batteries and iPads, and big sketches feel smoother.
- Everything still follows at once: turning, zooming, hovering, editing, sketching and previews.

## v0.163 — Engine restart and polish
- If the geometry engine stops part-way (for example out of memory), JuraCAD says your design is safe and offers "Restart the geometry engine", which rebuilds everything. A rebuild running for minutes offers the same.
- iPad: the touch bar is one slim row instead of two rows over the model.
- Fillet shows just Radius (Variable does different radii); older fillets with a far-end radius keep their box.
- Select other tells look-alike rows apart ("Flat face of Part 1 (top)"); its heading is readable.
- The top bar says "Not saved" in full at 1280 px; the feature search box is indented.
- Auto dimension: no stray dimensions where rounded edges start, and two radii at one centre no longer print on top of each other.
- Design library: a row of heading chips jumps to Puzzles, Fixings, Storage…
- Dark mode: plane labels are easier to read.

## v0.162 — Bézier curves in sketches
- New sketch tool: **Bézier curve** (in the Spline list). Click control points; the curve starts at the first and ends at the last, pulled towards the ones between. Click the last point again, or press Enter or Esc, to finish.
- Its control points are joined by construction lines you can drag, dimension and constrain — the curve follows.
- Extrude, Trim, Split, Extend, Offset and Export for laser all work with it.
- Enter now also finishes a spline you're clicking.

## v0.161 — Small conveniences
- Right-click a sketch dimension: "Edit value…" (the same as double-clicking it).
- Mass properties and Measure can be made small — a chip with the first number; click it to open them again.
- Filament colour names show in full in the colour menus.
- Error messages are red everywhere; a failed island height download shows in the big panel with Try again.
- Clearer wording in the puzzle windows.

## v0.160 — Display states
- Views menu: save what's hidden, see-through and coloured (and whether an assembly is exploded) under a name, and flip back to it with one click — e.g. "Lid off", "Inside view", "Everything".
- Update, rename or delete a saved display state; they're kept in the file.
- Assemblies: right-click a part → Make see-through.

## v0.159 — Your own words on a puzzle base
- The Island puzzle window has **Name on the base** and **Details line** boxes by "Make a base in JuraCUT", filled in for you and free to change.
- For a grid reference or a map file, JuraCAD suggests the words: a loch the area is about (with its depth if the map has it, else its area), the highest named summit, the nearest place, or the grid reference. "Other suggestions…" lists the rest.
- What you type is kept for the session and saved in presets.

## v0.158 — Faster rebuilds
- Changing a feature near the end of the list, undoing, or adding a feature is now nearly instant, even with springs and other slow shapes: JuraCAD picks up from just before the change instead of rebuilding everything.
- Parts that come out the same aren't meshed for the view again, and their check results are kept, so Claude's "describe design" is quick too.
- Nothing you see changes — only the time it takes. Add `?noRebuildCache` to the address to build everything from scratch as before.

## v0.157 — Bug hunt: 3D features
- Accept now waits until you've picked what Enclose, Offset surface, Boundary surface, Curve pattern and Sweep need.
- A new Sweep picks a sketch of open lines as its path, not a later closed shape.
- A Hole that no longer drills anything (the part moved away from its points) now says so.
- Clearer message when a sweep's path doesn't start on its profile.
- Claude: a sketch plane offset can't be a variable (it wouldn't follow); it suggests a Plane feature instead.

## v0.156 — Hems like Onshape's, and tabs that make room
- Hem has types: **Straight** (folded flat, or round an inner radius) and **Rolled** (rolled round past half a turn).
- A hem's length is measured from the outside of the fold, as in Onshape. Older hems keep their old sizes.
- **Outer** lines the hem's fold up with the edge, so the sheet keeps its size.
- The flat pattern, laser files and bend lists include each hem's fold.
- Hems that would run into each other at a corner, or onto an edge that's already bent, say so.
- Tab: new **Cut it out of the walls it runs into**, so overlapping metal isn't in the flat pattern twice; tabs that don't touch their wall or run into a bend say so.

## v0.155 — Sketching fixes
- Extend, Trim, Split, Offset and Mirror now work when you click right by a line's end (Extend used to refuse exactly there).
- Trimming a circle between lines that touch it (tangent lines) leaves an arc, instead of deleting the whole circle.
- A slot drawn nearly level or upright is kept level or upright, as lines are.
- After typing a line's length while drawing, the next line starts from where that end moved to, and typing a length no longer swings the line before it round.
- Tangent arcs offer their radius to type, like the other arcs.
- On a tablet, the H/V marks no longer cover the size you're typing.

## v0.154 — The puzzle base names the highest summit, as the island cards do
- "Make a base in JuraCUT" sends the details worded like Coast & Contour's island cards: where it is, then the highest summit by name and height (e.g. "BEINN AN ÒIR 785 m") — no more "Highest point".
- Summits come from the cards, the well-known peaks and peaks named on the map; with none, "HIGHEST POINT" and the height.

## v0.153 — The base's window matches your real Jura base
- "Make a base in JuraCUT" now makes the window from your real Jura puzzle and the window you trimmed to fit it: the puzzle's pieces as printed, pushed together, with 0.2 mm of room all round. Checked against your own print and window, it matches to within 0.05 mm along most of the outline, and the same on every side.
- The "Base fit gap" box is now "Room round the puzzle in the base" (usual 0.2 mm). More room makes the window bigger by the same amount all round. The old base fit gap made tall puzzles' windows several mm too long, so it's gone (a preset's old base fit gap is ignored).

## v0.152 — Base fit gap for the puzzle base
- The Island puzzle window has a **Base fit gap** box (0.13 mm at first) by "Make a base in JuraCUT". The base's window is made as if the puzzle were printed with that fit gap, with its pieces pushed together, and JuraCUT cuts it exactly to that. A smaller base fit gap makes the window bigger.
- The window shows how big the base's window comes out.
- The base fit gap is remembered, and saved in presets.

## v0.151 — Linkages in assemblies
- Closed loops of mates (four-bar linkages, slider-cranks, parallel clamps, a part fastened between two fixed parts) are now solved properly: every mate is met at once, on the same branch it was put together on.
- Drag any part of a linkage by a point and the whole linkage follows the pointer, every joint staying joined.
- A mate amount set by a variable drives the linkage; limits stop it where they should.
- When a loop can't close, the mate says so in plain words and names the other mates in the loop (or the limit in the way).
- Claude's describe_assembly lists the loops and says they close.

## v0.150 — Drawing and assembly fixes
- Auto dimension no longer measures to where rounded corners meet flat sides (a 60 mm plate with R4 corners gets 60, not 4 / 56 / 60).
- Auto dimension spreads ordinate numbers that would print on top of each other.
- Choosing another part for a drawing takes the old part's dimensions off (Undo brings them back).
- Rib and Move / copy keep ✓ greyed until there's something to make or move.
- Mate dialog: the limit boxes are full width (the highest limit was cut off).
- Claude: pattern copies described as following their original; clearer advice when a mirror would break.

## v0.149 — Everyday fixes: fillets on boxes, dialogs, drawings
- Rounding the upright edges of a box drawn as a rectangle works again (it could fail at any radius); older designs are fixed too when opened.
- Long feature dialogs (Linear pattern, Sweep, Frame) open with their name, ✓ and ✕ in sight, and keep them in sight as you scroll.
- Auto dimension gives a plate rounded at every corner its overall size, and places holes from its edges.
- A pattern or mirror of a hole that misses the part now says which copies cut nothing.
- Boolean, Split and Loft wait for their parts or shapes before ✓ can be pressed.
- Delete face's message no longer ends with "(at touches)".
- Shell no longer takes a click on its own preview's inside faces (which made it fail).

## v0.148 — Wrap onto cones
- Wrap now goes onto cones too (a lamp shade, a cup, a cone-shaped hole): the drawing is unrolled exactly onto the cone, so its sizes are kept.
- Raised, Engraved, Marked and Surface all work on cones; Move round slides the shapes round the cone at the same height.
- Clear messages when shapes would reach past a cone's tip, go more than once round, or go too deep.
- Claude can wrap onto cones as well.

## v0.147 — A Save window every time

- **Save asks where and what to call it**, every time, as JuraPDF does. In Chrome and Edge the computer's own Save
  window opens at the file you last saved or opened, so saving over it is one click and saving a new copy is just a new
  name. Safari and Firefox now show JuraCAD's own Save window to type the name before it goes into your Downloads
  folder, so saving no longer quietly makes "Design (1)", "Design (2)"… Save and Save as are now the same thing.

## v0.146 — A puzzle base without the gap at the top · commit `5e36d99`
- The Island puzzle window now shows the puzzle's size with its pieces pushed together ("Pushed together: …"), as they close up when it stands in a base.
- "Make a base in JuraCUT" sends that size (and shape), so the base's window fits the puzzle snugly and no gap gathers at the top when it's on its stand.

## v0.145 — A base shaped to the coast
- "Make a base in JuraCUT" now works for island puzzles that follow the coast (no sea, or a border of sea): JuraCUT gets the puzzle's own outline, so the base's window is cut to the island's shape instead of a rectangle.
- "Sit in a base" works without any sea too: the land at sea level comes out as high as the frame board is thick.
- The finished size shown is the box round the puzzle's outline.

## v0.144 — The sea sits flush with the coast
- The island puzzle's border of sea and rectangle of sea now sit level with the land at sea level — no step down at the coast.
- New tick "Sea a step below the coast" (off; 1 mm) brings back the old step, handy for low coasts printed in one colour.
- Sit in a base: with the sea flush, the base is the sea's height, so the land rises straight from the sea.

## v0.143 — Scotland with or without Shetland
- Island puzzle: Scotland has a new "Shetland (with Fair Isle and Foula)" tick, on at first. Untick it and Shetland is left out and the area ends just north of Orkney, so the rest of Scotland prints about 30% bigger.
- Unticking St Kilda now also pulls the area's west side in to the Outer Hebrides.
- Presets remember both ticks.

## v0.142 — The usual puzzle colours: a Marine Blue base and a Midland band
- The Island and Mountain puzzles start in your colours: a Marine Blue base, then Lowland (Dark Green), a new Midland (Dark Brown), Upland (Nardo Gray) and Snow (Ivory White), all PLA Matte.
- Band heights follow the ground: Midland from 26% of the highest point, Upland 43%, Snow 49% (Arran: 230, 380, 430 m); the mountain's snow still starts at the snow line.
- On the island the base and the sea are the same Marine Blue, so they share one filament: seven filaments in all with paths and roads.

## v0.141 — Scotland and its isles, and a base to sit the puzzle in
- Island puzzle: "Scotland and its isles" — from the Mull of Galloway to Shetland and out to St Kilda, England cut away along the Border and Ireland across the North Channel; it starts as a rectangle of sea with the lochs pressed in.
- Very big areas get their big lochs from OpenStreetMap in pieces (paths and roads would be far too many).
- New "Sit in a base": the sea's top printed at a set height (3 mm to start), so the puzzle sits flush in a laser-cut frame.
- The finished puzzle's size is shown plainly, with "Make a base in JuraCUT" to make that frame.

## v0.140 — A rectangle of sea, and all of Britain and Ireland
- Island puzzle: a new Sea choice, "Fill the whole rectangle" — the whole area is printed with flat sea round every island, so even the smallest islands (Shetland's, Orkney's) are held in one rectangular puzzle.
- "Great Britain" is now "Britain and Ireland": all of Ireland is in (untick it for Great Britain alone), France is always cut away, and the Channel Islands can be ticked in.
- Very big areas get their coastline from OpenStreetMap in pieces, shown as "7 of 103 pieces…", each kept in your browser for next time; you can stop and use the heights instead.

## v0.139 — Isle of Man: the real coastline again, and no more flooded coast
- The Island puzzle uses OpenStreetMap's coastline again: one of the two map servers is broken and answered with an error page, which was taken as "no coastline here" (and remembered for a month), so islands were shaped from the heights alone. On the Isle of Man that joined the Calf of Man on by land and made Langness a blob.
- The Calf of Man is now its own island, with Calf Sound printed as sea (untick it to leave it out).
- The border of sea no longer floods a thin strip of the coast down to sea level — narrow headlands like Langness keep their full shape.

## v0.139 — Laser files arranged for Bambu Suite
- Export for laser now uses Bambu Suite's three kinds of line: every cut is red ("Laser cutting") — holes and outlines alike, holes listed first so they're cut before the outline round them; score lines are blue ("Laser line engraving"); engraving is black ("Laser fill engraving"). Before, holes were blue and score lines green, so Suite treated holes as something other than cuts.
- The DXF has three layers to match: CUT, SCORE and ENGRAVE.
- The Laser panel's colour key and instructions say which Suite process each colour is, and how to set them all at once with the Color selection tool.
- The same as JuraCUT v0.48, so files from either app look the same in Suite.

## v0.138 — Wrap words and logos round a rod, exactly
- Wrap now rolls a sketch's shapes (words too) — or flat faces — exactly onto a round face, keeping their size round it, like Onshape's Wrap.
- Choose Raised, Engraved, Marked (just splits the face along the outlines) or Surface.
- Shapes land where you draw them over the rod; pick just some areas of the sketch, and move, turn or mirror them with the boxes.
- Works inside holes too, and follows the face when the part changes size. Shapes that would hang off the face, or engrave nothing, are refused with a plain message.
- Claude can add wraps.

## v0.137 — Isle of Man: the Calf of Man, and a clearer coast with a border of sea
- Isle of Man: the Calf of Man is a nearby island you can tick (ticked at first, as it was always in); Langness, St Michael's Isle and the rest of the island are always kept.
- With a border of sea, printed put together, the window says how much smaller the border makes the island (and at what scale). The island's detail is the same, only smaller.
- The border's sea now sits 1 mm below the coast (was 0.6 mm), so low coasts like Langness and the Point of Ayre stand out.
- Small islands down to about 2 × 2 mm on the puzzle are kept (only smaller specks are left out, and the window says so).

## v0.136 — Puzzle presets
- Island, Mountain and Photo relief puzzles: save your choices as a named preset and load them next time (the heights load straight away).
- A preset can be the one the window opens with.
- Save presets to a file and open them on another computer.
- A preset made from a map file or picture asks you to choose the file again; a list island that's no longer there is said plainly.

## v0.135 — A border of sea round the island, and nearby small islands
- Island puzzle: a new "A border of sea round the coast" (on, 10 mm) prints a flat band of sea following the coast's shape, a layer below the land. Where two coasts are within the border the gap fills with sea, but land is never turned into sea. Inlets and sea lochs come out as sea. Pieces and dovetails are cut across land and sea, so narrow bits of land get more to hold on to.
- In colour, the sea is on the same blue filament as the lochs; it shows blue in the top view and 3D preview.
- With a border of sea the base must be at least 2 mm thick, so the sea can sit below the coast.
- "Include nearby small islands": tick Holy Isle or Pladda with Arran; Raasay, Rona, Scalpay, Soay or Pabay with Skye; Ulva, Iona and others with Mull; and Lewis and Harris's islands. With the sea border on, they join the puzzle through the sea. Unticked (the usual), islands come out as before.

## v0.134 — Small fixes: nearer colours, the touch toolbar and Move face's arrow
- Material box: PETG Matte and ABS now get greener greens for the lowland (Avocado Green and Olive) instead of browns, as colours are matched by shade as well as closeness.
- Touch screens up to 1400 px wide (an iPad Pro sideways) get the touch toolbar, so nothing is cut off.
- Move face on a hole or boss: the arrow in the view no longer jumps back and forth while you drag it.
- The aux-nozzle note in the puzzle windows has its missing space back.

## v0.133 — Breakaway layers with colour, a Material box and the X2D's aux nozzle
- Mountain puzzle: "All in one go, with breakaway layers between" works with colour bands too (it was always greyed out, as the window starts in colour bands); the breakaway filament gets the next free slot. Full colour still can't, and the window says why.
- Put together, the puzzle now fits the bed at 100% (it used to say it didn't fit).
- Two-nozzle printers: "Breakaway layers on the second (aux) nozzle" (on for the X2D). The puzzle is kept clear of the strip the aux nozzle can't reach (the X2D's left 20.5 mm) and under its height; the file asks Bambu Studio to use the aux nozzle, and the window says how to set it by hand if Bambu Studio puts everything on the main nozzle.
- New Material box (Mountain and Island windows): PLA Basic/Matte, PETG HF/Basic/Matte, ABS or ASA. The usual colours move to that line's nearest Bambu colours, the colour picker opens on it, names read like "White (PETG HF)", and the breakaway advice matches (Support for PLA/PETG, or PLA Basic, for PETG). PLA files are unchanged.

## v0.132 — Move holes and bosses
- Move face › Translate now moves a whole hole or boss: pick its faces (wall, floor, chamfer…), and it slides across to the new place, the old place filled in. Slid along its own axis, a hole goes deeper or shallower and a boss taller or shorter. Several holes can move together.
- Move face › Rotate turns a hole or boss about an axis square to its face.
- A new Translate starts in a direction that works (sideways for a hole, straight out for a flat face), and the drag arrow sits at the hole's opening.
- Moves that would go wrong are refused with a plain message: out of the part, into another hole, a rounded foot moved up or down, or a move that changes nothing.
- Claude can move holes too.

## v0.131 — Everyday modelling fixes
- Your first Extrude or Loft after making a Plane (or mate connector, or measured variable) now starts on "New" instead of failing on "Add".
- Fillet and Chamfer: while you click edges you see the part as it was, so picked edges stay lit and clicking one again takes it off; variable fillet radius points can be clicked anywhere on an edge. A radius that can't work says so straight away and Accept waits.
- Extrude, Revolve and Sweep wait until something is picked, and no longer start on a sketch that's already used up.
- In a sketch, a plane's line you clicked by mistake can't be turned into real geometry.
- Slot on a curve's dimension now shows the slot's full width; dialogs show "what to click" as a plain hint, not a red error; sketch messages clear on undo; the 3MF filament list names the app's own swatch colours.

## v0.130 — Puzzle windows quicker, iPad toolbar fits
- Island puzzle "In one piece" no longer freezes the window for a minute: the view from above is drawn in a moment.
- "As many pieces as will print well" uses less memory while it searches.
- The puzzle 3D previews (and Enlarge) now show the whole model instead of cutting off its corners.
- One-piece wording: the windows talk about "the model", and a single plate has one download button.
- On an iPad held sideways the Part Studio toolbar now fits (icons only, a few groups joined); upright it still scrolls with the arrows.

## v0.129 — Measured variables
- New: Variables ▾ › Measured variable (as in Onshape). Give it a name and click things in the view: it measures a distance (shortest, or along X/Y/Z), the length of edges, a diameter or radius, or an angle, and keeps that number up to date as the model changes.
- Features and sketch dimensions after it in the list can use its name, e.g. a depth of "width / 2". Its value shows on its row and in the Variables window.
- Using it above where it is, from another Part Studio, or with a name that's already taken is refused with a plain message.
- Claude can make them too.

## v0.128 — Puzzles in one piece
- Island puzzle and Mountain / Photo relief puzzle: a new choice, "In one piece (a solid model, not a puzzle)", makes a single solid model instead of a jigsaw — no cuts, dovetails, cubes or keys.
- Map marks, flat lochs, the snow line, colour bands and full colour all still work on the one-piece model.
- It's sized to fit your printer's bed (up to 100%), centred, clear of the no-print corner and the prime tower, on one plate. Islands lying beside the main one come out as pieces of their own.
- Puzzle-only settings (piece or cube size, fit gap, pattern, pull apart) are hidden while it's chosen.

## v0.127 — Big coastlines come through
- Island puzzle: for big islands such as Lewis and Harris, both OpenStreetMap map servers are now asked at the same time and the first good answer is used; big coasts get up to 2½ minutes instead of being cut off at 35 seconds, so their sea lochs stay open. One server refusing no longer throws away the other's answer.
- While it waits, the note under the map counts the seconds.
- Each coastline is remembered in your browser for a month, so a big island is only fetched once.

## v0.126 — Two layers of blue on big lochs too

- Big lochs with a narrow neck (like Mull's) now get the same two-layer piece of blue filament as smaller lochs, instead of falling back to painted blue.
- Fixed some colour-band pieces that came out with tiny gaps where a colour change sat exactly level with flat ground or a wall. They now come out whole.
- Puzzles without these problems come out exactly as before.

## v0.125 — Flat lochs on the island and mountain puzzles

- Lochs and lakes on the map are now flat: the ground under them is built up (or taken down) to one level, instead of following the land's contours.
- Each loch's level sits exactly on a print layer.
- In colour bands, the water is now its own two-layer piece of blue filament instead of being painted, so the blue doesn't run several layers down. This follows the layer height you choose.
- Rivers are still painted, and puzzles with no lochs come out exactly as before.

## v0.124 — Lewis and Harris, just the main island

- **The Island puzzle's Lewis and Harris is the main island only**: Scalpay, Taransay, the Shiant Isles, Great and Little
  Bernera, Scarp, Berneray, Eilean Chaluim Chille and the other islets are left out, and so is North Uist. Lewis and
  Harris stay one piece, with Point, Huisinis and the Tarbert isthmus kept.
- **Its sea lochs stay sea**: Loch Seaforth, Loch Erisort, Loch Leurbost, Loch Shell, East and West Loch Tarbert, Loch
  Resort, Loch Roag and Little Loch Roag are never filled in as land.

## v0.123 — Isle of Mull, just Mull

- **The Island puzzle's Isle of Mull is mainland Mull only**: Ulva, Gometra, Inch Kenneth, Iona, Erraid, Calve Island and
  the Treshnish Isles are left out, as are Morvern and Coll.
- **Its sea lochs stay sea**: Loch Spelve, Loch Don, Loch na Keal and Loch Scridain are never filled in as land, laid out,
  put together or trimmed.
- **Isle of Wight and Anglesey** are kept whole and on their own even if the height data joins them to the mainland
  across the Solent or the Menai Strait.

## v0.122 — As many puzzle pieces as will print well

- **New tick box in the Island and Mountain puzzle windows: "As many pieces as will print well".** It tries piece (or
  cube) sizes for you and picks the one giving the most pieces that still print well — every piece held by at least
  two dovetails, tabs thick enough to hold, each piece one solid — and says the size, the count and why it stopped.
- **Island pieces can now be as small as 10 mm** (was 15). Most islands give the most pieces at about 12 mm — around a
  third more than at 15 mm. Smaller than that, pieces too small for two dovetails join up, so there are fewer.
- The Mountain puzzle's search runs in the background, so the window stays usable.

## v0.121 — Colour single faces, and every Bambu filament

- **Colour a face**: right-click a face → "Colour this face…" (or several picked faces at once). The colour stays on its
  face when the design changes. "Back to the part's colour" and "Clear face colours" undo it.
- **Bambu filaments in every colour picker**: about 300 colours from Bambu Studio's own list, grouped by material
  (PLA Basic, Matte, Silk+ and more, PETG HF/Basic/Translucent, ABS, ASA, TPU, PC, nylon), plus your own colour — for
  parts, faces and the Island/Mountain puzzles.
- **Multi-colour 3MF**: Export and the 3D print panel's slicer file give each colour its own filament and paint the
  coloured faces, ready for Bambu Studio's AMS; the message lists the filaments in loading order. STEP files carry
  face colours too.
- Claude can colour faces with `set_appearance` (`faces`).

## v0.120 — Measure and Mass in assemblies

- **Measure works in assemblies**: click faces, edges or corners on the copies, even mirrored ones, ones inside
  sub-assemblies and ones drilled by assembly features, to get the distance, closest X/Y/Z, angle, length, area or radius.
- **Mass works in assemblies**: the whole assembly, or the copies you pick, each weighed in its own part's material
  (or one material / a density you type), with the centre of mass and overall size. In an exploded view the numbers
  are for the parts put together.

## v0.119 — Edit sketch patterns, chamfers by arcs, rounds onto circles

- **Sketch patterns can be changed after they're made**: select a copy → Edit pattern… to change the count, spacing,
  direction or second direction. Copies already there keep their dimensions, and the spacing can be a variable.
- **Sketch Chamfer works where a line meets an arc**, or where two arcs meet.
- **Round between two curves takes circles**: a circle another line crosses is cut into an arc (handy for keyholes).
- **Diameter dimensions for revolve profiles**: dimension a point to a construction line and put the number on the far
  side to get the diameter across it.

## v0.118 — Insert SVG into a sketch

- **Insert SVG** in the sketch toolbar, beside Insert DXF: an SVG's lines, circles, arcs, ellipses and curves come in as
  exact sketch shapes at their true size — Inkscape (mm), Illustrator (points), Cricut and JuraCAD's own laser files.
- Hidden layers are skipped and copies filled in; text can't come in (turn it into paths first — Inkscape:
  Path › Object to Path). Very big drawings (300+ shapes) say that extruding them all at once is slow.
- Sketches with thousands of shapes are much quicker to work in.

## v0.117.1 — Everything fits on screen

- **Top bar**: Export, Settings and Help no longer disappear between about 1000 and 1235 px wide (iPad on its side
  too) — the buttons turn into icons (with their names on hover) instead, and the bar checks it really fits.
- **3D print and Laser panels** scroll instead of squashing; the Laser panel's Save buttons stay at its foot.
- The status line, Measure/Mass, the iPad touch bar, the feature list's heading and the assembly panel no longer
  overlap each other or the side panels.

## v0.117 — Remove cuts into the part, holes by clicking, Accept waits for picks

- **Remove (and Intersect) from a sketch on a face now point into the part** instead of out into the air; flip it if
  you like and your choice is kept. A feature that changes nothing (a cut that misses, an add inside the part) says so.
- **Accept waits until you've picked what a feature needs** (edges for a Fillet, faces to leave open for an open
  Shell…) — hover the ✓ to see what to click. Features you're editing that already lacked a pick can still be accepted.
- **Hole: click a flat face to place holes there** (a sketch is made for you, one undo step with the hole). A new Hole
  no longer grabs an old, already-used sketch.
- **Nothing stays highlighted after Accept**, and a **linear pattern's spacing starts just past the part's size**
  (a 60 mm part → 72 mm) so the copies don't overlap.

## v0.116 — Drawings, sketch editing and the rollback bar

- **A new drawing shows the part you've picked**, else the biggest part in the Part Studio (not a pattern copy).
- **Editing an earlier sketch shows the model as it was then**: parts made later are hidden and parts changed later are
  see-through. Edges that didn't exist yet at that sketch (a later fillet's, a later hole's) can't be used, and it says so.
- **A slim rollback line always sits under the last feature** — drag it up to roll back.

## v0.115 — Sketch fixes: sizes, Esc and the toolbar

- **Typed sizes stick**: a size you type is kept — even the same as drawn, and when you click or tap on to keep
  drawing (iPad too). Enter finishes; a later Esc never removes a kept size. Line chains no longer pick up lengths you
  didn't type.
- **One Esc ends a chain of lines** (a second goes back to Select).
- **Tool keys work while a size box is offered** (L, C, R…) until you start typing; click into the box first to type
  a function like sqrt(.
- **The sketch toolbar fits at 1280 px** with nothing removed (Perpendicular, Tangent and Fix are under More relations).
- **Round has Shift+F**, as in Onshape, beside Chamfer.

## v0.113 — Import 3MF and OBJ files

- **Import** (and drag-and-drop) now takes **.3mf** and **.obj** files as well as STEP and STL. They come in as
  triangles, like an STL: Simplify, big-file reducing, Scale and File units all work.
- 3MFs from Bambu Studio and PrusaSlicer are read with their parts where the file put them (a Bambu part sits at the
  plate's middle — use Move to bring it to the origin); slicer-only parts (modifiers, negative parts, supports) are
  left out and a message says how many. A 3MF's own units are kept; OBJ files are read as millimetres.
- Not yet: 3MF colours, and OBJ files saved "Y up" (Blender's default) come in lying on their back.

## v0.112 — Maths in number boxes

- **Functions in every size box, sketch dimension and variable**: sin, cos, tan, asin, acos, atan, atan2, sqrt, abs,
  min, max, round, floor, ceil, log, log10, exp and pow — e.g. `40 * sin(30)` or `sqrt(2) * 10`.
- **Angles**: as in Onshape, trig works in degrees (`sin(30)` = 0.5); write `0.5 rad` for radians. Angle boxes and
  variables take `30 deg`, `30°` or `asin(0.5)`; a length box says so plainly if given an angle.
- Function names are offered as you type. Everything you've typed before works exactly as it did.

## v0.111 — Big STL files

- **STL files up to 2,000,000 triangles (250 MB)** can now be imported. Over 50,000 triangles, a file is reduced as it
  comes in — to about 25,000 by default (Less detail 10,000 / Most detail 50,000 in the Import dialog) — keeping sharp
  edges, holes and thin walls, and staying a closed solid that Simplify can still turn into real faces.
- Only the reduced shape is kept in your design, so it stays quick to save. STLs of 50,000 triangles or fewer import
  exactly as before.

## v0.110 — Mountain puzzle: a border that follows the land

- **The frame round a mountain puzzle now follows the land** in one smooth line all the way round — lower where the
  ground is low, taller where it rises, always at least 2 mm above the puzzle's edge — instead of each side being one
  flat height.
- **No steps**: every joint between frame pieces and every corner meets at exactly the same height. The front stays
  tall enough for the raised name and details, blending in and out.
- The window gives each side's height as a range, e.g. "15–26 mm tall at the front".

## v0.109.1 — Island puzzle: the coastline put together too, and fetched more reliably

- **Printed put together** now uses the same OpenStreetMap coastline as laid out (it was being dropped, bringing back
  filled-in sea lochs).
- **Fetching the coastline tries again** by itself, on a second map server if the first is busy, and a **Try again** button
  appears if it still can't be had. The note under the area picture says what's happening.
- Small, steep-cliffed islands no longer fail the coastline's check against the heights.

## v0.109 — Map puzzles start in colour, with your filaments

- **Island and Mountain puzzles open in colour bands**, set for **8 filament slots** on every printer (a 4-slot
  setting you chose is kept).
- **The usual colours** (Bambu PLA Matte): ground (base and sides) Dark Brown, Lowland Dark Green, Upland Nardo Grey,
  Snow Ivory White; water blue, paths red, roads black — 7 filaments in all.
- The bands follow the ground when an area loads; bands you change stay as you set them, and "Usual colours and heights"
  puts these back.

## v0.108 — Island puzzle: the coastline from OpenStreetMap

- **Land and sea now come from OpenStreetMap's coastline**, fetched by itself when an island is loaded; the heights only
  give the ground its height. Sea lochs and bays with narrow mouths stay sea — Loch Tarbert and Small Isles Bay on Jura,
  Lamlash Bay on Arran — instead of being filled in as land.
- A line under the area picture says when the coastline is used, or why not (then the puzzle is made from the heights as before).
- Tiny pools of sea too small to print are still filled, so pieces don't get pinholes.

## v0.107.0 — Mountain puzzle: print it put together

- The Mountain puzzle (and the Photo relief puzzle) has a new choice under **2. Size**: how to print it.
  - **Pieces laid out on plates** — as before.
  - **Each layer put together** — a plate per layer, every piece where it sits in the finished puzzle, so each layer
    comes off the bed as a ready-made jigsaw. Print them in order and stack them. Works with snow caps and colour too.
  - **All in one go, with breakaway layers** — the whole mountain on one plate, put together. Between each layer the
    printer lays a thin layer of breakaway support filament (Bambu's Support for PLA, in a spare AMS slot you choose), and
    fills each key's pocket with it, so the layers lift apart afterwards. Choose the layer height you'll slice with, so
    the breakaway layers line up with the print's own. For one colour or snow caps (not colour bands or full colour).
- Printed put together, the puzzle is sized to the middle of the bed (where Bambu Studio puts it), keeps out of the
  printer's no-print corner and leaves the back-left corner free for the prime tower — or tick "I'll turn the prime tower
  off" to make it bigger. Each piece comes with no brim and elephant-foot compensation on, so the gaps stay open.
- Not yet tried on a real printer: print a small test first.

## v0.106.1 — Island puzzle: Arran without Holy Isle · commit `123323e`

- **Isle of Arran** now keeps only the main island: Holy Isle and Pladda are cut away, and Lamlash Bay stays sea
  instead of being filled in as land.
- When an island can only be cut free across low ground (a sound the height data reads as land), the puzzle now says so,
  so you can check the shore near the cut.

## v0.106 — Island puzzle: open an OpenStreetMap file, and trim the area

- **"An OpenStreetMap file"** as the island's source: load a .osm export from openstreetmap.org. Its area is the puzzle's,
  and its paths, roads and lochs become the map marks straight from the file (boundaries too, when it has them).
- **Trim from the north / east / south / west**, as in the Mountain puzzle, for any source. A small map shows the whole
  area with the trimmed edges dimmed. An island the trim cuts into is kept; land off the edge of the whole area is
  still left out as before.

## v0.105.1 — Shell's Wall thickness box is back

- **Fixed**: the Wall thickness box was missing from Shell (and Thicken, Rib, Sheet metal and Gusset) since v0.60,
  so only the arrow in the view could change it. It's back, and a thickness that can't be used now says so instead
  of quietly using 2 mm.

## v0.105 — Sketches start in Select; hide all constraints from the right-click menu

- **Sketches start with the Select tool**, new or opened again, instead of Line.
- **Right-click in a sketch** (anywhere, empty space too): "Hide all constraints" / "Show all constraints" and
  "Hide all dimensions" / "Show all dimensions". A short note says hidden constraints still hold the shapes.
- **Right-click a constraint badge or a dimension's number** to pick it and open the menu (a held finger on a tablet).

## v0.104 — Smooth, solid paths and roads on map puzzles

- **Even grooves**: each path, track and road is now cut into the ground as an exact channel, the same width and depth
  all along its length — on slopes, across piece joins and round bends. No thin, shallow or broken stretches.
- **Clean colour**: the red (paths) and black (roads) paint fills exactly the channel, so the lines print as solid
  bands of even width instead of ragged triangles. The preview matches.
- **Tidied routes**: wiggles too small to print are ironed out, bends are eased, and where a path doubles back so
  tightly that its two sides would merge into a blob, it's smoothed across. Ends and your picked paths are kept.

## v0.103 — Puzzles: pick which paths and roads to keep

- **Island and Mountain puzzles**: on the top view, point at a path or road to see its name and length, and click
  (or tap) it to leave it off; click again to bring it back. Left-off lines show faint and dashed.
- "12 of 15 paths and roads kept", with **Keep all** and **Leave all off**. Arrow keys and Enter work too.
- What you leave off is gone from the grooves, the paint, the filament-change count, the preview and every exported file.
  Fetching the same area again keeps your choices for the session.

## v0.102 — Planes as sketch references

- **Top, Front and Right in sketches**, as in Onshape: where a plane crosses the sketch, its line can be snapped to,
  dimensioned to, used in relations (Parallel, Symmetric…) and as a mirror line or revolve axis.
- **Your own planes too**: a Plane feature's line follows when the plane moves (change its offset and the sketch moves with it).
- **The origin** can be used as a point in sketches that aren't on it (on a face or an offset plane).
- A plane that's deleted, suppressed or moved below the sketch is reported in plain words; the sketch stays where it was.

## v0.101 — Sketch: right-click menus, view options and quicker steps

- **Right-click menu in sketches**, as in Onshape: the relations that fit what's picked, Construction, Delete, Select other, Finish. On a tablet, hold a finger still.
- **Extrude and Revolve buttons in the sketch toolbar**: the sketch is accepted and the feature opens on it.
- **View options**: show or hide dimensions, relations and construction (Shift+P hides construction, which then can't be clicked either).
- **Centreline (diameter) dimensions** for revolve profiles: dimension to the axis and it measures the full width. Switch diameter ↔ radius without the shape moving.
- **Hover lighting**: what a dimension or relation badge controls lights up.
- **Relation keys work on any keyboard layout.**

## v0.100 — Sketch: chamfer, slots, elliptical arcs and grid patterns

- **Sketch chamfer**: cut a corner between two lines at an equal distance, two distances, or a distance and an angle.
  The rest of the sketch stays fully defined.
- **Round between lines that don't touch**, and "Equal to the first" for rounds and chamfers made one after another.
- **Slot on a curve**: draw a slot along any line, arc or spline. One dimension sets its width.
- **Elliptical arc** tool, whose ends join the lines you start and finish on.
- **Grid pattern**: sketch linear patterns can now go in rows × columns.
- **Drag to trim**: hold the button and sweep across the bits you want gone. One undo step for the lot.

## v0.99 — Sketch: drawing feels like Onshape

- Lines pick up Parallel or Perpendicular to a line you've just pointed at, and Tangent (or square) when you start
  from the end of an arc; a small badge shows what it will add. Shift still turns it off.
- Shift+A switches between a line and a tangent arc while drawing a chain; bringing the pointer back onto the last end
  and carrying on does the same.
- New Midpoint line tool: click the middle, then one end.
- Drawing with the mouse by press–drag–release now works.
- Fixed: a nearly level line could lose its Horizontal when its end lined up with another point; a double-click on a
  spline now finishes it.

## v0.98 — Sweep: Lock profile faces; Loft: guides that blend into faces

- Sweep's Profile control has "Lock profile faces", as in Onshape: along a part's edges, the shape keeps the same angle
  to the faces you click — a lip round a box's top edges stays square to its sides, round the corners too, and on round
  faces as well.
- A loft guide that's a part's edge can be set to "Match tangent", so the loft blends into the face beside it with no
  crease ("Use the other face" picks the face on the other side).
- Claude can use both.

## v0.97 — Merge scope: choose which parts a feature changes

- Add, Remove, Intersect and Hole (and patterns and mirrors of them) can now change only the parts you choose: untick
  "Merge with all" and click the parts in the view or the Parts list, as in Onshape.
- A piece added away from the chosen parts becomes a part of its own; parts not chosen are left alone by cuts.
- The choice follows a part when an earlier feature joins it into another.
- Claude can do it too.

## v0.96 — Loft: several guides, Connections, smooth ends on faces

- A loft can follow several guide curves at once; the shape between your sections bends to pass through every one.
- Guides also work between shapes on tilted planes and along a path.
- Connections, as in Onshape: choose which corner on each shape joins up, to set the twist — even from a square to a hexagon.
- Match tangent / Match curvature also work when the end shape is a sketch drawn on a part's face, so the loft blends in.
- Existing lofts, including ones with one guide, build exactly as before.
- Claude can use all of these.

## v0.95 — Simplify brings back more real faces from STL files

- Slanted holes and slanted cut ends come back as real faces with their true sizes (you can fillet or chamfer the rim).
- Where round shapes cross — two bars meeting in a T, a hole through a hole, a pin through a ball — the faces come back.
- Rounded edges that go part way round a corner (a rounded plate's or pocket's corners) come back too.
- The summary names them: "slanted hole Ø8", "curved edges where round faces meet".
- Threaded parts are tidied a little quicker than before.

## v0.94 — Scale imports and parts

- Importing a STEP or STL file: a Scale box and a File units choice (as in the file, mm, cm, m, inches, feet), with the
  size the part will come out at. Changing it doesn't read the file again.
- STEP files are read in the units they were made in; an STL drawn in inches can be brought in at its true size.
- Move / copy has a new "Scale uniformly" type: make any part bigger or smaller about its centre, the origin or a point
  you click, or make a scaled copy.
- A scaled part's thread marks and sheet-metal settings are left out, with a note saying so.
- Claude can scale parts and imports too.

## v0.93 — Sweep: fixes and Onshape's options

- Scale: the shape can grow or shrink along the path (cones, tapered springs), with or without a twist.
- Twist can be typed as an angle, a number of turns or a pitch, and turned the other way.
- Profile control as in Onshape: None, Keep profile orientation, or Lock profile direction (pick a direction).
- A part's flat face can be the shape that's swept, holes and all; surface sweeps can follow curves and part edges.
- Fixed: hollow sweeps along a helix or other curve; a twist with the shape part way along a path with sharp corners.
- A "Keep profile orientation" sweep with a stretch of path lying in the shape's own plane is now refused plainly
  (it used to make a paper-thin fin).
- Claude can use all of these.

## v0.92 — Loft: fixes and Onshape's options

- An Add, Remove or Intersect loft now works on every part it reaches, not only the newest one.
- Hollow (Thin) lofts, with the wall's thickness on one side, both sides or centred.
- A curve (helix, fit spline…) can be a loft's guide or path; curved faces and part edges can be shapes to loft between.
- New end choices: flared out along the shape's own plane, or along a direction you pick.
- Square ends between tilted shapes now work, and lofts that can't be made say which end or setting is the problem.
- Shapes all on one plane are refused plainly instead of making a flat, empty part.
- Claude can use all of these.

## v0.91 — Corners in assemblies, lofts and sketches

- While making a mate, click a part's corner: a Fasten between two corners puts the parts corner to corner (without
  turning one over), and the mate follows when the part's sizes change.
- A loft's start or end point can be a part's corner.
- In a sketch, Use on a part's corner brings in a fixed point that follows the part.
- Claude can mate parts at corners.

## v0.90 — Pick corners

- Corners of parts can now be picked in the 3D view: hover near one and a dot shows; click to pick it.
- Measure shows where a corner is, and the distance from it to a second corner, edge or face.
- Corners work for Extrude up to a corner, Plane points, Mate connectors and Move / copy's triad, and they follow the
  part when it changes.
- Select other lists corners first, and the Pick filter has Corners.
- Claude can use corners for planes and up-to-corner extrudes.

## v0.89 — "Final" tick when editing features

- Editing a feature now shows the Part Studio as it was just after that feature, as in Onshape. Later features are greyed
  and left out for the moment, so they don't get in the way of your clicks.
- Tick "Final" in the dialog's header to see the finished design with your change in place. It's remembered while the
  page is open.
- Cancelling an edit, or ticking Final without a change, brings the full design back straight away without rebuilding.

## v0.88 — Move face: offset any face, slide or turn faces

- Move face now has three types, as in Onshape. Offset (the usual one) moves faces in or out by a distance and works on
  round faces too: offset a hole's wall by −0.2 mm and a 10 mm hole becomes 10.4 mm — handy for printed fits.
- Translate slides flat faces along X, Y, Z or a clicked edge; Rotate turns them about an edge or a hole's axis.
- It says plainly when a move can't be made (a hole closing up, a face pushed through the part).
- Claude can move faces too.

## v0.87 — Variable fillet

- Fillet has a new Variable option, as in Onshape: set the radius at the ends of edges and at points along them, and the
  rounding changes smoothly (or in straight steps) between them.
- Click a picked edge near an end, or part way along, to add a radius point there; drag its arrow in the 3D view, or type
  the radius (a number or a variable) in the list.
- Claude can make variable fillets too.

## v0.86 — A quicker feature list

- Pick several features with Ctrl/⌘- or Shift-click, then suppress, delete, copy or put them in a folder together.
- F2 renames the picked feature in place; ↑/↓ move through the list (Shift picks more), Enter opens the one picked, Esc lets go.
- With a dialog open, Enter accepts it.
- The list's heading shows "N failed" / "N notes": click to go to each one in turn.
- Drag the rollback bar onto any row, or choose Roll to end from a row's menu.
- New features start with the options you chose last time (end type, hole kind, chamfer type and so on), for this session.

## v0.85 — Sketch: drag to move, turn and scale

- Pick some shapes and choose Move / copy: green handles appear. Drag the middle square to move them (it snaps onto points),
  the ring to turn them (15° steps) and the arm's square to scale them (Shift for any amount). A new Scale box is in the panel too.
- Typed turns now go round the middle of the shapes, and a turned rectangle stays a rectangle.
- A pasted copy snaps onto points, line middles and the origin as it follows the pointer (Shift to place it exactly).
- After drawing a rectangle, slot or ellipse, Tab goes from the width box to the height and Shift+Tab back.
- With Use, clicking a part's face brings in its whole outline and holes at once, ready to extrude.

## v0.84.1 — The size box by an arrow no longer steals your typing

- Just after a double-click on an arrow opened its size box, clicking straight into a box in the feature's panel could
  have the arrow's box take the typing back, so what you typed was lost. Moving to another box now closes the arrow's box.
- On a narrower window the "Saved" note in the top bar could be squeezed out of sight; it now shortens with "…" instead.

## v0.84 — More drag arrows, and type a size right by the arrow

- Draft, Hole, Move face, Offset surface and Extend surface now have drag arrows in the 3D view, like Extrude and Fillet.
- Chamfers with two distances, or a distance and an angle, now get an arrow along each face (and a curved one for the angle).
- Shell and Thicken arrows stay on their face when an earlier change moves it.
- An Extrude that goes "Up to…" shows a grey arrow that tells you why it can't be dragged.
- Double-click (or double-tap) an arrow to type its size right there. Variables and sums work, Enter sets it, Esc cancels.

## v0.83 — Mass properties and a friendlier feature list

- New Mass button (bottom right): weight, volume, surface area, centre of mass (marked in the view) and size of the selected parts, or all of them. Weigh them as their own materials, one material or any density; plastic parts also get a rough printed weight. Copy the numbers with one click.
- Measuring now gives the closest gap along X, Y and Z, and the length round a circular edge. It also has a Copy button.
- Search the feature list by name or kind (Esc clears).
- Hover a feature to see the faces it made light up. Double-click a face, or right-click it, to edit the feature that made it.
- Right-click menus in the feature list no longer go off the bottom of the window.

## v0.82 — Drag sizes in the 3D view

- Extrude, Revolve, Fillet, Chamfer, Shell and Thicken show an arrow in the 3D view while their dialog is open: drag it to change the size live, as in Onshape.
- Dragging an Extrude's arrow back past its sketch turns it the other way.
- Sizes snap to 1 mm (0.05 in) and angles to 1°; hold Shift for no snapping. A label by the arrow shows the value.
- Letting go is one undo step in the dialog (Ctrl+Z while it's open); Esc while dragging takes back just the drag. Typing, ticks and picks in these dialogs are undo steps too.
- A size that uses a variable shows its arrow greyed: type in its box to change it.
- Works with fingers on tablets: a finger on an arrow drags it instead of turning the view.

## v0.81 — Copy and paste in sketches

- Sketches: Ctrl+C / Ctrl+V (⌘ on a Mac) copy and paste shapes — the copy follows the pointer until you click, and keeps the relations and dimensions between the copied shapes. Ctrl+D duplicates. Works between sketches and designs; Copy and Paste buttons are in the sketch toolbar too.
- Sketches: with several things picked, drag any one of them to move them all together (if part of them is held in place, nothing moves and it says why).
- Typing a sketch dimension now offers matching variable names (with their values) — ↑/↓ and Tab or Enter to pick one.

## v0.80 — Map puzzles get their own locked tab

- The Mountain, Photo relief and Island puzzles have moved to a new "Map puzzles" tab in the Design library.
- The tab is locked with a password; once it's typed, that browser stays unlocked until you choose "Lock this section again".
- While it's locked, the library search doesn't show these puzzles. The maze box and burr stay under 3D printing › Puzzles.

## v0.79 — Trim the mountain, and a border for it

- Mountain puzzle: new sliders trim the area in from the north, east, south and west before it's sized to the bed, so what's left prints bigger. They work for the photo puzzle too.
- New "Border (frame round the puzzle)": a wall round the finished puzzle, as tall as the puzzle along each side. It comes in bed-sized pieces that lock together with lugs and is a download of its own.
- The border's front carries the mountain's name, height, grid reference and scale as raised letters on a second filament. You can change the words.

## v0.78 — More islands for the Island puzzle

- New islands: Ailsa Craig and Jura.
- Islay now comes without Jura.
- The Isle of Skye now comes without the mainland: the height data joined them at the Skye Bridge and Kylerhea, so it's cut free there.

## v0.77 — A little more room on the toolbar

- The toolbar's buttons sit a touch closer together, so the Part Studio toolbar fits a 1280-pixel-wide window with room to spare and no scroll arrows.

## v0.76 — A tidier toolbar

- The Part Studio toolbar fits a normal window without scrolling: related tools are grouped into dropdowns (Revolve/Sweep/Loft, Fillet/Chamfer…, Hole/Thread, Move and patterns, Boolean and part tools, Plane, connectors and curves, surfaces, frames, sheet metal, shapes, Library/Import, Variables/Configurations, 3D print/Laser/Picture).
- Each dropdown shows the tool you used last, so favourites stay one click away; Sketch and Extrude keep their own buttons.
- The sketch toolbar is tidier too (Slot and Polygon with Rectangle, Offset with Trim, Text with the inserts, rarer relations under "More relations").
- Undo, Redo, Section, Fit, Views and Pick are icons; long lists scroll on short windows; on a touch screen a long press opens a dropdown and its ▾ is bigger.

## v0.75 — No loose plugs or pinholes in island puzzles

- Island puzzle: a dovetail knob joined too thinly to its piece no longer prints as a loose plug; that dovetail is left out and the knob joins the piece around it.
- Island puzzle: tiny pinholes through pieces on low coasts are filled.

## v0.74 — Island puzzle fixes, 8 filaments and Bambu colours

- The puzzles' 3D preview is much bigger, and **⤢ Enlarge** fills the window with it (Esc to go back).
- No more holes through the island: low ground inside the coast (lochs held at sea level, gaps in the height data) is filled in as land, and blue with map water on. Big sea-level patches that look like sea lochs stay sea.
- Fixed the keyhole-shaped holes and thin slits by the coast: a dovetail that would make a piece come apart isn't used, thin necks of low coast are widened so every piece prints as one solid, and loose crumbs join the piece beside them.
- New "Lochs, lakes and reservoirs only" choice under From the map (and "No paths" / "No roads"): a smaller, quicker fetch, and no red or black filament.
- Colour bands know about two AMS units: choose 4 or 8 filament slots (8 on the X2D to start with), with richer usual colours that fit in 8.
- Every colour can be picked from Bambu Lab's real PLA colours (Basic, Matte, Silk+) by name, the usual colours are Bambu spools, and the filament list says which spool to load.
- Fixed a crash in full colour on very big pieces.

## v0.73 — Tidier map marks on the puzzles

- Island and Mountain puzzles: from the map, only lochs, lakes and reservoirs are shown in blue. Rivers, streams and tiny ponds are left out.
- Roads: motorways, trunk roads and A roads, as thin lines (or trunk roads only, or all roads).
- Walking paths are thin red lines, and only the main hill routes: signed walking routes, mountain paths, and paths and public footpaths that climb at least 150 m. Pavements, paths in towns, park strolls and forestry tracks are left out.
- New choices under "From the map": "Lochs, lakes and reservoirs only" / "With rivers and streams too", "Main hill routes only" / "All paths and tracks", "Main trunk roads only" / "Main roads (A roads)" / "All roads". The "all" choices look exactly as before.
- Tidy paths and roads are pressed in as 0.6 mm lines, 0.4 mm deep, so they print neatly.

## v0.72 — More curves, and sketches that use them

- Sketches can Use, snap to and pierce 3D curves (helix, bridging curve, fit spline…), and follow them when they change.
- New curve types: Offset curve (move edges across a face), Isocline (where a face slopes at a set angle) and Trim curve (cut a curve back to where it meets something).
- Claude can make the new curves too.

## v0.71 — Frames along edges and curves, three-way mitres, cut lists on drawings

- Frames can follow part edges and curves (such as a helix), mixed with sketch lines; along a helix the profile keeps facing the middle.
- Where three or more frame lengths meet (a cube's corner), the corner can be mitred.
- New Cut list table for drawings: the frame lengths, how many, profile and end cuts, kept up to date (also in PDF, SVG and DXF).
- Claude can do all three (frame `edges`/`curves`, three-way `"mitre"` corners, `add_drawing_note` `cut_list`).

## v0.70 — Assembly fillets, chamfers and Edit in context for Claude

- A pin mated into a hole drilled in an assembly now stays in the hole when a Part Studio change moves the drilled part.
- New Fillet and Chamfer in assemblies: round or bevel edges of the parts there (holes drilled in the assembly too), in that assembly only.
- Deleting an assembly hole also deletes the fillet or chamfer of its rim (and only of its own rim).
- An older file with assembly holes may show as unsaved right after opening, if its drilled parts get moved to where their mates now put them.
- Claude can make assembly fillets and chamfers, and set up and remove Edit in context.

## v0.69 — Holes and cuts in assemblies, and Edit in context

- New in assemblies: **Hole** and **Cut** drill or cut through the parts in the assembly at once (e.g. two plates mated together). Only that assembly's copies are cut; the parts themselves don't change.
- Exports, drawings, the clash check and the parts list of the assembly use the cut parts ("… (modified in assembly)").
- A new **Assembly features** list: choose which parts each cut goes through, switch it off, or delete it.
- **Edit in context**: right-click a part in an assembly to open its Part Studio with the assembly's other parts shown faint around it. Sketch on them, snap to them and Use their edges. **Update context** picks up where they've moved to.
- Holes made in a sub-assembly show wherever it's used; you can mate pins and bolts into holes made in the assembly.
- Claude can drill and cut through parts in an assembly too (`add_assembly_feature`).

## v0.68 — Pick filter, Select other, named views, copy and paste

- **Pick** (selection filter) next to Fit: choose whether clicks pick faces, edges, whole parts, planes or sketches. Selection boxes follow it too.
- **Select other**: right-click without dragging, or hold the mouse still, to list everything under the pointer, nearest first. Hover a row to see it, click to pick it. On an iPad or other touch screen, a long press in a Part Studio opens it.
- **Views**: save the way you're looking at the model under a name, and go back to it later. Each Part Studio and assembly has its own views, saved in the file. You can also use them in Save a picture.
- **Copy and paste features**: Ctrl+C and Ctrl+V in the feature list work in the same Part Studio, another Part Studio or another design. Sketches come along with the features made from them, and missing variables are offered.

## v0.67 — Drawing extras

- **Crop view**: crop a drawing view to a rectangle or a shape you click round; lines, dimensions and marks outside are hidden.
- Revisions can say who made and approved them (BY and APPROVED columns).
- Drawing standard **ISO / ANSI** (ANSI numbers read across); first- or third-angle stays its own choice and never moves your
  views unasked.
- **Decimal comma** on every number the sheet works out, and **inspection balloons** with numbers that stay put.
- Your own **title block entries** (Finish, Checked by…) and **drawing templates** kept in the browser, for new drawings.
- Put a **table from a CSV file** on a drawing.
- Claude can add revisions, crop views and set the drawing standard and title block entries.

## v0.66 — Boundary surface and Face blend

- New **Boundary surface**: a surface through curves round its edges in two directions (part edges, 3D curves or sketches).
  An edge can carry the face beside it on smoothly, or bending the same way; at a solid's edge you choose which face, and a
  note says which was used. It follows its curves exactly.
- New **Face blend**: a rounded blend rolled between two sets of faces on any parts or surfaces. Surfaces are trimmed and
  joined to it (if they can't be trimmed cleanly you get the blend on its own, with a note); faces of one solid that meet are
  rounded like a fillet. A note says which side the ball rolls on; Flip changes it.
- Claude can make both.

## v0.65 — Frames

- New **Frame** tool, like Onshape's: aluminium extrusion (2020, 2040, 3030, 4040), box section, angle, round tube, flat bar,
  timber or your own profile along sketch lines — one part per length. Lines that carry on straight through a joint stay one
  length, and rails ending on a post stop at its side.
- Corners mitred, butted (the longer length runs through, or choose) or coped, with an optional gap.
- **Trim frame** cuts lengths back to a plane, face or part; **Gusset** adds a corner plate, at corners and T joints.
- **Cut list**: lengths, end angles, quantities, weights and totals to buy — save it as a spreadsheet (CSV).
- Claude can make frames and read the cut list.

## v0.64 — Island puzzle: print it put together

- The Island puzzle can be printed put together on one plate ("Print it put together (in place)"), so the island can be as big as the bed.
- Each piece comes into Bambu Studio with no brim and elephant-foot compensation on, so the pieces don't fuse. The gap between pieces is about 0.3 mm.
- It's sized for the middle of the bed (where Bambu Studio puts it), clear of the X1/P1's no-print corner and within one nozzle's reach on the H2D.
- In colour, the window says where the prime tower goes; if there's no room for it, you can turn the tower off in Bambu Studio and keep the island full size.
- Colour bands and full colour work in this mode too; bands are counted as one plate.

## v0.63 — 3D curves; sweep along curves and edges

- New Curves tools, like Onshape's: Helix, Projected curve, Bridging curve, Composite curve, Fit spline and Intersection curve. They show as lines you can hide with the eye.
- Sweep along a curve or along part edges you click, not just a sketch — sweep a circle along a helix for a spring.
- Curve patterns can follow a curve or part edges too, and a "Square to an edge" plane can sit on a curve.
- A sweep kept facing one way that would turn edge-on (and come out flattened) now says so instead of making a broken part.
- Claude can make curves and sweep along them.

## v0.62 — Loft like Onshape's

- Loft sections can now be a flat face of a part (click it), one area of a sketch, or a point at either end (cones, pyramids, rounded noses).
- Choose how the loft leaves its first shape and reaches its last: square to the shape, a rounded tip, or carrying on smoothly from the faces round a face.
- A guide curve the loft swells or narrows to follow, and a path for it to run along.
- "Line up the corners myself" fixes twisted lofts; "Close the loop" makes a ring.
- Claude can make lofts too.

## v0.61 — Split face and Modify fillet

- Split can now divide **faces** of a part (along a plane, a sketch's lines or edges you click) instead of cutting the part, so
  you can pick just part of a face — for example draft only the top half.
- New **Modify fillet**: give rounded edges a new radius or take them off (the sharp edge comes back), on imported parts too.
  With Propagate on it follows the rounding round corners, and says what else it changed. Round faces that aren't fillets are
  refused, and nearby holes, grooves and chamfers are left alone.
- Fillet and Chamfer can do **every edge of the part** at once.
- Claude can use them too.

## v0.60 — Thin walls; Revolve two ways

- New "Thin wall" option on Extrude, Revolve and Sweep (like Onshape's Thin): a solid wall of a set thickness along a sketch's lines, arcs and circles — open lines make walls, closed shapes make hollow tubes, with sharp corners.
- Choose the thickness on each side, centre it on the lines, or flip it to the other side. Works with New, Add, Remove and Intersect and every way an extrude can end.
- A rectangle with a line across it, or a house shape, gets clean walls that meet without gaps. Pick areas to put the wall only round those.
- Revolve can now go two ways: one angle one way from the sketch and a second angle the other (One way / Symmetric / Two ways).
- The "Surface" option is now worded "a skin with no inside", so it's clearly different from a thin wall.
- Claude can make thin walls and two-way revolves too.

## v0.59 — More kinds of plane; mate connectors in the Part Studio

- New kinds of Plane, as in Onshape: through a point and parallel to a face, square to a line through a point, through a
  line at an angle, through three points, square to an edge at a point along it, and a best fit through points. They follow
  the part when it changes.
- New **Mate connector** feature: a point with its own directions on a face, edge or corner that belongs to a part. Mate to
  it in assemblies, move parts by it in Move / copy, sketch on it or mirror across it. It stays with its part when the part
  is joined to another or made into a composite.
- Claude can add both, and mate to a part's own connectors.

## v0.58 — Pattern whole parts and faces; Composite part

- Linear, Circular and Curve pattern can now repeat whole parts (each copy a new part) or the faces of a boss, pocket or
  hole, as well as features — like Onshape's Pattern type.
- Mirror can mirror faces too (Whole part / Features / Faces).
- New **Composite part**: group parts into one that's picked, coloured, exported and put in assemblies together, while they
  stay separate pieces inside. Export for laser cuts each piece as its own panel.
- Claude can do all three.

## v0.57 — Red paths and black roads on colour puzzles

- With **Colour bands**, footpaths and tracks from the map are painted **red** and roads **black** in their grooves, on
  top of whichever colour band they cross (each its own filament; recolour or switch them off next to Water). Roads need
  "Everything" in From the map.
- With **Full colour**, paths are red and roads black too.
- Paths climbing hills need a filament change on every layer they cross, so the window now says how many changes they add
  and what it drops to with them off, and warns when a plate goes over 200 changes. Only the pieces with the ground on
  top are painted.

## v0.56 — Delete a sketch and everything that uses it, in one go

- Right-click a feature → **Delete with dependents…**: a box lists exactly what will go ("Delete Sketch 2 and the 3
  features that use it: Extrude 2, Fillet 1 and Hole 1?") with **Delete just this** or **Delete with the 3 features that
  use it**. One undo step. Pressing Delete on a feature that others use asks the same (Enter keeps the old "just this").
- Features that only lose part of what they use (a fillet over two parts, a pattern of two cuts) stay and are tidied so
  they still build; the box says what they'll lose. Parts used in assemblies or drawings are named first.
- For several features at once, put them in a folder and use the folder's right-click menu.
- Claude can do the same (`delete_feature` with `with_dependents`).

## v0.55 — Six-piece burr: hard puzzles appear at once

- Hard puzzles that took up to a minute (number 6) or several minutes (39, 42) to work out now take a second or two.
  Every puzzle number comes out exactly as before, so burrs you've already made don't change.

## v0.54 — Drag parts with the mouse in Move / copy (like Onshape's Transform)

- While **Move / copy** is open, a **triad** sits on the part: drag an arrow to slide along that axis, a square to move in
  that plane, a ring to turn about that axis, or the centre ball to move freely across the screen. The dialog's numbers
  follow the drag and snap to 1 mm and 5° (hold Shift, or "No snapping" on a tablet, for free movement); typing still
  works and the triad follows. Works with a finger or Apple Pencil too.
- **Move triad**: click a face, edge, round edge or plane to put the triad there and line it up; Reset puts it back.
- **How to move it**: drag or type, by XYZ, a distance along an axis/edge/face, along a line, rotate about an axis or
  edge, or from one mate connector to another (with Flip). "Make a copy" works with all of them.
- Ctrl+Z inside the dialog steps back through your drags and typed numbers; Esc mid-drag takes back just that drag.

## v0.53 — Colour puzzles: colour bands for the AMS, full colour for the H3C and print services

- **Colour** in the island and mountain puzzle windows: Plain (as before), **Colour bands** or **Full colour**.
- **Colour bands** (for the AMS): pick the colours and the height each one starts at — the usual ones are sand, green,
  brown and grey with a sea-blue base for islands, and green, brown, grey rock and snow for mountains. Lochs and rivers
  can be blue. Each band starts on a whole layer (set your first layer and layer heights to match Bambu Studio), every
  piece is split into a part per colour with its filament already set, and plates hold pieces of the same height so
  the printer only swaps filament a few times a plate (the window shows how many). It warns when you pick more colours
  than one AMS holds.
- **Full colour** (for the Bambu Lab H3C or a full-colour print service): smooth height colours with hill shading
  printed in, snow only on gentle slopes, and blue water, paths and woods from a map file. Saved as a coloured 3MF, an
  OBJ with its colour picture, or VRML for PolyJet services.
- **Bambu Lab H3C** in the printer list (330 × 320 × 325 mm).
- Colouring works in the background, so the window doesn't freeze.

## v0.52 — Mountain puzzle: dovetails on the top pieces

- **Top pieces now dovetail together.** Before, the pieces with the ground on top were plain squares held only by the key
  underneath; now each one locks into every top piece beside it that starts at the same height, with the full fit gap
  all round so they still push together easily.
- A few top pieces (on a peak, in a hollow or on a steep face) have no same-height neighbour to join; the summary says how
  many, as only their keys hold them in place. Bigger cubes or less height stretch give fewer of them.
- The island puzzle window now stops an old build when you change a setting to something it can't make, and gives up
  with a plain message if making a puzzle ever takes more than two minutes.

## v0.51 — Island puzzle: rivers and paths from the map, a snugger fit, every piece joined

- **From the map** in the island puzzle, as in the mountain puzzle: just the area, paths, rivers and lochs, or
  everything (roads too, and buildings from a map file). Get them from OpenStreetMap with one click (areas up to about
  130 km across) or from a map file. Grooves line up across the joins and stay shallow only right at a dovetail's neck.
- **Snugger fit:** the gap between pieces is now 0.10 mm a side (it was 0.15), with a hint in the window if it's too loose
  or tight. The gap is even all the way round: neighbouring pieces never touch.
- **Every piece is held by at least two dovetails.** Small dovetails now have a round knob that can't slide out, and each
  one is checked to hold; play in the joints is about 0.35 mm (it was about 0.8). A piece that can't get two is joined
  onto a neighbour; a tiny islet with nothing beside it is a loose piece, and the summary says so.
- Some pattern numbers that couldn't be made at all now work.
- The puzzle is worked out in the background, so the window doesn't freeze; OpenStreetMap errors are explained in
  plain English.

## v0.50 — Patterns and numbers on the six-piece burr

- The **Six-piece burr** in the Design library can now be decorated with the same **surface patterns as the moulds**:
  ribs along the sticks, slanting (spiral) ribs, rings round the sticks, diamond lattice, honeycomb, waves, chevron
  zigzag, basket weave, bubbles and random geometric facets (each facets number gives a different pattern). Choose how
  deep (0.6 mm to start with) and how many times it repeats across a stick.
- Patterns are cut shallowly into the faces that show when the puzzle is together, never raised, and never on the faces
  that slide against each other, so the puzzle goes together and comes apart exactly as before.
- **Stick ends**: plain, the same pattern, the **piece's number (1–6)** cut in so the solution is easy to follow, or a
  **raised diamond badge** with the number. Very thin sticks say when the numbers would be too small to print.
- Everything still prints without supports, lying the same way as before; the face on the bed is left plain, as the first
  layers would fill a shallow groove.
- The burr's "Pattern" box is now called **Puzzle number**, so it isn't mixed up with the surface pattern.

## v0.49 — Check fits in assemblies; the Bambu Lab X2D

- **Check fits (interference and clearance)** in an assembly's Check window: for parts that overlap it says by how much
  (for a pin in a hole, on the diameter like your printer fits, and per side), and for parts that nearly touch it gives the
  smallest gap and which printer fit that's like ("about a sliding fit for your printer").
- **Mark a fit**: mark two parts (or the parts of a mate) as a press fit, a **printed press fit** (drawn with a small gap,
  as printed holes come out small) or a clearance fit, with the range you want. The check then says OK, too tight, too
  loose, or a gap instead; a pin that isn't lined up with its hole is said so. Marks are saved with the assembly.
- Clashes now say how deep the overlap goes.
- Claude can check fits too (`check_assembly`) and mark them (`mark_fit`).
- **Bambu Lab X2D** in the printer list: 256 × 256 × 260 mm with the main nozzle; the print bed panel says when a part
  needs the main nozzle only, as both nozzles together reach 235.5 × 256 × 256 mm.

## v0.48 — Moulds for casting candles, pots and more

- A new **Moulds and casting** heading in the Library's 3D printing tab, for making things to sell:
  - **Pillar candle mould**: two halves that line up with pegs and hold with rubber bands, poured upside down with a
    hole for the wick, or a solid **master** to make a silicone mould from.
  - **Wick centring bar**, and a **wax melt / soap tray** (round, heart, star or square cavities).
  - **Concrete plant pot**, **candle / tealight holder** and **trinket / ring dish** moulds: an outer shell and an inner
    core that sits on its rim, so the wall stays even. Standard tealights and 7/8" taper candles fit the holder's pocket.
- **11 outside shapes** (round, square, hexagon, octagon, faceted, fluted, twisted, tapered, barrel, stepped, rounded) and
  **11 surface patterns** (ribs, spirals, rings, lattice, honeycomb, waves, chevrons, basket weave, dots, random facets),
  cut into the mould so they stand out on the cast. The app refuses any shape or pattern that would lock the cast in, and
  suggests a master for silicone instead.
- Each mould says how much it holds (ml, and grams of wax or concrete), how much weight holds its core down in wet
  concrete, and which filament to print it in (PETG for hot wax; PLA or PETG with a release agent for concrete).
- Searching "mold", "color" or "center" finds the British spellings too.

## v0.47 — Island puzzle

- New in the Design library under **Puzzles**: the **Island puzzle**. Choose an island — Arran, Skye, Mull, Islay, the
  Isle of Wight, the Isle of Man, Anglesey, Lewis and Harris, Orkney, Shetland — or **all of Great Britain**, or any area
  round a grid reference. The coast is the puzzle's edge and the hills stand up from it (you choose how tall the highest
  ground is, in mm).
- Cut it into irregular pieces of about the size you choose, or **along real boundaries** — countries, counties and
  council areas, districts or parishes — fetched from OpenStreetMap with one button (or from a map file). Pieces cut
  along boundaries are named after their area.
- Neighbouring pieces lock together with dovetails wherever the border is long enough; small specks of land are joined
  to a neighbour or left out. Choose every island in the area, just the biggest, or all the land (the mainland too).
- Downloads as print plates for Bambu Studio, like the Mountain puzzle.

## v0.46 — Six-piece burr

- New in the Design library under **Puzzles**: the **Six-piece burr**, the classic interlocking puzzle of six notched
  square sticks. Every pattern number gives a different burr, and each one is checked to come apart (and so go back
  together) before you get it: **Easy** (one piece slides straight out), **Medium** (2–3 moves before the first piece is
  free) or **Hard** (4 or more). The summary says exactly how many moves it takes.
- The pieces lie flat on the bed, each turned so as few cubes as possible have to bridge a gap. Choose the stick
  thickness and the fit gap.

## v0.45 — Cylinder maze gift box

- New in the Design library under **Puzzles**: the **Cylinder maze gift box**. A round box with a maze cut round its
  outside, and a lid with two small nubs inside that follow the maze: you twist and slide the lid through the maze to get
  it off. Every pattern number gives a different maze, and the lid's closed place is as far from the way out as the maze
  allows. Choose the inside size, Easy / Medium / Hard (a finer track = more turns) and the fit.
- Both parts print without supports: the box standing on its flange, the lid upside down beside it.

## v0.44 — Photo relief puzzle · commit `439b03a`

- New in the Design library under **Puzzles**: the **Photo relief puzzle**. Choose any picture — a face, a pet, a bold
  logo — and it becomes the same interlocking-cube puzzle as the Mountain puzzle, with light parts standing high and dark
  parts low, like a lithophane. Set the relief in mm, how much to smooth the picture, or make dark parts high instead.
  Everything else (printer, scale, cube size, the low base, dovetails and coded keys, print plates) works as for mountains.

## v0.43 — Mountain puzzle moves into the Library · commit `3c35d94`

- The **Mountain puzzle** now lives in the **Design library**, on the 3D printing tab under its own heading, **Puzzles**,
  instead of having its own toolbar button. Searching the library for "mountain", "munro" or "puzzle" finds it too.
  It opens the same window as before.

## v0.42 — Mountain puzzle: a low base and chunkier tabs · commit `4476c67`

- **Much less plain side under the mountain.** The bottom layer is now a thin jigsaw plate (about 4 mm) instead of a full
  cube, so the lowest ground sits only 10 mm above the bed. The layers above are full cubes as before, still locked
  together by the plate's jigsaw and the keys.
- **Chunkier tabs:** the round jigsaw tabs are now wide **dovetails** with rounded corners. Their necks are 7.5–10 mm
  wide on 30 mm cubes (they were 3.4 mm), so they don't snap, even on the thin bottom plate, and they print cleanly.
- **Every piece's tabs are its own:** each join is one of 16 dovetails (which way it points, a narrow or wide head,
  shallow or deep, and set left, centre or right), and they're chosen so no two pieces have the same tabs, however
  they're turned. A piece in the wrong place won't go in, or leaves a clear gap. The only exceptions are cubes with
  one neighbour beside them or none (on a steep face), and their coded keys still tell them apart.
- New setting, **Side under the ground**, for how many mm of plain side to leave (10 by default).
- The area boxes now say **km west to east** and **km south to north**, instead of "wide" and "tall".
- The mountain puzzle is 3D printing only now: the laser version has been taken out of JuraCUT.

## v0.41 — More 3D printing designs · commit `ebb89f0`

- Ten more designs in the **Library**'s 3D printing tab:
  - **Honeycomb wall tile** and clip-in **hook** and **bin** (Storage): honeycomb storage wall tiles with the same hole
    layout and click-in fit as the popular HSW system, so its parts and ours mix.
  - **Gridfinity magnet baseplate**, **bit / screwdriver holder bin** and **lite bin** (Gridfinity).
  - **Pipe clip** (Fixings): snaps over a pipe; tells you if the grip would strain the plastic too much.
  - **Charging phone stand** (Desk): the phone stands on a raised floor with a slanted slot for the charging plug
    (set your plug's length) and the cable runs out of the back.
  - **Spool holder on a 608 bearing** (Workshop), **funnel** and **door wedge** (Household), **cable tie anchor** (Desk)
    and **box divider set** (Storage).

## v0.40 — Mountain puzzle: OpenStreetMap files · commit `976a36d`

- **Mountain puzzle:** a new way to choose the mountain, **An OpenStreetMap file**. On openstreetmap.org, zoom to the
  mountain, press Export and save the .osm file; the puzzle takes its area from the file. The heights still come from the
  height data (OpenStreetMap has none).
- **From the map** chooses how much of the map goes onto the puzzle:
  - **Just the area**;
  - **Paths, rivers and lochs:** footpaths, tracks, rivers and streams become shallow rounded grooves in the ground
    (0.5–0.8 mm deep), and lochs are set flat, a little below their shore;
  - **Everything:** roads (wider grooves) and buildings (small raised blocks) too. Names are too small to print on the
    ground, so they're left off here (JuraCUT's laser version engraves them).
- The map's paths, rivers and lochs are drawn over the shaded map at the top of the window.

## v0.39 — Mountain puzzle: square keys, and every piece fits only its own place · commit `672776d`

- **Mountain puzzle:** the two thin pegs on top of each cube are replaced by one low, wide **square key** with sloping
  sides, and a matching sloped pocket underneath the piece above. Pieces drop into place and lift straight out again,
  and there's nothing thin to snap.
- **Every piece fits only its own place:** each key is coded — moved a millimetre one way or another, and one of its
  corners cut off — so no piece's pocket fits the key of any piece next to, above or below its own place. A piece in the
  wrong place sits up on the key there and rocks, so you can see straight away, and the cut corner means it only goes on
  one way round. All the keys in a puzzle are the same size (about 7 mm across on 30 mm cubes), which is what makes the
  codes work.

## v0.38 — Mountain puzzles · commit `3356de9`

- **Mountain puzzle** (toolbar, next to Library): turn a real mountain into a 3D printed puzzle of interlocking cubes.
  Pick a famous peak, type an OS grid reference, or load your own OS map picture and type its corners' grid
  references; the heights come free from open height data. Inside the mountain every layer is a jigsaw with full-height
  tabs, and every piece has two pegs on top that fit sockets in the piece above, so it all drops together from above;
  the top of each column follows the ground. The whole puzzle stands on at least one layer of jigsaw cubes, so every
  piece is held.
- **Sized from your printer:** 100% fills the bed, and the scale goes up from there (bigger puzzles just print over more
  plates). Cubes too small for strong tabs are refused, and fragile sizes are warned about; the fit gap, height stretch
  and tab pattern can be changed.
- **Snow caps:** above a height you choose, each piece's snow is its own part on filament 2, ready for the AMS.
- See it from above (with each column's name) and in 3D, pulled apart if you like, then download each print plate as a
  3MF for Bambu Studio, or all of them in one zip.

## v0.37 — Send designs to and from JuraCUT; more library designs

- **Send to JuraCUT** (Export for laser panel): the outlines go straight onto JuraCUT's bed — into its open tab, or a
  new one — ready to lay out and cut. Designs sent from JuraCUT arrive here as a new sketch on the Top plane, ready to
  extrude. Both apps are on the same website, so this all happens inside your browser.
- **Simplify on import:** tick "Simplify" when importing a STEP or STL (or use Simplify part afterwards) to turn a
  mesh-like model back into real faces — flat faces joined, holes, slots and rounded edges as true round faces at their
  exact sizes — with a note saying what was done. Organic shapes come in as they are.
- **Part Studio tabs:** drag tabs to reorder them (or Move left/right in the tab menu); any studio can be deleted,
  Part Studio 1 too, with a warning when something uses its parts. Download the Claude extension again from Help —
  designs with moved tabs use a newer file format that older copies refuse rather than mis-read.
- **Colour chooser** always opens full size.
- **Laser cutting:** living-hinge box, card deck box, business card holder, spice rack, tealight lantern, key rack,
  dice tower and name puzzle.
- **3D printing:** electronics enclosure, French cleat, hinged box, desk organiser, cable chain, wall pocket, shelf
  pins and test prints.

## v0.36 — Library: Gridfinity, jigsaw puzzles and more · commit `5b61437`

- **3D printing:** Gridfinity baseplates and bins (to the standard, with dividers, label ledge, magnets and stacking
  lip), name plate/sign, battery organiser, spool holder, under-desk headphone hook, plant pot and saucer, bag clip,
  thumb knob for a nut, hose adapter, SD card holder.
- **Laser cutting:** sliding-lid box, tray with dividers, bookend, clock face, cord winders, tealight holder, jigsaw
  puzzle generator (change the pattern number for a new layout) and ornaments/keyrings.
- **Loft** can make straight sides between shapes; sketches with many shapes check much faster.

## v0.35 — Library: fixings, hinges, stencils and stamps · commit `6826b20`

- **3D printing:** bolt, nut and washer sets (M3–M12, printable threads with a fit setting), hex standoffs, piano hinge,
  screw-top jar, bit holder, pegboard hook, drawer pull, desk cable grommet and corner protector.
- **Laser cutting:** stencil (bridges added automatically so letter middles don't fall out), rubber stamp (mirrored, the
  background engraved away), name/key tag, coasters, three-layer picture frame, living-hinge panel, gear and ruler.
  Also a 3D-printed stamp with a handle.
- **Library window:** a search box, and headings such as Fixings, Hinges, Storage, Household and Workshop.
- **Sketch text** can be mirrored; **Export for laser** can engrave a sketch's background; Thread has a groove depth setting.
- **Claude extension:** inserts the new designs, including words. Download it again from Help.

## v0.34 — Library: 3D printing and laser cutting tabs, more designs · commit `b6c652f`

- **Two tabs in the Library:** Laser cutting and 3D printing.
- **New 3D printing designs:** box with a lid that fits, wall hook with countersunk screw holes, snap-in cable clip,
  phone/tablet stand, and a print-in-place hinge that moves straight off the bed (print with supports off).
- **New laser design:** a flat-pack phone stand (three pieces that slot together, with a kerf allowance).
- **Claude extension:** the library list is grouped by tab and can be filtered. Download it again from Help.

## v0.33 — Design library and Export for laser · commit `a13127b`

- **Design library** (Library button): ready-made designs you adapt by changing a few sizes — a laser-cut finger-joint
  box (inside or outside sizes, thickness, finger width, lid, kerf), a tray, a shelf bracket, a spacer and a grip knob.
  They're ordinary features driven by variables, so they stay editable; Edit design sizes changes the other choices.
- **Export for laser** (Laser button, or from Export): true-size SVG or DXF for Bambu Studio from a flat face, a part,
  every part laid out, a sketch or a sheet metal flat pattern. Outer cuts red, holes blue (cut first), scores green,
  engraving black; Mirror for the back.
- **Claude extension:** list and insert library designs, and export for laser. Download it again from Help.

## v0.32 — Tablets and touch · commit `dce43bc`

- **Finger gestures:** one finger turns the view, two fingers pinch to zoom and drag to pan, tap selects, double-tap
  fits the view; in assemblies a long press picks a part up to move it. Pinching never zooms the page.
- **Apple Pencil and fingers in sketches:** one finger or the Pencil draws; two fingers only move the view and never
  leave a stray point; a hand resting on the screen while the Pencil draws is ignored; snapping reaches further for fingers.
- **Touch bar** (tablets only): Add to selection, No snapping, Shift (drawings), and buttons for Esc, Delete, Planes,
  Look at and Fit.
- **Lists and menus:** long press opens the right-click menu, double-tap acts as a double-click; feature rows get Move up /
  Move down. Drawings: pinch and pan, drag dimension numbers, long press flips arrows.
- **Bigger touch targets** on tablets; desktops look exactly as before, and mice, trackpads and desktop pen tablets work as before.

## v0.31 — Finishes and pictures, sheet metal from a part · commit `908808a`

- **Finishes:** in a part's colour popup, choose matte, glossy, silk PLA, brushed or polished metal, rubber, clear or
  wood-ish. Clear parts export see-through in 3MF and STEP. A "Nicer lighting" setting makes the 3D view shinier.
- **Save picture:** the Picture button next to Fit saves a PNG of the view at screen size, 2× or 4×, on a light, dark or
  see-through background, with soft studio lighting and a shadow.
- **Sheet metal from a part:** Sheet metal › From a part turns a hollowed part's flat faces into sheet metal. Click the
  walls, click the corner edges to rip, and you get bends and a flat pattern like any other sheet metal part.
- **Claude extension:** a set_appearance tool for colours and finishes. Download it again from Help.

## v0.30 — Versions & history, 3D-printing toolkit, sweep twist round corners, flexible sub-assemblies · commit `2e9bdcf`

- **Versions & history:** save named snapshots of your design, look at an old one, compare two, and go back to one.
- **3D printing:** a print check (overhangs, thin walls, pieces that won't sit on the bed); lay a part flat on a chosen face;
  printed-fit presets (press, snug, sliding, loose) for holes and sizes; save a 3MF laid out ready for your slicer.
- **Sweep:** twist now works round sharp corners and on closed loops (whole turns on a loop); a profile drawn lying along
  the path, rather than across it, is refused with a plain message; Check now flags a solid that's inside out.
- **Assemblies:** make a sub-assembly flexible (its own mates still move, as in Onshape); mirror whole sub-assemblies;
  mirror across a mate connector you place; symmetric parts at a slant are recognised.
- **Drawings:** each view can show its own part or assembly; a sheet never shows another sheet's views after switching.
- **Sketch:** hold Shift to stop snapping; circles seen at a slant come in as ellipses; Use works on other sketches'
  splines; Pierce on wavy edges; relations that can't work say so more quickly.
- **Shapes from several sketches:** select shapes in several sketches before making a feature; Revolve and Sweep can take
  them too.
- **Claude extension:** assembly patterns, groups, limits, relations, Replicate and explode steps; drawing notes, more
  dimension kinds and sheets; long builds can be stopped. Download it again from Help.

## v0.29 — Safari Live, drawing sheets per part, assembly STEP and mirror, Claude builds assemblies and drawings · commit `d886d49`

- **Live with Claude in Safari** through a small link window from the extension (allow the pop-up; keep it open).
- **Claude extension:** Claude can now build assemblies (insert, mates, clash check, explode, structured STEP) and
  drawings (views, sections, details, dimensions, PDF/DXF/SVG), and a long request can be cancelled. Download it again
  from Help.
- **Drawings:** every dimension's number drags freely (angles switch to the other angle as you cross a line, as in
  Onshape); each sheet can show its own part or assembly with its own title and part number; outside angles over 180°;
  angle numbers can sit right by the corner.
- **Assemblies:** STEP export keeps the assembly structure; explode parts inside sub-assemblies; mirror across a flat
  face, or as the same part for symmetric parts; Width mate across two parts of one copy.
- **Parts from shapes:** one Extrude can take shapes from several sketches; Intersect works on every part it reaches;
  threaded holes thread every part they go through; the dialog says which parts it adds to, joins or makes.
- **Sketch:** Pierce; Use on spline and ellipse edges; Extend for splines and ellipse arcs; a warning when an offset
  crosses itself; DXF ellipse arcs come in as real ellipse arcs.
- **Amber warnings:** a feature that builds but has something to tell you shows an amber note instead of looking failed.
- **Note:** holes made since v0.28 in Part Studios with several parts now measure their depth in the part the drill
  actually meets first.

## v0.28 — Curve constraints, snapping to everything, sub-assemblies, one sketch many shapes · commit `13556f8`

- **One sketch, several shapes:** click any shape of a sketch (before or while making an Extrude, Revolve or Sweep)
  to use just that shape; shapes other features already use are greyed. Separate pieces become separate parts, as in
  Onshape: Add joins the parts a piece touches (all of them), and cuts and holes go into every part they reach.
- **Sketch:** Tangent, Normal and Curvature between splines, ellipses, circles, arcs and lines; Trim, Split and Offset
  for splines and ellipses; linear patterns stay linked. Lines snap tangent to two circles (outer and crossing). Snap
  to points, line ends, middles and centres of other sketches and of the part's edges, even off the sketch's plane —
  they follow when the original changes. Text, Intersect, Insert DXF and Insert image. Click sketch areas in the 3D view.
- **Eye to show/hide** planes, Top/Front/Right, the origin and sketches (used sketches hide themselves; Show/Hide all
  sketches); **P** shows or hides all planes. Shortcuts no longer act behind an open popup.
- **Sweep:** Twist (up to 10 turns) and Keep profile orientation.
- **Assemblies:** sub-assemblies — put one assembly inside another.
- **Drawings:** drag a dimension's number anywhere; pinch or Ctrl+scroll zooms the view, never the whole page.
- **Fixed:** saving to a file (and Live with Claude) kept losing part numbers, descriptions, custom properties and
  configurations.

## v0.27 — Sketch snaps and face edges, mirror and pattern pickers, drawing arrows · commit `bf07c73`

- **Sketch:** snap to a line's middle and to circle/arc centres; a circular pattern can go round any point you click
  (the copies follow it); sketching on a face shows its edges and holes faintly to snap, dimension and constrain to,
  and they follow the part when it changes ("Use all the face's edges" copies the outline).
- **Mirror and patterns:** a clear "Mirror plane" box (click a face, plane or sketch line, or Top/Front/Right) and an
  "Axis" box for circular patterns (a round face or edge, a straight edge, a sketch line, or X/Y/Z); the choice is
  shown in the view and follows the part.
- **Drawings:** click the 3D view to set its own scale (or drag its corner); a warning when a view runs off the sheet
  at a fixed scale; dimension arrows Automatic, Inside or Outside, with Flip arrows.
- **Live with Claude** confirmed working in Chrome; looks for new chats less often after the first minute.

## v0.26.2 — Live with every Claude chat · commit `7ed1540`

- **Live with Claude** now links every Claude chat that has JuraCAD, not just the first one found: Claude starts the
  extension once per chat, so the chat you were typing in could be left out. Chats started after you click Connect are
  linked by themselves within a few seconds, and closed ones drop out quietly. The badge's details say how many chats
  are linked. Needs the updated extension (download it again from Help).

## v0.26.1 — Live with Claude · commit `5e885c3`

- **Live with Claude:** click **Connect to Claude** in the top bar (Chrome or Edge) and Claude works on the design
  you have open, while you watch: its sketches and features appear in the feature list and the 3D view, each as one
  step you can undo. You can keep editing too; if you both change something at once, nothing is lost. Needs the
  updated JuraCAD extension for Claude (download it again from Help).

## v0.26 — Round 2: Claude builds parts, several sheets, Bend, suppress and more · commit `70c4e76`

- **Use JuraCAD with Claude:** a Claude desktop extension (download from Help) so Claude can build parts from a
  description with JuraCAD's own engine and save editable `.juracad` files.
- **Sketch:** pick the areas to extrude (shapes split where lines cross, remembered by the lines around them),
  drag an arc's rim to resize it, arc length / arc angle dimensions, circle gaps to near or far edges, midpoint.
- **Part modelling:** holes go Up to next, have a separate thread depth and can model a real thread for printing;
  Through all can go both ways (optional). Extrude up to next / any face / part / corner, with an offset. Click an
  edge or face for a pattern's direction or axis; skip chosen copies.
- **Sheet metal & surfaces:** Bend along a sketched line, Jog, mitred corners (optional), Extend surface up to a face
  or part.
- **Assemblies:** suppress parts, smarter clash checks (touching, surfaces, hidden parts, angled parts), drag groups
  held by a mate, mate connectors at edge ends / middles / clicked spots, part numbers, descriptions and properties,
  optional weights on drawings, mate to the origin.
- **Drawings:** several sheets ("2 OF 3", all in one PDF), each view at its own scale, long hole tables wrap into
  columns or can be dragged, chamfer callouts, arc length and H7/g6 fit dimensions.

## v0.25 — PartSmith is now JuraCAD · commit `2b05613`

- **New name:** the app is now called **JuraCAD** — in the top bar, Help, What's new, the install instructions,
  messages, and the files it exports (STL, 3MF, PDF and SVG say JuraCAD made them).
- **New address:** https://gm7dha.github.io/JuraCAD/ — update old bookmarks. If you installed the app, Save your
  design from it first, then uninstall it and install it again from the new address.
- **Files:** designs now save as `.juracad`. Your older `.partsmith` files still open (Open, drag and drop, or
  double-click in the installed app). In an older version, drag a `.juracad` file onto the window to open it.
- **Carried over:** the design kept in this browser, your theme, printer and other settings. An app added to the
  Dock with Safari keeps its own copy, so Save from it before the address changes.

## v0.24 — Round of polish across every area (reviewed by independent checkers) · commit `8faacdf`

- **Sketch:** dimensions across / up / straight like Onshape (with a preview), dimensions to circles and arcs,
  "just show the size" (reference) dimensions, polygon size across flats, Split / Extend / Round / Midpoint on arcs,
  points on splines and ellipses. Fixed: Trim on polygons and at spline crossings, Round on dragged-together
  corners, offsets now follow the original, overlapping shapes always join on, sketches with many holes are fast.
- **Part modelling:** extrude both ways with two depths, revolve both ways, chamfer by 2 distances or angle, grid
  patterns, circular pattern round any axis, Shell with walls outside, mirror a whole part. Fixed: designs with
  Intersect wouldn't reopen, patterns after a Boolean join, tapered symmetric extrudes.
- **Surfaces & sheet metal:** flange position (bend off / outside flush / inside flush), Corner break, cuts across
  bends shown in the flat pattern, Thicken both sides, smooth Fill, Delete face leaving the hole open, Enclose says
  where the gap is, Extend follows curved edges.
- **Assemblies:** loops keep the mate you set, Linear relation, Duplicate, Replace part, weights in the parts list,
  exploded-view steps.
- **Drawings:** third-angle layout, A1/A0 and US sheets, part number and company in the title block, dimension
  decimals and dual units, basic/inspection boxes, hide tangent edges, dimensions kept inside the border. Fixed:
  first-angle symbol, PDF/DXF symbols, detail views.

## v0.23 — Hollow, angle arcs, and a round of bug fixes · commit `3c06f37`

- **Hollow** (next to Shell): hollow a part out sealed inside, every face kept. Shell still opens the faces you
  click.
- Sketch **angle dimensions** are drawn as arcs, and measure the angle on the side where you put them.
- **Sweep** and **Curve pattern** follow splines, ellipses and whole circles, from whichever end the profile is at.
- Fixed: Thicken and Shell on awkward or fully rounded shapes; drawing sections of surfaces; flanges after
  moving a sheet metal part; deleting a sketch point; gear relations left behind by deleted mates; drawings
  shrinking when they had several section and detail views; auto dimension on threads and coils; STL files with
  several bodies (now separate parts) or open meshes (now surfaces).

## v0.22 — Surfaces that work like parts, Split with a surface, Ruled surface, spline handles · commit `5a090ce`

- **Thicken** on a surface now makes a real solid (it used to make a second skin and call it solid): flat, curved,
  closed (plus is outwards) and multi-piece surfaces, with **Flip** for the other side.
- Surfaces can be **moved, copied, mirrored, patterned, filleted and chamfered**, faces deleted from them, and
  **imported from STEP** (alone or alongside solids). Booleans and Shell explain that a surface has no inside.
- **Split with a surface**: cut a part (or another surface) along a curved surface — Front side / Back side / Both.
- **Ruled surface**: straight strips swept from edges, square to a plane or tilted by an angle.
- Sketch **spline handles**: select a spline and drag the green handles to reshape it. Points snap onto each other
  from further away; a line can go from Vertical to Horizontal without "conflicting".

## v0.21 — Thread symbols on bolts, wide wraps, smoother lofts · commit `921ff98`

- Drawings: **thread symbols on bolts, screws, nuts and threaded rods** (fasteners and Thread features), as well as
  tapped holes.
- **Wrap** and wrapped Text: shapes wider than the rod now wrap round in narrow strips, hugging the curve.
- **Loft** between ellipses (or a circle and an ellipse) no longer leaves an extra edge down the side or splits
  the rims.

## v0.20 — Surface tools · commit `4f12a19`

- **Surfaces**: thin skins with no inside, for flowing shapes. Tick **Surface** in Extrude, Revolve, Sweep or Loft
  (open outlines work too), or use **Fill** to span a ring of edges. Then **Thicken** a surface into a solid, or
  **Enclose** several into one. Also **Offset surface**, **Extend surface**, and **Split** to trim a surface.

## v0.19 — Print bed, shortened views, Mirror, Derived, Wrap and more · commit `e4e823f`

- **Print bed** preview: your 3D printer's bed and build volume under the parts, and whether they fit.
- Drawings: **shortened views** for long parts (dimensions still show the real length), **thread symbols** on
  tapped holes, and select several dimensions at once (drag a box, or Ctrl-click).
- Assemblies: **Tangent mate** (a roller on a flat, wheels touching), and **Mirror** (mirror-image copies across a
  plane, listed as their own parts).
- Part Studio: **Derived** (bring in a part from another Part Studio), **Wrap** (a sketch's shapes round a round
  face), and planes you make sit with Top, Front and Right — right-click one to make a new plane from it.
- Sheet metal: round-ended or tear **bend reliefs**, and round or square **corner reliefs**.

## v0.18 — Tabs, broken-out views, full round, more fasteners, free orbit · commit `6570e52`

- Sheet metal: **tabs** — add a flat tab to a wall from a sketch.
- Drawings: **broken-out views** — cut away part of a view to show what's inside.
- Part Studio: **full round** — round a thin wall's end into a full half-circle.
- **Fasteners**: socket cap, button head and countersunk screws (Allen key), pan head screws (cross) and grub screws,
  as well as hex bolts, nuts and washers, all M3 to M12.
- The 3D view **turns freely** — right over the top and underneath, with no stop.

## v0.17 — Hems, closed corners, unfolding, and turning about any axis · commit `29e085b`

- Sheet metal: **hems** (an edge folded back on itself), **closed corners** where two flanges meet, a
  **flat pattern view on drawings** (numbered bend lines and a bend list), and **Unfold** to show parts flat in the
  3D view.
- Part Studio: **Move / copy** turns about X, Y and Z in one go.

## v0.16 — Sheet metal, and what's new · commit `0171140`

- **Sheet metal**: a flat sheet from a closed sketch, or a bent one from connected lines (an L, U or Z side view);
  set its thickness, bend radius and K-factor.
- **Flange**: bend walls up or down off straight edges (on flanges too), at any angle, optionally shortened at
  each end with bend reliefs.
- **Flat pattern**: the part unfolded (with bend allowances and any holes cut afterwards), saved as DXF for laser
  cutting or SVG.
- Click the version number in the top bar to see **what's new** in each version.

## v0.15 — Replace face, conics, Group and Width mates · commit `129faf6`

- Part Studio: **Replace face** — move flat faces onto another face or plane parallel to them (to line parts up),
  with an offset.
- Sketch: **Conic** — a curve between two points that bends towards a corner, with a Fullness setting
  (0.5 = a parabola).
- Assemblies: **Group** (lock parts together so they move as one) and the **Width** mate (centre a part between two
  faces, like a tab in a slot). The less-used mates and Pattern/Replicate now share ▾ buttons.

## v0.14 — Polish: tidier toolbars, folders, more sketch and drawing tools · commit `4f3732a`

- Toolbars: every toolbar fits on one row; similar tools share a button (click the **▾** for the others), and
  Help explains how.
- The first part you make is zoomed to fit, and closing a sketch puts the view back where it was.
- Feature list: **folders** to keep long lists tidy (right-click a feature › Put in a folder…).
- Sketch: **Extend** and **Split** lines, and **Move / copy** (move, turn or copy picked lines).
- Drawings: **angle dimensions** (click two edges) and **auxiliary views** (a sloping face seen square-on).

## v0.13 — Replicate, configured parts, GD&T and more sketch tools · commit `32d8dda`

- Assemblies: **Replicate** (a part copied into every matching hole, each with its own mate) and parts shown in
  **any configuration** (a Small and a Large bracket side by side; counted separately in the parts list).
- Sketch: **3-point circle**, **centre-point arc** and **aligned rectangle**.
- Part Studio: **curve pattern** (repeat along a sketched path) and **variable fillets** (a different radius at
  each end).
- Drawings: **datum symbols**, **GD&T feature control frames** and **surface finish** marks.

## v0.12 — Springs, curves, hole callouts, patterns and configurations · commit `d38571a`

- Part Studio: **Coil** (springs), **merge parts** into one, **configurations** (versions of a design — variable
  values and suppressed features — to switch between), and threads now work on any cylinder (the seam line no
  longer gets in the way).
- Sketch: **Spline** and **Ellipse** tools, and a shape's size boxes pop up as soon as it's drawn (Enter keeps,
  Esc skips).
- Measure between **whole parts**: the gap, whether they touch, and how much they overlap.
- Assemblies: **patterns** of parts, in a row or round an axis, that follow their originals.
- Drawings: **hole callouts** (e.g. 4× Ø6.6 THRU, with counterbore, countersink or thread), also used by Auto
  dimension.
- Toolbars: similar tools share one button with a **▾** list.

## v0.11 — Threads, fasteners, mechanisms and drawing tables · commit `b7e163f`

- Part Studio: **Thread** (metric screw threads), **Fastener** (hex bolts, nuts and washers, M3–M12, optionally
  threaded), **Delete part**, **materials and part weights**, drag features to **reorder** them, a **rollback
  bar**, **show only this / show all / see-through** parts, and Ctrl+D to duplicate.
- Assemblies: **closed loops** of mates, **Pin slot** and **Parallel** mates, **▶ Animate**, **gear,
  rack-and-pinion and screw relations**, and saved **positions**.
- Drawings: **tolerances** and extra text on dimensions, **notes**, **detail views**, a **hole table** and a
  **revision table**; Auto dimension picks baseline, chain or ordinate per row; Shift-drag a dimension's number
  anywhere.

## v0.10 — More Onshape: Part Studio tools, sketching and drawings · commit `bdb0382`

- Part Studio: **Plane** features, **Boolean** (join, subtract, intersect), **Split**, **Thicken**, **Rib**,
  **Draft**, **Move face** and **Delete face** (which offers to switch off fillets or chamfers in the way).
- Text can **wrap round a round face** (raised or engraved).
- The feature list can be **grouped by part**; **box select** by dragging on empty space (3D view and sketches).
- Sketch: **centre rectangle**, **tangent arc**, **sketch patterns** (in a row or round a centre), lining up
  with points you've passed over, and dragging a point onto another to **join** them.
- Drawings: **Auto dimension**, **Baseline**, **Chain** and **Ordinate** dimensions, and dimension numbers you
  can slide along their line.
- The toolbar **scrolls with the mouse wheel**, with arrows at the ends; and a little surprise in Help.

## v0.9 — Inches, dark mode and everyday improvements · commit `15baa18`

- **Inches** or millimetres per design (Settings ⚙), without changing the model.
- **Dark mode**: Light, Dark or Automatic (Settings ⚙).
- Parts list: select several parts (drag, Shift, Ctrl/⌘), hide, colour, export or **duplicate** them together;
  picking a part lights up the features that made it, and the other way round.
- Drawings: section views you draw yourself; the **smart Dimension** tool (circle → size, circle + edge →
  centre-to-edge distance, edge + edge → distance between).
- Fixes: patterns of a moved part start where it is now; the Settings menu is no longer hidden by the top bar.

## v0.8 — Extras: sketching, modelling, drawings and assemblies · commit `6f8dda4`

- Sketch: **Offset** (O), **Use** part edges (U), **Mirror** (M) with copies that follow the originals, and a
  **Symmetric** constraint.
- Extrude **up to a face**, and with a **draft** angle (tapered sides).
- **Sweep** a shape along a path, **Loft** between shapes, and raised or engraved **Text**.
- Drawings: **centre lines** on holes, **section views** you draw yourself (as many as you like, hatched,
  with lettered cutting lines), and numbered **balloons** on assembly drawings.
- Assemblies: **limits** on how far hinges and sliders move, and an **exploded view** (also on drawings).

## v0.7 — Phase 6: 2D drawings · commit `6c408b6`

- Drawing tabs (+ › Drawing): Front, Top, Right, Left, Back, Bottom and 3D views of a part or a whole assembly,
  laid out first-angle on A4, A3 or A2, with dashed hidden lines and a title block (title, material, drawn by,
  date, scale, notes).
- Views can be dragged (lined-up views stay lined up); scale fits the sheet or is chosen.
- Dimensions: click two points, an edge, or a circle; across, up-and-down, slanted, diameter and radius; they
  follow the part when it changes.
- Assembly drawings show a parts list.
- Save drawings as PDF, SVG or DXF at true size.

## v0.6 — Phase 5: Assemblies · commit `e3f1a55`

- Assembly tabs (the + at the bottom): insert copies of parts, place them by typing a position and turn, Fix / Unfix.
- Mates: Fasten, Hinge, Slider, Cylindrical, Planar and Ball, by clicking a face or edge on each part; amounts with
  sliders; connectors follow the faces when the parts change.
- Drag parts with the mouse: free parts slide, hinges turn, sliders slide.
- Parts list with quantities (download as CSV).
- Check assembly: clashes between parts, broken mates, missing parts.
- Export an assembly in place (STEP keeps parts separate, named and coloured; STL; 3MF).
- Several Part Studios in one design; rename parts; Isometric button under the view cube.

## v0.5 — More modelling · commit `3891772`

- Move, turn and copy parts.
- Measure: lengths, distances, angles, radii and centre-to-centre gaps.
- Section view: cut the view along Top, Front or Right to see inside.
- Part colours, kept in saved files and carried into STEP and 3MF exports (STEP files no longer mark every part red).
- Import STEP and STL files (toolbar, drag and drop, or Open) as New / Add / Remove; STEP files with several solids give one part each.
- Faster handling of parts with thousands of faces.

## v0.4 — Phase 4: Save, check, export (+ sketch tools and holes) · commit `bb4d88e`

- Save and Open `.partsmith` files (Ctrl/⌘ + S, Ctrl/⌘ + O, or drag a file onto the window); "Unsaved changes" label.
- Install as an app that works offline (Install button; Safari: File › Add to Dock).
- 3MF export.
- Fuller model check: thinnest wall and overlapping parts.
- Sketch tools: Slot, Polygon, Round (corner fillet) and Trim.
- Extrude: Through all.
- Hole tool: simple, counterbored and countersunk; through or to a depth with a drill point; M2–M12 clearance or tapped sizes.
- Fixes: tangent constraints where a line ends on an arc; the app fits laptop-sized windows; the Install button explains itself in every browser.

## v0.3 — Phase 3: Part features · commit `dc60299`

- Fillet and Chamfer (picked edges are remembered by shape and position, so they survive changes).
- Revolve and Shell.
- Mirror, linear Pattern and Circular pattern.
- Variables: named sizes usable in any box or sketch dimension.
- STEP export (the default) alongside STL; wording made general rather than 3D-printing only.
- Help shows Mac or Windows shortcuts.

## v0.2 — Phase 2: Sketcher and Extrude · commit `1d007a4`

- Sketch on Top, Front, Right or any flat face: lines, rectangles, circles, arcs and points.
- Dimensions and constraints; blue = free, black = fully defined.
- Extrude closed shapes (holes included) one way or symmetrically, as New / Add / Remove.

## v0.1 — Phase 1: Foundation · commit `1c02ed8`

- Onshape-style 3D view: orbit, pan, zoom, view cube, standard views.
- Box, cylinder and sphere as New / Add / Remove; edit, rename, suppress, delete; undo and redo.
- Maths and units in any size box. Check model and STL export.
