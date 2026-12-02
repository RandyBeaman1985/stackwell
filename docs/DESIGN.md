# Stackwell — design contract

Stackwell is an **original** tower-management sim: a side-view cutaway of a mixed-use
high-rise that the player builds floor by floor, keeps moving with stairs and lifts,
fills with tenants, and grows through a ladder of city charters.

It is in the tower-sim genre but is its own game. Do **not** copy any existing game's
name, facility roster, art, sounds, music, UI layout, text, numeric tables or
progression. Everything here (names, numbers, rules) is Stackwell's own. Where this
document is silent, invent something that fits Stackwell; do not reach for another
game's answer.

Everything in this file is the starting contract. Numbers marked *(tune)* are first
guesses for the sim owner to balance with headless playthroughs.

## 1. Pillars

1. **Vertical traffic is the game.** People have places to be; lifts and stairs are
   scarce; waiting sours moods; sour moods empty rooms. Every other system feeds this.
2. **Readable at a glance.** You can see who is waiting where, how they feel, and why.
3. **Deterministic core.** Same seed + same commands = same tower. Always.
4. **Modern comfort.** Undo, ghost previews with reasons, drag-build, overlays,
   hotkeys, autosave, speed control, accessibility. No friction that is not a decision.

## 2. Architecture

```
src/sim/     pure deterministic simulation. No DOM, no Pixi, no Date, no Math.random.
src/render/  PixiJS v8 view of sim state (camera, tower, people, lifts, sky, overlays)
src/ui/      DOM chrome (HUD, build palette, inspectors, ledger, menus, tutorial)
src/audio/   WebAudio: procedural SFX, ambience, generative music
src/app/     boot, main loop, view state, input bindings, save storage
tools/art/   headless Blender scripts that model rooms and render sprites
public/art/  rendered sprites + manifest.json (output of tools/art)
tests/       vitest unit + determinism + balance bots; Playwright e2e
```

Rules:
- `src/sim` imports nothing outside `src/sim`. Everything else may import sim types.
- Sim state is plain JSON-serialisable data (no classes, Maps, Sets, functions,
  undefined holes). The state object **is** the save file (plus a version field).
- All randomness goes through the seeded RNG stored in state.
- Sim mutates only inside `step()` and `apply()`. Render/UI/audio never mutate it.
- TypeScript strict. No `any` in exported signatures.
- No absolute filesystem paths anywhere in the repo.

### Sim public API (owner: sim; exact types live in `src/sim/types.ts`, entry `src/sim/index.ts`)

```ts
createSim(opts: { seed: number; difficulty: Difficulty; name: string }): Sim
loadSim(save: string): Sim            // throws SaveError on bad/unsupported data; migrates old versions
interface Sim {
  readonly state: Readonly<GameState>;
  step(): SimEvent[];                 // advance exactly one tick
  check(cmd: Command): CommandResult; // validate only (ghost preview): ok | {ok:false, reason code + human text}
  apply(cmd: Command): CommandResult; // validate + mutate; returns cost charged
  undo(): CommandResult;              // undo last build/demolish (bounded stack, refunds)
  serialize(): string;
  query: SimQueries;                  // derived read models: overlays, route preview, room report, ledger, charter progress
}
```

Commands cover: place room, place/extend/shrink lift shaft, add/remove car, demolish,
set rent level, set lift settings (served floors, schedule modes, home floors),
rename, set policy toggles, trigger tutorial flags, debug cheats (dev only).

Events are facts for UI/audio: money changed, room built/demolished, tenant moved
in/out with reason, person arrived, lift arrived/doors, charter earned, incident
started/ended, day/period changed, notification with severity.

### Time

- 1 tick = 15 game seconds. 240 ticks per game hour, 5,760 per day.
- App runs 30 ticks/s at 1× (a day ≈ 3.2 real minutes), with pause, 1×, 2×, 4× *(tune)*.
- Calendar: 7-day weeks (Mon–Sun), weekdays vs weekend schedules. Rent settles Monday
  06:00. No seasons or years; the clock shows Week N, weekday, HH:MM.
