# Stackwell

**[Play it in your browser](https://randybeaman1985.github.io/stackwell/)**

![Stackwell title screen](docs/screenshots/title.jpg)

![A tower on Lantern Night](docs/screenshots/lantern-night.jpg)

Stackwell is an original tower-management sim that runs in the browser. You build a
mixed-use high-rise floor by floor, keep people moving with stairs and lifts, fill the
rooms with tenants and visitors, and grow the tower through a ladder of city charters.

The whole game is a side-view cutaway of one building. Every person in it is simulated
on their own: they have somewhere to be, a mood, and a route that depends on how the
lifts are running. Vertical traffic is the main puzzle.

## Features

- **Build by the floor.** Place rooms on a tile grid, from offices and apartments to
  cafes, a gym, a clinic, a concert hall and a hotel. Lay concourses and lift shafts,
  then drag to place runs of rooms.
- **Lifts with personality.** Each shaft has its own cars, the floors it serves, and a
  mode for each part of the day (balanced, up-peak, down-peak, lunch shuttle or off).
  Express, local and service lifts behave differently.
- **People with plans.** Workers, residents, hotel guests, visitors and staff each keep
  a daily schedule. Routes are planned through stairs, escalators and lifts, and people
  re-plan when a lift is out of service.
- **Moods and tenants.** Waiting, crowding, long walks, noise and dirt lower mood. Gardens
  and good venues raise it. Tenants whose satisfaction drops give notice, and the reason
  is recorded.
- **Rent levels.** Budget, Fair, Premium and Luxe rents trade income against how picky
  tenants are.
- **Incidents.** Kitchen fires, power cuts, lift breakdowns, burst pipes and city
  inspector visits all happen, and all of them are announced and can be inspected.
- **City charters.** Six charters unlock new rooms. The final one is Lantern Night, a
  timed festival that is scored on mood, lift waits, upkeep and calm.
- **Late-game spending.** Refit rooms, modernise lifts and commission civic projects once
  rent outpaces construction.
- **Readable at a glance.** Overlays for mood, wait time, satisfaction, noise,
  reachability and income. A ledger, an advisor that lists the costliest problems, a
  notification log and a tower overview.
- **Comfortable building.** Ghost previews show green or red with the exact reason
  before you commit. Undo and redo cover recent builds. Speed control runs at pause,
  1x, 2x and 4x.
- **Saving.** Three manual save slots, autosave, and export and import to a file.
- **Accessibility and settings.** Interface size, a colour-blind friendly mood palette
  (moods are also shown with a face and a word), reduced motion, volume controls and mute.
- **Sound.** Recorded music (five tracks) and recorded crowd ambience for the lobby,
  offices, café and stairs, both made with ElevenLabs. Sound effects are synthesised with
  WebAudio at runtime, and a synthesised score stands in if a recording cannot be loaded.
- **Guided start.** A first-tower tutorial that you can skip.

## How to play

The aim is to keep a growing tower moving and profitable. Start with a concourse on the
ground floor, then add a lift shaft and a few rooms that people actually need. Watch the
advisor and the lift waits, and add capacity where people queue. A floor needs a floor under it: demolish
a room that something stands on and its floor stays behind as bare floor (an empty storey shell you can
build into again), which clears away by itself once nothing rests on it. Dragging a lobby over itself extends it.

### Keyboard controls

These are the defaults from `src/app/keymap.ts`. Press `?` or `F1` in the game for the
cheat sheet.

| Keys | Action |
| --- | --- |
| `Space` | Pause or resume |
| `1` / `2` / `3` | Normal, double or quadruple speed |
| `Ctrl` / `Cmd` + `Z` | Undo the last build |
| `Ctrl` / `Cmd` + `Shift` + `Z`, or `Ctrl` / `Cmd` + `Y` | Redo |
| `Ctrl` / `Cmd` + `S` | Save to a slot |
| `Esc` | Cancel, or close or open the menu |
| `B` | Focus the build palette |
| `Shift` + `1` to `8` | Build category: Transit, Work, Live, Stay, Eat, Shop, Leisure, Services |
| `[` / `]` | Previous or next build category |
| `X` | Demolish |
| `I` | Inspect |
| `R` | Rent brush (set rent level) |
| `E` | Eyedropper (copy a room type) |
| `O` | Cycle map overlays |
| `F` | Ledger |
| `C` | Charter |
| `T` | Tower overview |
| `L` | Notification log |
| `P` | Improvements (refits, lift upgrades, civic projects) |
| `N` | Lantern Night |
| `M` | Mute or unmute |
| `?` or `F1` | Keyboard cheat sheet |

Pick rooms from the build palette and click or drag to place them. On a trackpad, scroll
with two fingers to move the view and pinch to zoom. With a mouse, the wheel zooms and
right-drag (or holding Space and dragging) moves the view. `+` / `-` zoom, `H` fits the
tower, and Settings has a "Scroll wheel" option if the automatic choice is wrong for
your device.

## Quick start

You need Node.js 22 (the version CI uses) and npm.

```sh
npm install
npm run dev
```

Vite serves the game at <http://localhost:5183/>. The port comes from `vite.config.ts`.
If it is already in use, Vite picks the next free port and prints the address.

To make a production build in `dist/`:

```sh
npm run build
npm run preview
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server (port 5183) |
| `npm run build` | Type-check with `tsc --noEmit`, then build with Vite into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |
| `npm run typecheck` | Type-check only (`tsc --noEmit`) |
| `npm test` | Run the unit, determinism, UI and balance checks once (Vitest) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run e2e` | Run the Playwright end-to-end tests in `tests/e2e` |
| `npm run art` | Rebuild the sprites in `public/art` with headless Blender (see below) |
| `npm run balance` | Run the balance bots with full output (`BALANCE=1`) |
| `npm run bench` | Run the simulation performance benchmark (`BENCH=1`) |

## Testing

- `npm test` is the everyday check. It covers the simulation (including save fuzzing,
  determinism and invariants), the renderer's geometry and camera logic, the UI, the
  audio engine and the app layer.
- `npm run balance` plays the simulation with scripted bots to check difficulty and
  pacing. `npm run bench` times a full 60-floor tower.
- `npm run e2e` drives the game in Chromium with Playwright. The first time, install the
  browser with `npx playwright install chromium`.

## Art

The sprites in `public/art/` are generated, and they are committed so the game runs
without Blender. Each room is modelled in Blender by the scripts in `tools/art` and
rendered to PNG files listed in `public/art/manifest.json`. To rebuild the art, or to
add a room, follow [`tools/art/README.md`](tools/art/README.md). It explains the
Blender version, the options for a partial rebuild, and the verification steps.

## Project layout

```
docs/            DESIGN.md (the design contract), SIM-API.md (simulation API reference)
src/sim/         Pure deterministic simulation: rooms, people, lifts, economy, saves
src/render/      PixiJS v8 view of the simulation: camera, tower, people, lifts, sky
src/ui/          DOM interface: HUD, build palette, inspectors, ledger, menus, tutorial
src/audio/       WebAudio: recorded music and ambience, synthesised sound effects and fallback score
src/app/         Boot, main loop, state store, keymap, settings, save slots
tools/art/       Headless Blender scripts that model rooms and render sprites
public/art/      Rendered sprites and manifest.json (output of tools/art)
tests/           Vitest unit, determinism and balance tests; Playwright end-to-end tests
```

The simulation in `src/sim` imports nothing from the other folders. The renderer, UI and
audio only read simulation state and send it commands. They never change it directly.

## Technical notes

- **Stack.** TypeScript in strict mode, Vite, PixiJS v8 for the scene, plain DOM for the
  interface, WebAudio for sound. Tests use Vitest and Playwright.
- **Determinism.** The simulation has no `Math.random`, no `Date` and no DOM access.
  All randomness goes through a seeded generator stored in the game state. The same seed
  and the same sequence of commands always produce the same tower. Tests rely on this.
- **Save format.** A save is the game state as JSON, with a version number. The current
  version is 2. Loading validates every field and every reference, and older versions are
  migrated on load. A damaged save fails with a message that names the bad field. Saves are
  kept in browser storage under `stackwell.v1.` keys, and can also be exported to and
  imported from a file.
- **Performance.** The design budget is 3 ms per simulation step on average. The measured
  average for a full 60-floor tower with about 10,000 people was 0.49 ms on an Apple M4 Max
  (see `docs/SIM-API.md`). `npm run bench` reports the numbers on your machine.
- **Fully client-side.** The game needs no server. Its only network request is for its own
  sprite manifest and sprites, from the same origin.

For the rules and numbers, read [`docs/DESIGN.md`](docs/DESIGN.md). For the simulation
API, read [`docs/SIM-API.md`](docs/SIM-API.md).

## Credits

Music: the five recorded tracks in `public/music` (title, morning, midday, evening and night) were generated
with ElevenLabs Music for this project. The synthesised score in `src/audio/music.ts` remains as the fallback
if a recording cannot be loaded.

Ambience: the four recorded crowd beds in `public/ambience` (lobby, office, café and stairs) were made with
ElevenLabs for this project.

## Licence

Stackwell is released under the MIT licence. See [LICENSE](LICENSE).
