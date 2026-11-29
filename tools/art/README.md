# Stackwell art pipeline (`tools/art`)

Headless Blender scripts that model every room as a small lit diorama and render the
game's sprites into `public/art/`. Everything is procedural `bpy`: no downloaded assets.
The output contract is DESIGN.md §10; `public/art/manifest.json` lists every file.

## Rebuild

```sh
npm run art                                   # everything (rooms, lifts, people, logo, thumbs, contact sheet, manifest)
npm run art -- --only office_s                # one room id (all variants/states) + its thumb, contact sheet, manifest
npm run art -- --only office_s,cafe --states day
npm run art -- --only lifts                   # shafts + cars (day and night), lift thumbs, manifest
npm run art -- --only scenery                 # street-level and underground kit
npm run art -- --quick                        # fast low-sample preview pass (1x, 16 samples)
```

`npm run art` runs `blender -b -P tools/art/build.py --`. The direct form is

```sh
blender -b --factory-startup -P tools/art/build.py -- [--only IDS] [--quick] [--states S] [--variants V] [--out DIR] [--no-extras]
```

Built and tested with **Blender 5.3.0**, Cycles on Metal (Apple Silicon). A full build
takes about 4 minutes on an M4 Max; `--quick` is roughly 3x faster. Always run Blender with
`-b` (background).

**If `blender` hangs with no output:** the Homebrew cask copy (`/Applications/Blender.app`)
still has macOS's download quarantine flag and waits on a Gatekeeper prompt that never
shows in background mode. Open it once from Finder (or run any other Blender binary
directly, for example `~/Applications/Blender.app/Contents/MacOS/Blender -b ...`).

Then check the output:

```sh
blender -b --factory-startup -P tools/art/verify.py            # sizes, opaque edges, seam bands, sheets
blender -b --factory-startup -P tools/art/review.py -- public/art/rooms /tmp/night.png night 0.5
blender -b --factory-startup -P tools/art/preview.py -- /tmp/p.png --cols 2 a.png b.png
```

`verify.py` exits non-zero on any contract failure. Review files written by the build:
`public/art/_contact.png` (every room day sprite with labels, 50%) and `public/art/_tower.png`
(a test tower composed from real sprites, to eyeball seams when stacked and placed side by side).

## Output

| path | size | notes |
|---|---|---|
| `rooms/{id}.{variant}.{state}.png` | `w*64 x h*192` | states: day, night, vacant (+ dirty for hotel rooms, + closed for cafe/diner/shop/grocer); infrastructure (stairs, escalator, concourse, ramp, tram) has day/night only |
| `rooms/concourse.{a,entrance,sky}.{day,night}.png` | 256 x 192 | 4 tiles wide, tiles horizontally (no end walls) |
| `lifts/shaft.{local,express,service}.{mid,top,bottom}[.night].png` | `w*64 x 192` | one floor; tiles vertically. local/service 2 tiles, express 3. `.night` = lamps/indicators lit, dark ambient |
| `lifts/car.{kind}.{open,closed}[.night].png` | same as a shaft cell | car body inset inside a transparent cell; place at the cell origin. Warm lit interior; the open car has a clear back wall (plain dado) for the game's people, nothing is drawn across the doors |
| `people/{role}.png` | 320 x 56 | 8 walk + 2 idle frames of 32x56, facing right; grey clothing for tinting |
| `thumbs/{id}.png` | 96 x 96 | variant `a` day sprite, fit and padded. `lift_local`, `lift_express`, `lift_service` = shaft cell with the open car |
| `scenery/sidewalk.png` | 256 x 64 | pavement strip, tiles horizontally; `walkLinePx` in the manifest |
| `scenery/soil.png` | 256 x 192 | earth cross-section, tiles both ways |
| `scenery/{streetlamp,tree.a,tree.b,bench,busstop,car.a,car.b,car.c}.png` | see manifest | transparent props standing on the bottom edge, day light only, muted colours; cars face right |
| `ui/logo.png` | 1024 x 400 | wordmark + emblem |
| `manifest.json` | | every file with kind, id, variant, state, pixel size, tiles, sheet layout |

### How sprites tile

* Each room is an open-fronted box. Its cut faces (side walls 6 px, ceiling band 8 px,
  slab band 14 px with a 2 px lip) are painted in post with exact flat colours
  (`frame` in the manifest), so any two sprites meet without a seam and floors stack cleanly.
* The interior is warped into a shallow frustum (the back is inset 12 px at the sides,
  22 px at the floor, 10 px at the ceiling) so a straight-on orthographic camera still
  shows floor, ceiling and inner side walls like a diorama. The outer silhouette stays
  an exact opaque rectangle.
* Window panes are partially transparent: the game's sky/city backdrop shows through.
* Concourse pieces are modelled three periods wide and the middle period is rendered,
  with no horizontal inset, so lighting and geometry wrap exactly.

## Code map

```
build.py            entry: argument parsing, GPU setup, calls swart.pipeline.run
verify.py           contract checks (see above)
review.py           labelled contact sheet for any state
preview.py          quick composite of arbitrary PNGs over a sky gradient
swart/core.py       scene reset, Cycles settings, materials, primitives (bevelled boxes, cylinders...),
                    furniture scaling, diorama warp, camera, render + supersample, PNG IO, resampling
swart/palette.py    colours; one accent per room family (work, live, stay, eat, shop, leisure, service)
swart/shell.py      room shell: slab, ceiling, side walls, back wall with window openings, poche frame paint
swart/ctx.py        per-sprite build context (state, variant, seeded rng, lamps, ceiling fixtures)
swart/kit.py        shared prop kit: desks, chairs, sofas, beds, kitchens, shelves, plants, lamps, counters,
                    gym gear, cars, tanks, signs...
swart/rooms.py      one builder per room id + the ROOMS registry (sizes, family, variants, states)
swart/lighting.py   rigs for day / night / vacant / dirty / closed
swart/lifts.py      shaft pieces and cars (day + night)
swart/scenery.py    sidewalk, soil, street props and cars
swart/people.py     posed low-poly figures and sprite sheets
swart/logo.py       3D wordmark
swart/sheets.py     thumbnails, contact sheet (labels rendered by Blender), test tower
swart/pipeline.py   job list, timings, manifest writer
```

### Builder conventions

* 1 Blender unit = 1 tile = 64 px; one floor = 3 units. `x` runs left to right, `z` up,
  `y` into the screen (the camera looks along +y).
* Builders work in **builder space**: furniture is modelled at about 0.6 units per real
  metre, then everything that is not part of the shell is scaled by `K = 1.4` about the
  floor line, so props read next to the game's small 56 px people. Use `ctx.W`, `ctx.D`,
  `ctx.ceil` for the room's extents in builder space; `shell_for(...)` takes windows in
  builder space too.
* Use `ctx.rng` for layout randomness. It is seeded by (room id, variant) only, so every
  state of a variant has the same layout.
* Use `ctx.glow(...)`, `ctx.screen()`, `ctx.lamp(...)` and `ctx.ceiling_light(...)` for anything
  that lights up: they switch on/off with the state automatically.

### Adding a room

1. Write `build_<id>(ctx)` in `swart/rooms.py` (call `shell_for`, add ceiling lights, return
   early with `vacant_props(ctx)` when `not ctx.furnished`).
2. Register it with `_reg('<id>', 'Name', w, 'family', build_<id>, ...)`.
3. `npm run art -- --only <id>`, then run `verify.py` and look at `_contact.png`.

Temporary renders go to `tools/art/.cache/` (git-ignored).