- Day periods (used by schedules, lift modes, lighting, music): `night` 22–06,
  `morning` 06–10, `midday` 10–14, `afternoon` 14–18, `evening` 18–22.

### Space

- Tile grid. Lot is 120 tiles wide. Floors run B6 (index −6) to F60 (index 60);
  floor 0 is street level. World metric for rendering: 16 units per tile, 48 units
  per floor.
- A room occupies `w` tiles on one floor (a few are 2 floors tall). Placing a room
  lays floor slab under it automatically (slab has a per-tile cost).
- Above ground, a floor's slab extent may not overhang the floor below. Below
  ground, a floor may not be wider than the floor above. Floor 0 must be concourse
  before anything goes above it.
- Taking something away never leaves anything floating. Demolishing, undoing or
  shrinking always works; wherever the thing removed holds something up (above ground
  something stands on it, below ground a basement hangs from it, or a stairwell lands
  on it), its slab stays behind as **bare floor**: an empty storey shell that carries
  what is above and can be built into again (without paying for the slab twice). The
  rest of its slab goes with it, and bare floor clears away by itself as soon as
  nothing rests on it any more. Bare floor itself is never demolished by hand.
- A room is **reachable** if a route exists from the street entrance (floor 0) to its
  door. Unreachable rooms get no tenants/customers and show a warning badge.

## 3. Rooms (original roster) *(all numbers tune)*

| id | Name | w | Cost | Charter | Notes |
|---|---|---|---|---|---|
| concourse | Concourse | per tile | 400/tile | 1 | Lobby. Floor 0, plus sky concourses on floors 12, 24, 36, 48. Express lifts stop only at concourses. |
| stairs | Stairwell | 2 | 1,500 | 1 | Links f and f+1. People tolerate ≤3 flights per trip. |
| escalator | Escalator | 4 | 6,000 | 2 | Links f and f+1. Tolerate ≤5 flights. Faster, higher capacity. |
| lift_local | Local lift | 2 | 30k + 4k/floor + 12k/car | 1 | Shaft spans ≤20 floors, 1–6 cars, 14 riders. |
| lift_express | Express lift | 3 | 80k + 6k/floor + 25k/car | 3 | Stops only at concourse floors (+ basement concourse-less stops at B1 parking not allowed). 1–4 cars, 28 riders, fast. |
| lift_service | Service lift | 2 | 20k + 3k/floor + 10k/car | 2 | Staff only: cleaners, porters, waste. |
| office_s | Studio office | 6 | 20k | 1 | 4 workers. Weekly rent. |
| office_l | Open-plan office | 12 | 45k | 2 | 10 workers. Weekly rent. Wants parking. |
| apartment | Apartment | 8 | 35k | 1 | 1–3 residents. Weekly rent. Wants quiet, grocer, garden. |
| penthouse | Penthouse | 14 | 150k | 4 | Floor ≥ 30. High rent, very picky. |
| hotel_room | Guest room | 5 | 18k | 2 | Nightly rate. Dirty after checkout until cleaned. |
| hotel_suite | Guest suite | 9 | 50k | 3 | Nightly rate, 2 guests, wants restaurant + parking. |
| housekeeping | Linen room | 4 | 15k | 2 | 3 cleaners, serves hotel rooms within ±6 floors. |
| cafe | Café | 6 | 25k | 1 | Daytime trade. Income per customer. |
| diner | Diner | 10 | 60k | 2 | Lunch + evening trade. Draws outside visitors. |
| shop | Boutique | 8 | 40k | 2 | Daytime/evening shoppers. |
| grocer | Grocer | 12 | 70k | 3 | Residents shop here; raises apartment appeal. |
| gym | Gym | 12 | 80k | 3 | Members from residents, guests, workers. |
| garden | Sky garden | 10 | 30k | 2 | No income. Calms people on the same and adjacent floors. |
| hall | Concert hall | 24 (2 floors) | 400k | 4 | Evening shows, big crowds in and out at once. |
| security | Security desk | 5 | 30k | 2 | Covers ±10 floors. Shortens incidents. |
| clinic | Clinic | 8 | 60k | 3 | Treats the unwell; required for charter 4. |
| plant | Plant room | 8 | 40k | 2 | Each powers 15 floors; uncovered floors risk outages. |
| waste | Recycling room | 8 | 35k | 3 | Basement only. Capacity per population; overflow hurts mood. |
| ramp | Car ramp | 8 | 50k | 2 | Floor B1 only. Entry for parking. |
| parking | Parking bay | 4 | 6k | 2 | Basement, same-floor or ramp-connected to a ramp. |
| tram | Tram stop | 24 | 500k | 4 | Basement. Brings visitors without street traffic. |
| beacon | The Beacon | 20 (2 floors) | 1,000k | 5 | Observatory, floor ≥ 50. Lighting it earns the final charter. |

Start money by difficulty: Relaxed 1,200k / Standard 800k / Tight 700k *(tune)*.
Demolish refunds 40% of what the room or shaft cost. Running costs: lifts and staffed rooms have weekly upkeep.

## 4. People, mood, tenancy

- Every person is simulated individually: workers, residents, hotel guests, visitors
  (shoppers, diners, concert-goers), staff (cleaners, guards, porters).
- Each has a home/base room, a daily schedule generated from role + weekday + seeded
  jitter, and a **mood** 0–100.
- A trip: pick destination → plan route (walk, stairs, escalator, lift legs with
  transfers at concourses; staff may use service lifts) → execute → arrive.
  Route choice minimises estimated time; people re-plan if a lift is out of service.
  No route = trip abandoned + mood hit + "no route" report on the room.
- Mood falls with waiting (non-linear past patience), crowding, long walks, noise,
  dirt, incidents; rises with quick trips, gardens, amenities, time. Mood colour band
  (Stackwell palette: calm teal → uneasy amber → fuming magenta) is shown on every person.
- Each rentable room has a **satisfaction** score: smoothed occupant mood + fit
  (noise from neighbours, required amenities present, rent level vs quality).
  Weekly review: low satisfaction → tenant gives notice and leaves; the reason is
  recorded and shown. Vacant reachable rooms attract tenants at a rate driven by
  tower reputation, rent level and fit.
- Rent/price level per room: Budget / Fair / Premium / Luxe. Higher = more income,
  pickier tenants.
- Population (for charters) = workers + residents + current guests + average daily visitors.

### Daily rhythm (weekday; weekend shifts toward leisure)

Workers arrive 07:00–09:30, lunch 11:30–13:30 (in-tower food if reachable, else out),
leave 16:30–19:00. Residents mostly leave in the morning and return in the evening,
with errands to grocer/gym/café. Guests check in 15:00–22:00, go out to eat in the
evening, check out 07:00–11:00; rooms are dirty until a cleaner reaches them.
Shoppers 10:00–21:00. Diners 18:00–22:00. Concerts end in one big surge.

## 5. Lifts

- Shaft = column of tiles over a floor range with 1..N cars. Player can extend/shrink
  the range, add/remove cars, toggle which floors are served, and set a **mode per
  day period**: Balanced, Up-peak (cars home low), Down-peak (cars home high),
  Lunch shuttle, Off. Sensible defaults so a new shaft just works.
- Dispatch is Stackwell's own: hall calls are assigned to the car with the lowest
  estimated time to serve (direction, load, stops en route), re-evaluated as cars
  move. Cars have door dwell, capacity, acceleration-free constant speed *(tune)*.
- Per-floor waiting queues are visible. Query API exposes wait-time stats per shaft
  and per floor for the overlay and the lift inspector.
- Lifts can break down (incident) and need a security/service response.

## 6. Economy

Income: weekly rent (offices, apartments, penthouses), nightly hotel rates, per-customer
sales (café, diner, shop, grocer), gym memberships, concert tickets, parking fees.
Costs: construction, weekly upkeep (lifts per car, staffed rooms, plant), incident
damage. Ledger keeps per-category totals per day and per week, with history for charts.
Loans: none. Bankruptcy: if cash < 0 for 7 consecutive days, game over (Relaxed: never).

## 7. City charters (progression) *(tune)*

| # | Charter | Needs |
|---|---|---|
| 1 | Groundbreak | start |
| 2 | Corner Block | population 250 |
| 3 | Mid-Rise | population 900, security desk, plant coverage for all built floors |
| 4 | High-Rise | population 2,500, clinic, a sky concourse, average mood ≥ 60, pass the city inspector's visit |
| 5 | Landmark | population 6,000, tram stop, concert hall, recycling capacity OK |
| 6 | Beacon of the City | population 10,000, The Beacon built, host the Lantern Night festival with average mood ≥ 70 |

Each charter unlocks rooms (table above) and is announced with a ceremony moment.
`query.charterProgress()` returns each requirement with current/target and met flag.

## 8. Incidents

Small kitchen fire (spreads slowly along a floor; security shortens), power outage on
floors without plant coverage, lift breakdown, burst pipe (room out of use), city
inspector visit (scores cleanliness, waits, mood), Lantern Night festival (visitor
surge). All seeded, all announced, all inspectable. Frequency scales with difficulty.

## 9. Quality-of-life requirements

Ghost preview with green/red and the exact reason text; drag to place runs of rooms
and to stretch concourse/shafts; undo/redo for builds; eyedropper (pick tool from
existing room); bulk rent setting; overlays (mood, wait time, satisfaction, noise,
reachability, income); pause/1×/2×/4×; zoom to cursor, drag/edge/keyboard pan,
minimap; click anything to inspect (person → where they are going and why they feel
that way; room → tenant, satisfaction breakdown, income history; lift → queues,
waits, schedule editor); notification feed with click-to-jump; 3 save slots +
autosave + export/import file; guided first-tower tutorial that can be skipped;
settings (UI scale, colour-blind safe mood palette, reduced motion, volumes);
full keyboard shortcuts with an on-screen cheat sheet.

## 10. Art direction

Warm, slightly stylised miniature-diorama look: each room is a little lit box seen
straight-on (orthographic), modelled in Blender and rendered to sprites. Soft global
illumination feel, rounded furniture, readable silhouettes, restrained palette with
one accent colour per room family (work = blue-grey, live = warm ochre, stay = plum,
eat = tomato, shop = mint, leisure = leaf green, service = slate). Day and night
(lights on, window glow) versions. The sky, city backdrop and weather are drawn by
the renderer with a real day/night cycle. People are small, simple, expressive figures.

### Sprite contract (`public/art/manifest.json`)

- Render scale: **64 px per tile, 192 px per floor** (4× world units). A room sprite
  is `w*64 × h*192` px, PNG with alpha, drawn to exactly fill its tiles (walls and
  slab edge included, no margin).
- Path: `public/art/rooms/{id}.{variant}.{state}.png`; `variant` is `a`,`b`,… (at
  least 2 per rentable room so runs do not look cloned); `state` ∈ `day`, `night`,
  `vacant`, plus `dirty` for hotel rooms and `closed` for shops/food.
- Lift shaft pieces: `shaft.{kind}.mid|top|bottom.png`, cars `car.{kind}.open|closed.png`.
- People: `public/art/people/{role}.png` sprite sheets, 8-frame walk + 2-frame idle,
  each frame 32×56 px, neutral grey clothing areas that the renderer tints.
- `manifest.json` lists every file with its room id, variant, state, pixel size.
- The renderer must draw a clean procedural fallback for anything missing from the
  manifest, so the game is always playable without the art.
