# Stackwell simulation API

Reference for renderer and UI authors. Everything lives in `src/sim` and is imported from
`src/sim/index.ts`. Exact types are in `src/sim/types.ts`; this page explains how to use them.

## Creating, stepping, saving

```ts
import { createSim, loadSim, ROOM_DEFS, TICKS_PER_HOUR } from '../sim';

const sim = createSim({ seed: 1234, difficulty: 'standard', name: 'My Tower' }); // debug?: true enables cheats
const events = sim.step();          // advance one tick (15 game seconds); returns SimEvent[]
const res = sim.check(cmd);         // validate only (ghost preview); never mutates
const res2 = sim.apply(cmd);        // validate + mutate; CommandResult
sim.undo(); sim.redo();             // build commands only, see below
const fx = sim.drainEvents();       // events raised by apply/undo/redo (money, roomBuilt, …)
const save = sim.serialize();       // JSON string; the state object *is* the save
const again = loadSim(save);        // throws SaveError on bad/unsupported data; migrates old versions
```

- The app runs 30 ticks/s at 1× (one game day ≈ 3.2 real minutes). Call `step()` N times per
  frame for 2×/4×. `step()` averages under 1 ms with ~10,000 people (see Performance).
- `sim.state` is the live, read-only `GameState`. Never mutate it; never keep references across
  `loadSim` (a new Sim owns a new state object).
- `step()` returns tick events. Events caused by your own commands (`money`, `roomBuilt`, …) are
  queued separately: call `drainEvents()` once per frame after applying commands.
- After `gameOver` is set, `step()` returns `[]` and commands fail with `gameOver`.

## Coordinates and time

| Thing | Convention |
|---|---|
| Tile x | integer `0..119` (`LOT_W` = 120). A room covers `[x, x + w)`. |
| Floor | integer `-6..60` (`MIN_FLOOR`/`MAX_FLOOR`); `0` is street level, `-1` is B1. |
| World units | 16 per tile, 48 per floor (`UNITS_PER_TILE`, `UNITS_PER_FLOOR`). Sprites are 4× that. |
| Room door | `x + w / 2` on `room.floor` (2-floor rooms: bottom floor). |
| Shaft | tiles `[x, x + w)` on every floor `bottom..top`; door at `x + w / 2`. |
| Car position | `car.pos` is a fractional **absolute floor** (e.g. `12.5` = halfway 12→13). |
| Person x | fractional tile centre `person.x`; `person.floor` is the floor they stand on. |
| Tick | 15 game seconds; 240/hour, 5,760/day, 40,320/week. Tick 0 = Monday 00:00 of week 1; new games start at Monday 06:00. |

Clock: `sim.query.clock()` → `{ week, weekday, hour, minute, period, weekend, label: "Week 3 · Tue 08:15" }`.
Periods: `night` 22–06, `morning` 06–10, `midday` 10–14, `afternoon` 14–18, `evening` 18–22.

### Where to draw a person (`state.people`, safe to read every frame)

| `loc` | Draw at |
|---|---|
| `offsite` | not drawn (outside the tower) |
| `room` | inside room `room` at `(floor, x)`; `x` is spread across the room width |
| `walk` | `(floor, x)`, facing `dir` (−1 left / +1 right) |
| `idle` | `(floor, x)` standing (stranded or about to retry a trip) |
| `flight` | on stairs/escalator room `transit`: fractional floor `floor + prog * (leg.to − leg.from)` where `leg = route[leg]`; x = `leg.x` |
| `queue` | at shaft `transit` on `floor`, direction `dir`; `x` is their spot in the line (left of the shaft door). Queue order: `shaft.queues[floor − bottom].up/down` |
| `car` | inside car `car` of shaft `transit`: use `query.carOf(id)` or `shaft.cars.find(c => c.id === person.car).pos`; x = shaft door |

`role` picks the sprite sheet (`worker`, `resident`, `guest`, `visitor`, `cleaner`, `guard`, `porter`,
`inspector`); `mood` 0–100 picks the band colour (`moodBand(m)`: calm ≥ 55, uneasy ≥ 30, fuming).
People who arrive from the street appear on floor 0 about 8 tiles from the lift or room they need
(the street runs along the whole front), and leave the same way: fade them in/out.

### Safe-to-read-each-frame fields

`state.tick`, `state.cash`, `state.people[*]` (`loc, floor, x, dir, prog, transit, car, role, mood, room`),
`state.shafts[*]` (`x, w, bottom, top, cars[*].pos/dir/phase/riders.length, queues`),
`state.rooms[*]` (`kind, floor, x, w, h, variant, tenant, dirty, closedUntil, occupants, sat`),
`state.incidents`, `state.notifications`, `state.stats`, `state.charter`.
Room sprite state: `closedUntil > tick` → `closed`/dark, `dirty` → `dirty`, rentable with
`tenant === null` → `vacant`, otherwise `day`/`night` by clock. `variant` (0–2) picks the art variant.

Queries are computed on demand: call overlays/reports when the panel is open or a few times per
second, not every frame for every room.

## Commands (`Command` union)

Every command returns `CommandResult`: `{ ok: true, cost, id, text }` or
`{ ok: false, reason: ReasonCode, text }`. `text` is ready to show (e.g. *"Would overhang: floor 4 has
no floor under tile 31. Above ground, a floor cannot stick out past the floor below."*). `cost` is
what was charged (negative = refund); `id` is the new room/shaft id where relevant.

| Command | Notes |
|---|---|
| `placeRoom {kind, floor, x, w?}` | `w` only for `concourse` (per tile). Lays slab automatically (120/tile). Stairs/escalators also lay the landing on `floor + 1`. A concourse run may pass over concourse already on that floor (dragging to extend a lobby): those tiles are skipped, and each new stretch becomes its own room, charged for its own tiles only. Undo removes every stretch the run built. |
| `placeShaft {kind, x, bottom, top, cars?}` | Lifts. A shaft placed through concourse tiles carves its doorway out of the lobby (those tiles are refunded). |
| `resizeShaft {shaftId, bottom, top}` | Extend (charged per floor) or shrink (40% refund per floor). A shrink never strands anything: the cut-off part stays as bare floor where something rests on it and goes with its slab elsewhere. Riders/queues outside the new range are dropped at the nearest floor and re-plan. |
| `addCar` / `removeCar {shaftId}` | `removeCar` takes the emptiest car; riders step out and re-plan. A shaft may have 0 cars (it then does not run). |
| `demolishRoom {roomId}` / `demolishShaft {shaftId}` | 40% refund (of the room's cost, slab included; nothing extra is charged or refunded for slab that stays). Tenants leave (reason `demolished`), occupants step out. Its slab stays as bare floor wherever it holds something up (see Bare floor below) and is removed everywhere else. Never refused for support reasons; the check's text says when the floor stays. |
| `setRent {roomIds[], level}` | `budget/fair/premium/luxe` (bulk). Rent for rentable and hotel rooms; the price level for commercial rooms (food, shops, leisure, clinic, parking). |
| `setLiftServed {shaftId, floor, served}` | Express lifts can serve only concourse floors. |
| `setLiftMode {shaftId, period, mode}` | `balanced`, `upPeak` (cars home low), `downPeak` (home high), `lunch` (home at food floors), `off`. |
| `setLiftHome {shaftId, floor or null}` | Preferred idle floor in balanced mode. |
| `rename {target: 'room'/'shaft'/'tower', id, name}` | ≤ 40 chars. |
| `setPolicy {policy, value}` | `quietHours` (less noise, late venues close at 22:00), `staffOvertime` (cleaners 24 h, +upkeep), `lobbyMusic` (softer wait penalty in the lobby, +upkeep). |
| `refitRooms {roomIds[]}` | Late game. Takes every listed room up one refurbishment tier (0..3) and charges the sum; all-or-nothing. Tier 1/2/3 unlock with charter 3/4/5 and cost 35% / 90% / 200% of the room's build cost. Each tier: +4 satisfaction, +6% rent / nightly rate / prices, and a bigger room (venues and hotel rooms seat 12% more; offices from tier 2 hold 12% more workers). Rentable, hotel and commercial rooms only (not parking bays). Not undoable. |
| `upgradeShaft {shaftId, part: 'drive' \| 'cabin'}` | Late game. `drive`: cars 20% faster; `cabin`: cars carry 20% more riders. Three levels each (charter 3/4/5), priced per car: 1.5× / 3.0× / 5.0× the car price × cars in the shaft. Each level adds 15% to the shaft's weekly upkeep. Not undoable. |
| `commission {project}` | Late game. One-off civic project, `'lobbyMural'` (charter 3, 800k, reputation +2), `'atriumFountain'` (4, 3.5M, rep +3 and everyone feels a little better each hour), `'lightSculpture'` (5, 10M, rep +4, 8% more visitors), `'skyTelescope'` (5, 25M, rep +5, 10% more visitors, a little calm). Stored in `state.commissions`. Not undoable. |
| `tutorialFlag {flag, value}` | Stored in `state.tutorial`. |
| `cheat {cheat, amount?, incident?}` | Debug games only (`createSim({debug: true})`): `money`, `charter`, `fillTenants`, `incident`, `crowd`. |

Reason codes: `invalidArgs, unknownKind, outOfBounds, floorTooLow, floorTooHigh, zoneBasementOnly,
zoneB1Only, zoneAboveGroundOnly, zoneConcourseFloor, occupied, overhang, widerThanAbove, needsLobby,
parkingNotConnected, locked, cash, unknownTarget, shaftTooTall, shaftTooShort, expressBasement,
tooManyCars, tooFewCars, notServable, notRentable, nothingToUndo, nothingToRedo, undoExpired,
gameOver, debugOnly, notOnShaft, notRefittable, maxedOut, alreadyDone`.

**Undo/redo** covers build commands (place, resize, cars, demolish). Undo of a build refunds the
full cost, and gives back exactly what the build changed: the floor slab it laid is taken up again
by the same rule as a demolish (a tile that still holds something up stays as bare floor and is
deducted from the refund), and the lobby (concourse) tiles a lift shaft carved out of the lobby are
restored exactly as they were, charging back the carve refund, so `state.cash` returns to the cent.
Undo of a demolish lays back the slab the demolish cleared away (recorded as `slab` on the undo entry)
and restores the room/shaft (vacant), charging back the refund. Demolish-then-undo, undo-then-redo and
undo-demolish-undo all round-trip. Entries older than one game day expire; the stack holds 50. A new
build clears redo. The refit, lift upgrade and commission commands are not undoable.

### Building rules (summary)

- Floor 0 needs a concourse before anything goes up or down (`needsLobby`).
- Above ground, every new slab tile needs slab below it (`overhang`); below ground, slab above it
  (`widerThanAbove`). Room/shaft placements in one ghost run support each other.
- **Bare floor**: slab with no room or shaft on it. Slab stays only while something needs it: a room
  or shaft on it, a stairwell/escalator landing on it, or (above ground, street level included) slab
  directly above it / (below ground, street level included) slab directly below it. Every removal
  (demolish, shrink, undo of a build) clears the slab nothing needs in its columns, cascading, so
  nothing is ever left over empty air and bare floor never outlives what it carries. People standing on
  cleared floor step to the nearest floor left on that storey (or the street); walkers there re-plan.
  Building into bare floor is an ordinary build that needs no new slab. Loading a save clears any bare
  floor that carries nothing (older versions kept all slab forever). Queries: `bareFloor(floor, x)`
  (what a tile of bare floor holds up, with a sentence for the UI) and `demolishKeeps(kind, id)`
  (how many tiles would stay as bare floor).
- Concourses only on floors 0, 12, 24, 36, 48. Offices, homes, hotel rooms, gardens: floor ≥ 1.
  Penthouse ≥ 30, Beacon ≥ 50. Recycling, parking, tram: basements; car ramp: B1 only.
- Parking bays on B1 must share a slab run with a ramp; deeper bays must sit under a connected bay.
- Local lifts span ≤ 20 floors (1–6 cars × 14), express ≤ 61 floors, never below 0, stop only at
  floors with a concourse room (1–4 cars × 28), service lifts ≤ 30 floors, staff only (1–4 × 10).
- Walkable area per floor = contiguous slab (floor 0 is all walkable: it is the street). A gap in
  the slab splits a floor; rooms on the far side need their own connection.
- Reachable = a route exists from the street under the trip rules: ≤ 3 stair flights, ≤ 5 escalator
  flights per trip; lift-to-lift changes only on a floor with a concourse (staff exempt).

## Events (`SimEvent` union)

`money {amount, cash, category}` · `roomBuilt/roomDemolished {roomId, kind, floor, x}` ·
`shaftBuilt/shaftChanged/shaftDemolished` · `tenantIn {roomId, tenant}` ·
`tenantNotice/tenantOut {roomId, tenant, reason, text}` · `guestCheckIn/guestCheckOut/roomCleaned {roomId}` ·
`personArrived {personId, roomId}` · `liftArrived {shaftId, carId, floor}` · `liftDoors {…, open}` ·
`charter {level, name}` · `incidentStart {incidentId, kind, floor, text}` · `incidentEnd {…, outcome}` ·
`period {period}` · `hour {hour}` · `day {day, weekday}` · `week {week}` · `notification {note}` ·
`roomRefitted {roomId, tier}` · `shaftUpgraded {shaftId, part, level}` (also raises `shaftChanged`) ·
`commissioned {project, name}` · `lantern {phase: 'scheduled' | 'started' | 'sample' | 'ended', score, grade}` ·
`gameOver {reason}`.

Per-customer income is booked silently (no `money` event) to keep event volume low; watch
`state.cash` or the ledger for totals. `notification.note` carries `severity` (`info/good/warn/bad`)
and an optional jump target (`floor`, `x`, `roomId`, `shaftId`).

## Queries (`sim.query`)

| Query | Returns |
|---|---|
| `clock()` | `Clock` |
| `summary()` | name, clock, cash, population, avgMood, reputation, charter, people in tower, gameOver |
| `overlay(kind)` | `kind ∈ mood, wait, satisfaction, noise, reachability, income`. `rooms[]` = `{roomId, floor, x, w, h, value, t, label}` with `t` 0 (good) … 1 (bad) for colouring; `floors[]` per floor index (`floor + 6`), `null` = no data. |
| `roomReport(id)` | tenant, satisfaction + breakdown (`mood, noise, amenities, rent, service, cleanliness` with weights), 14-day income history + today, weekly estimate, problems with text, last move-out record |
| `personReport(id)` | role label, home, "doing" sentence, destination, mood band, recent mood events (newest first: `{tick, delta, cause, text}`), remaining route legs |
| `shaftReport(id)` | per floor: served, waiting up/down, smoothed wait, longest wait now; cars (pos, dir, phase, load, capacity, target); today's avg/max wait, riders, 24-hour wait history, current mode, upkeep, problems |
| `ledger()` | cash, today/week/lifetime by category, last 28 days and 52 weeks, weekly upkeep and rent estimates |
| `charterProgress()` | current charter, next requirements (`{key, label, current, target, met}`), unlocks, all charters with earned tick |
| `routePreview(from, to, staff?)` | legs, estimated ticks, flights, lift legs, or a reason when there is no route |
| `buildable()` | every buildable with name, family, cost (shafts: 2 floors + 1 car), size, charter, locked, affordable, description |
| `ghost(spec)` | cheap validation of a drag run: `{kind, floor, xs[], w?, bottom?, top?}` → per placement ok/reason/text/cost/running cost; earlier placements in the run count as built |
| `hit(floor, x)` | room or shaft under a tile |
| `bareFloor(floor, x)` | bare floor at a tile: `{holds, floor, text}` (what rests on, hangs from or lands on it), else null |
| `demolishKeeps(kind, id)` | `{tiles, above, below}`: how much of a room's or shaft's floor would stay as bare floor if demolished |
| `reachable(roomId)`, `room(id)`, `shaft(id)`, `person(id)`, `carOf(personId)`, `powered(floor)` | lookups |
| `advice(limit = 5)` | The most costly current problems, worst first: `Advice[]` = `{code, key, severity, impact, text, target: {roomId, shaftId, floor, x}}`. See "Advisor" below. |
| `lantern()` | `LanternReport`: phase, countdown, **live score**, the four weighted components, grade thresholds, hourly samples, best/last grade and tips. See "Lantern Night" below. |
| `improvements()` | Everything late-game money can buy: commissions (cost, charter, built, affordable, effect), per-shaft upgrade quotes (`drive` / `cabin`: level, next cost, locked, reason, effect; current speed and capacity) and a refit summary (eligible rooms, rooms per tier, cost of one more tier everywhere). |
| `refit(roomId)` | `RefitInfo`: tier, max tier, next tier's cost and charter, `locked`, `affordable`, `reason` (text when it cannot be bought), `effects[]` (short phrases for a tooltip). |

`ROOM_DEFS[id]` gives name, size, cost (shafts: base + `lift.perFloor`/`perCar`), charter,
family (art accent), description (tooltip text), zone, capacity, price, upkeep, noise, wants.

## Systems in brief

- **People** follow per-role day plans built lazily each day from role, weekday and seeded jitter
  (workers 07:00–09:30 in, lunch 11:30–13:15, out 16:30–19:00; residents out in the morning and home
  in the evening with errands; guests 15:00–21:30 check-in, 07:00–11:00 check-out; visitors by the
  hour; staff shifts). Trips are planned as legs: walk, stairs, escalator, lift. At a lift stop a
  person picks the least busy of parallel shafts within 10 tiles that serve the same trip.
- **Lifts**: each hall call goes to the car with the lowest estimated time to serve it (direction,
  committed stops, load; full cars are not eligible), re-evaluated every tick with hysteresis. Cars
  run collective control over their car calls and assigned calls; idle cars park by mode.
- **Mood** falls with waits beyond patience (non-linear), crowding, long walks, stair climbs, noise at
  night, dirt, incidents, full or closed venues and failed routes; rises with gardens, good venues,
  quick trips and time.
- **Satisfaction** (hourly, smoothed) per rentable/hotel/shop room; tenants review on Monday after
  rent: below the rent level's threshold (budget 36 / fair 48 / premium 58 / luxe 68) they give notice, and leave
  the next Monday (or at once if far below or unreachable). Lift service is the heaviest part for offices (40%) and
  homes (25%). Every unhappy move-out costs 1 reputation. Vacant reachable rooms attract tenants 08:00–20:00, at a
  rate that falls off sharply when the room would score below its rent level's threshold (judged with the tower's
  current mood, capped at 65).
- **Economy**: rent accrues daily, settles Monday 06:00 with weekly upkeep (lift cars, staffed
  rooms, and maintenance on rentable rooms: 12% of the listed rent while let, 55% while vacant, × (1 + floor / 12),
  pro rata for rooms built during the week; see `maintenanceOf`). Hotel nights, sales, gym, tickets, parking and clinic
  income are booked per visit. Cash < 0 at 7 consecutive day ends = game over (never on Relaxed).
- **Incidents**: kitchen fires spread along a floor until a guard arrives; outages hit built floors
  above 2 or below B1 that no plant room covers; lift breakdowns evacuate the car; burst pipes close a
  room; the inspector tours up to six rooms for the High-Rise charter; Lantern Night is the final test.
- **Population** = workers + residents + guests + average daily outside visitors (last 7 days).

## Advisor (`query.advice(limit = 5)`)

Returns the top `limit` current problems, worst first (ties broken by `key`). Pure read model: call it
when the advisor panel is open or a few times per second. Each item:

```ts
interface Advice {
  code: AdviceCode;      // stable kind of problem, see below
  key: string;           // stable id of this instance, e.g. 'longWaits:shaft:12:floor:5': use it for dismissals / highlighting
  severity: 'info' | 'good' | 'warn' | 'bad';
  impact: number;        // 0..100, comparable between codes; what the list is sorted by
  text: string;          // a sentence ready to show
  target: { roomId: number; shaftId: number; floor: number | null; x: number | null }; // -1 / null when not applicable; jump the camera to (floor, x)
}
```

| code | when | target |
|---|---|---|
| `longWaits` | a served floor of a shaft has smoothed waits > 3 min or 8+ people queued with a long wait (one item per shaft: its worst floor) | shaft + floor |
| `brokenLift` | a car is stuck | shaft + car floor |
| `deadShaft` | a shaft has no cars | shaft |
| `unreachable` | rooms with no route from the street (one item per floor) | first room on the floor |
| `dirtyNoLinen` | dirty guest rooms with no linen room within 6 floors (per floor) | a dirty room |
| `dirtyRooms` | 4+ guest rooms waiting to be cleaned although a linen room is in range | a dirty room |
| `unpowered` | built floors above 2 / below B1 with no plant room within 7 floors (contiguous runs) | first floor of the run |
| `wasteOverflow` | population above recycling capacity, or waste piling up behind venues | a recycling room if any |
| `lowCash` | `lowCash:red` cash below zero (days to bankruptcy); `lowCash:rent` cash + rent due − upkeep < 0 before rent day; `lowCash:thin` less than a quarter of a week's upkeep spare | none |
| `noticeGiven` | a tenant has given notice (text says why: the worst satisfaction part) | the room |
| `tenantAtRisk` | satisfaction within 4 points of the notice threshold | the room |
| `noFood` | 20+ workers and no reachable café or diner | none |
| `closedRooms` | 3+ rooms out of use (fire, pipe, power cut) | first closed room |
| `fullVenue` | a venue turned away 8+ customers today | the venue |

The Lantern Night tips are drawn from the same list.

## Lantern Night (`query.lantern()`)

Lantern Night is the last charter requirement (charter 6 also needs the Beacon and 6,500 population). It is
now a graded, legible challenge rather than a single mood threshold.

- **Preparation window.** Once every other requirement is met, the city books the first Saturday 18:00 that is
  at least **3 days** away (`lantern` event `scheduled`, notification, `phase: 'preparing'`, `startsIn` ticks).
  The live score is available from that moment.
- **Score (0..100)** = Σ weight × component, all four shown in `components[]` with `value` 0..100, `weight` and `detail` text:
  `mood` 50% (mean mood of everyone in the tower: 30 → 0 … 80 → 100), `waits` 30% (average lift wait; during the festival
  its own window from 18:00: 1.5 min → 100, −14 per extra minute), `upkeep` 10% (dirty guest rooms, closed rooms, uncollected waste, unpowered floors),
  `calm` 10% (no live fire, power cut, stuck lift or burst pipe).
- **Live score.** `score` is what the festival would score if it ended now (before the start: the current composite;
  during it: the mean of the hourly `samples` plus this moment). `grade` is its grade. `tips[]` lists the costliest
  shortfalls first with a place to look (`floor` / `shaftId` / `roomId`).
- **Grades.** `thresholds` = bronze 55, silver 70, gold 85. The festival runs 18:00–23:00 and is sampled each hour
  (`lantern` event `sample`); the final score is the mean of the samples. **Silver or gold earns the charter**
  (`charter.festivalPassed`; the requirement reads "Host Lantern Night and earn silver or gold"). Bronze or less
  is simply held again on a later Saturday with the same 3-day notice: nothing is lost, the best grade is kept
  (`charter.festivalGrade`, `festivalTries`), and the failure notification names the first thing to fix. Reputation
  +2 / +5 / +8 for bronze / silver / gold.
- `phase`: `locked` (requirements unmet) · `ready` (about to be booked) · `preparing` · `live` · `done`.

## Late-game spending

Once the tower is built out (about week 21, around charter 6) rent outruns everything left to build, so three
optional, charter-gated money decisions exist (none of them is needed to progress; tier 1 and level 1 only unlock at
charter 3). Since the 2026-11 economy pass they add up to about $140M for a full tower against roughly $4.5M a week of
operating profit, so they stay a choice for months of game time (see Balance notes):

- **Refits** (`refitRooms`, `query.refit`): tier 0..3 on rentable, hotel and commercial rooms. Satisfaction +4 per tier
  (the room can hold a Premium / Luxe rent), income +6% per tier, bigger rooms. `Room.tier` (absent = 0). A refitted
  rentable room's maintenance follows its listed rent, so it rises by the same 6% per tier.
- **Lift modernisation** (`upgradeShaft`): `Shaft.drive` / `Shaft.cabin` 0..3 (absent = 0). Speed and rider capacity are read
  through `liftSpecOf` everywhere (dispatch, queues, route estimates, `shaftReport().cars[].capacity`); weekly upkeep +15% per level.
- **Commissions** (`commission`): `state.commissions: CommissionId[]`. Reputation target bonus, visitor draw and a little hourly calm.

Spending uses the `construction` ledger category (no new categories), so the ledger UI is unchanged.

## Save validation

`loadSim` validates **every field** of a save (type, whole-number-ness and range) and the references between
objects (ids unique, rooms and shafts on slab and not overlapping, members/queues/cars/riders agree with the people
who say they are in them, routes in range, the books balance) before anything reaches the simulation. A bad save
throws `SaveError` whose message names the first bad path, e.g.
`Save file is damaged at rooms[12].x: expected a whole number from 0 to 119, got "abc".` Derived counters (room
occupants) are repaired instead of rejected. `tests/sim/savefuzz.test.ts` corrupts random fields of valid saves
and asserts each load either throws `SaveError` or yields a state that runs for hours of game time with every
invariant intact. Save version is now 2 (`MIGRATIONS[1]` adds `commissions`, `charter.festivalGrade`, `charter.festivalTries`).

## Performance

`tests/sim/bench.test.ts` (`npm run bench`) builds a full 60-floor tower (894 rooms, 22 shafts, 128 cars), tops it
up to at least 10,000 simulated people and times one game day of `step()`. Apple M4 Max, Node 26:
**0.49 ms average per step, p99 1.8 ms, worst 4.1 ms**. Budget is 3 ms average.

Second case: demolish the busiest lift at 08:00 rush hour in the 10k-person tower (about 760 people queued or
riding). Before: worst step 73 ms. Now: **worst step 4.4 ms** (budget 8 ms). People re-planning from where
they stand (dropped by a building change, stranded, turned away) share a route cache keyed by (floor, tile,
destination) that is cleared with the topology (`World.topoVersion`), at most 10 uncached searches run per tick
(the rest wait a tick or more: `routeShared` / `DEFERRED`), and stranded people retry on a staggered, backing-off
timer (`retryDelay`). A full-tower save (5 MB) is validated and loaded in about 30 ms.

How it stays cheap: people idle in rooms cost one comparison per tick; queued/riding people cost nothing (the lift
system owns them); routes are cached and only recomputed when the topology changes; lift dispatch only evaluates
floors with waiting people. Derived caches (occupancy grid, walk areas, transit graph, live shaft stops, route cache,
noise map, rooms-by-kind) are rebuilt from state after load or on change and never serialised.

## Resolutions where DESIGN.md was silent or unworkable

- **Lobby vs. lifts.** Shafts occupy their tiles on every floor, including the lobby. Placing a
  shaft through concourse tiles carves them out (refunded) instead of failing, so a lobby can be
  dragged first and lifts dropped into it.
- **"Floor 0 must be concourse before anything goes above it"** is read as: a street-level
  concourse must exist before building on any floor other than 0. Shops/cafés may sit on floor 0.
- **Walkability** = contiguous slab per floor; floor 0 is entirely walkable (it is the street).
  Bare floor is walkable. Slab nothing needs is removed by demolition (see Bare floor), so taking out
  a room with nothing above it can split a floor.
- **Transfers at concourses**: a rider may change from one lift to another only on a floor that has
  a concourse room (staff are exempt). Stairs/escalators between two lift legs reset this.
- **Express lifts** stop only at concourse floors that actually have a concourse room.
- **Service lifts**: 1–4 cars, ≤ 30 floors (the table gave no numbers).
- **Zero cars** is allowed (`removeCar` down to 0) so the inspector/UI can show a dead shaft; the
  table's "1–6 cars" is the range for placement.
- **Plant coverage**: a plant covers its floor ±7. Floors B1–2 run off the street connection and
  never need coverage (otherwise the Groundbreak tower would black out before plants unlock).
- **Porters** belong to recycling rooms; waste only matters once population passes the 1,500 the
  city collects for (no recycling before charter 3 would otherwise be a soft-lock).
- **Inspector** books itself once every other High-Rise requirement is met; a failed visit can be
  re-booked after 4 days. Pass mark 60 (cleanliness 30%, waits 25%, tower mood 25%, the
  inspector's own trip 20%).
- **Lantern Night** is booked for the first Saturday 18:00 at least three days after every other final-charter
  requirement is met (a preparation window with a live score), runs 18:00–23:00 with a visitor surge, and is scored
  from a weighted composite (mood 50%, lift waits 30%, upkeep 10%, calm 10%) sampled hourly. Bronze 55, silver 70, gold 85;
  silver or gold passes. A lesser night is re-run on a later Saturday with the same notice, at no cost. See "Lantern Night".
- **Visitors**: daily outside visitors are capped near 300 + 1.6 × (workers + residents + guests),
  so a tower cannot be grown on shoppers alone.
- **Charter population thresholds** were tuned to 250 / 900 / 2,500 / **5,000 / 6,500** (DESIGN
  had 6,000 / 10,000 marked *tune*): with the roster's densities a full 60-floor lot holds about
  2,600–3,500 residents/workers/guests, and the visitor cap keeps visitors below ~1.6× that, so a
  10,000 population is out of reach for any mixed tower. A Landmark (charter 5) tower draws 25% more
  outside visitors.
- **Office market**: office move-ins slow sharply once workers exceed 4 × (residents + guests + 150),
  so an all-office tower stalls; the city wants a lively, mixed address. The same ratio now also softens office
  **rent** smoothly (`rentOf`: list price × √market, never below 60%): businesses bargain down where nobody
  lives, sleeps or shops nearby. A mixed tower (ratio ≥ 1) is untouched.
- **Staff and service lifts**: where a running service lift exists, staff route-plan with a 20-tick penalty per
  guest-lift boarding, so they use the staff lift when it connects their floors (and still use guest lifts
  when it does not). Guests can never board a service lift.
- **Tight difficulty**: start cash 700k (was 500k), weekly upkeep × 1.45 (new `UPKEEP_MULT`), plus the existing
  demand ×0.9, mood sensitivity ×1.2, incidents ×1.5. **Relaxed** pays upkeep × 0.75 (since the 2026-11 economy pass).
- **Room numbers** (all *tune*): studio office 5 workers, open-plan 12, apartment 1–4 residents,
  penthouse 1–4, guest room 1–2 guests, suite 1–3, hall 400 seats with shows Wednesday–Sunday.
- **Rent** accrues daily and is paid on Monday 06:00 (so a tenant who leaves mid-week still pays
  for the days they stayed).

## Balance notes

Tuned with the headless bots in `tests/sim/bot/` (`npm run balance`; the quick checks run in `npm test`).
Bots play only through `apply`/`query`. Standard unless stated.

### Economy pass (2026-11): careless towers can fail, late cash stays a decision

Before this pass a careless tower could not lose: rentable rooms paid for themselves in about three weeks, maintenance
was 8% of rent whether a room was let or empty, and tenants put up with lift waits of over an hour (satisfaction
stayed above the Fair line at mood ~22 and zero lift service). The naive bot never went bankrupt and a finished tower
earned $9-10M a week with nothing left to buy by about day 200.

**What changed** (no state shape, command, event or query shape changed; `SAVE_VERSION` is still 2 and old saves load
as they are, they simply pay the new upkeep from their next rent day):

| Knob | Where | Old | New |
|---|---|---|---|
| Maintenance, let rentable room | `MAINTENANCE_RATE` | 8% of base rent | 12% of *listed* rent (rent level × refit tier) |
| Maintenance, vacant rentable room | `MAINTENANCE_VACANT_RATE` (new) | 8% | 55% of listed rent |
| Maintenance rises with height | `MAINTENANCE_PER_FLOOR` (new) | — | × (1 + floor / 12): floor 12 ×2, floor 30 ×3.5, floor 60 ×6 |
| Rooms built mid-week | `maintenanceOf` | full week | pro rata for the days they have stood |
| Notice thresholds budget / fair / premium / luxe | `RENT_THRESHOLD` | 30 / 40 / 52 / 62 | 36 / 48 / 58 / 68 |
| Office satisfaction weights (mood, noise, amenities, rent, service, clean) | `satWeights` | .25 .10 .17 .13 .30 .05 | .23 .10 .12 .10 **.40** .05 |
| Home satisfaction weights | `satWeights` | .25 .20 .20 .12 .18 .05 | .23 .18 .17 .12 **.25** .05 |
| "Rent vs quality" mix (mood, amenities, service, noise) | `computeParts` | .35 .25 .25 .15 | .30 .20 .35 .15 |
| Move-in fit | `attractTenants` | (predicted − 25) / 45 in 0.15..1.4, predicted with mood 65 | (predicted − threshold + 6) / 30 in 0.03..1.4, predicted with min(65, tower mood + 5) |
| Reputation per unhappy move-out | `REPUTATION_PER_MOVE_OUT` (new) | 0 | −1 |
| Lift upkeep per car, local / express / service | `ROOM_DEFS` | 1.2k / 2.5k / 0.8k | 1.8k / 3.8k / 1.2k |
| Staffed room upkeep (escalator, guest room/suite, linen, café, diner, shop, grocer, gym, garden, hall, security, clinic, plant, recycling, tram, Beacon) | `ROOM_DEFS` | 600, 150/300, 2.4k, 1.8k, 4k, 2.6k, 4.5k, 4k, 600, 18k, 3k, 5.5k, 2k, 2k, 12k, 8k | 750, 200/400, 3k, 2.2k, 5k, 3.2k, 5.6k, 5k, 750, 22k, 3.8k, 6.8k, 2.5k, 2.5k, 15k, 10k |
| Lift modernisation price (× car price × cars) | `LIFT_UPGRADE_FRAC` | 1.0 / 2.0 / 3.5 | 1.5 / 3.0 / 5.0 |
| Commissions mural / fountain / sculpture / telescope | `COMMISSIONS` | 0.6 / 2.5 / 7 / 18M | 0.8 / 3.5 / 10 / 25M |
| Relaxed upkeep multiplier | `UPKEEP_MULT` | 1 | 0.75 |

Unchanged on purpose: start cash (800k Standard), every build price and rent, the refit prices and steps (the
improvements panel quotes 35% / 90% / 200% and +6%), Tight's ×1.45 upkeep, mood and lift rules. The tutorial opening
(lobby, lift, studio offices, café) costs what it did and the competent bot still reaches charter 2 on day 7-9.

**Bot profiles** (`tests/sim/bot/matrix.ts`, 8 seeds each, run in parallel child processes by `npm run balance`):
`competent` (CompetentBot), `hoarder` (the same bot, never buys improvements: shows how fast idle cash piles up),
`careless` (`CompetentBot.careless`: same layouts and charter box-ticking, but builds a floor whenever it can pay for
one, on a single 2-car local lift stretched to floor 19, with no café, gardens, basement shops, extra cars, service
lifts, rent or policy changes), `naive` (NaiveBot: studio offices on one one-car lift). Ad hoc:
`MATRIX=competent:standard:200,careless:tight:100 SEEDS=1-8 npx vitest run tests/sim/bot/balance.test.ts -t "ad hoc" --silent=false`.

**Before → after** (8 seeds each; days are game days; ranges are min-max over seeds):

| Profile, difficulty (days run) | Bankrupt | Reached ch3 / ch4 / ch6 | Charter 4 day | Cash at charter 5 | Cash at end | Op. profit / week at end | Improvements bought |
|---|---|---|---|---|---|---|---|
| competent, Standard (200) | 0 → 0 | 8/8/8 → 8/8/8 | 73-77 → 84-85 | 0.7-2.2M → 2.0-2.3M | 8.1-10.8M → 7.1-8.5M | 9.1-10.1M → 4.5-4.9M | 91-104M → 33-34M |
| hoarder, Standard (200) | 0 → 0 | 8/8/8 → 8/8/8 | 73-77 → 84-85 | same as competent | **83-93M → 39-41M** | 6.4-7.0M → 4.1-4.5M | — |
| careless, Standard (100) | 0 → 0 | **8**/0/0 → **0**/0/0 | — | — | 5.8-6.3M → −61k-90k | 1.3-1.4M → −16k-253k | — |
| naive, Standard (100) | **0 → 8** (day 42-49) | 0/0/0 → 0/0/0 | — | — | 1.9-2.3M → bankrupt | ~0.2M → — | — |
| competent, Tight (200) | 0 → 0 | 8/8/8 → 8/8/**0** (ch5 day 148-151) | 85 → 106-113 | 1.2-2.1M → 3.6-3.9M | 6.9-7.2M → 6.9-7.2M | 8.5-8.9M → 2.2-2.3M | 73-77M → 7-8M |
| careless, Tight (100) | **0 → 8** (day 84-98) | 8/0/0 → 0/0/0 | — | — | 2.8-4.0M → bankrupt | — | — |
| naive, Tight (100) | 0 → 8 (day 49) | 0/0/0 | — | — | — | — | — |
| competent, Relaxed (160) | 0 → 0 | 8/8/8 → 8/8/8 | 58-60 → 64-66 | 0.7-1.0M → 1.2-1.5M | 5.2-5.6M → 5.3-6.4M | 8.3-9.2M → 5.2-5.6M | 61-66M → 31-34M |
| careless, Relaxed (100) | 0 → 0 | 8/0/0 → 8/0/0 | — | — | — | — | — |

Reading it:

- **Careless building fails.** On Standard the careless tower stalls at 640-760 population (charter 3 needs 900) with its
  cash at zero and some red days by day 100; on Tight it goes bankrupt in every seed. Its upper floors churn: tenants
  give notice over hour-long lift waits, each unhappy move-out costs reputation, vacant rooms cost 55% of their rent
  (× height) to keep, and new tenants avoid rooms that would fail their rent level's threshold. The naive tower goes
  bankrupt on Standard and Tight in every seed. Before, both made money while their tenants fumed.
- **Competent play is pressured, not punished.** Charter 2 still lands on day 7-9; charters 3-6 come 6-35 days later
  than before (charter 4 day 84-85, charter 6 day 132-153). The bot never ends a day in the red; its lowest cash is
  $27k-42k between rent days early on (it was $31k-62k before). Mood 74-75.
- **Late cash stays a decision.** Operating profit of a finished tower roughly halves ($4.5-4.9M a week, was $9-10M),
  maintenance makes high floors and luxe rents cost more to run, and the sinks grew (lift upgrades ×1.5, commissions
  ×1.4: about $140M for a full tower). By day 200 the competent bot has bought $33-34M of improvements and has most of
  the list still ahead of it; before, it had bought nearly everything ($91-104M) and was banking $9M+ a week. A tower
  that never spends holds $39-41M on day 200, against $83-93M before.
- **Difficulty spread.** Relaxed (upkeep × 0.75, never bankrupt) stays forgiving: the careless bot still reaches
  Mid-Rise and the competent bot is ~20 days ahead of Standard. Tight is now clearly tighter (before, the competent bot
  finished Tight only ~10 days behind Standard): charter 4 on day 106-113, charter 5 on day 148-151, no red days.
- **Very late game** (competent, seed 1, 280 days): $13.0M cash on day 280 and still buying (was $101M); charter 6 on
  day 153 with a gold Lantern Night (89).
- **Mixed still beats single-room towers** (day 120, seed 3, operating profit a week): mixed $2.96M (charter 5), studio
  offices only $0.88M (charter 4), apartments only $1.79M (charter 3), shops only $0.25M (charter 3).
- **Bad lifts are still recoverable.** The naive bot that gets five more cars and a café on day 28 is back to $778k
  and full occupancy by week 8; left alone it is bankrupt on day 42.
- Assertions on all of this live in `balance matrix (8 seeds per profile)` in `tests/sim/bot/balance.test.ts`.
- Main economy knobs now: `src/sim/constants.ts` (`MAINTENANCE_RATE`, `MAINTENANCE_VACANT_RATE`, `MAINTENANCE_PER_FLOOR`,
  `RENT_THRESHOLD`, `REPUTATION_PER_MOVE_OUT`, `UPKEEP_MULT`), `src/sim/economy.ts` (`maintenanceOf`),
  `src/sim/tenancy.ts` (`satWeights`, `computeParts`, `attractTenants`), `src/sim/rooms.ts` (upkeep, lift upgrade and
  commission prices). `DIAG=1 DAYS=200 npx vitest run tests/sim/bot/diag.test.ts --silent=false` prints the books, the
  satisfaction parts and the improvement backlog of one game (`CARELESS=1` for the careless profile).

### Earlier tuning (before the 2026-11 economy pass; numbers below are from the old economy)

**Competent bot, seeds 1 / 2 / 3, charter days** (now also builds service lifts per 12-floor zone, buys luxe
rent where satisfaction allows, and from charter 3 spends surplus on commissions, lift upgrades and refits):

| | with late-game spending | without it |
|---|---|---|
| Charter 2 | 7.5 / 7.8 / 7.3 | same |
| Charter 3 | 35.3 / 35.3 / 35.5 | same |
| Charter 4 (inspector passes) | 74.3 / 74.3 / 74.3 | 73.4 / 71.3 / 74.3 |
| Charter 5 | 91.3 / 89.8 / 90.8 | 88.8 / 88.8 / 90.8 |
| Charter 6 (Lantern Night, first try) | 117.8 (gold 88 / 86 / 87) | 110.8 / 103.8 / 110.8 (silver 79 / 80 / 79) |

Charters 2 to 5 are unchanged by the spending (it only starts once cash is far above what building needs), so
the early game is not harder. Charter 6 lands up to a week later with spending only because the festival is booked
on whole Saturdays.

- **Late-game cash now has uses.** Day 182 (week 26), mixed tower: **~$11.4M cash** with spending versus **$72-78M**
  without (before this work: ~$48M by week 26 in the old economy). The bot put ~$51-54M into refits, ~$17-18M into
  lift modernisation and $3.1M into commissions, and got a better tower for it: population 8,440-8,630 versus
  7,340-7,570, mood 82-83 versus 73-76, operating profit ~$8.7M/week versus ~$6.4-7.0M. Refits cost a
  multiple of the room's build price, so the bot never runs out of things to buy, but each is optional.
- **Lantern Night is no longer a knife edge.** Scores: well-run towers 79-88 (silver or gold, 9+ points above the
  silver line); tests show a one-car 10-floor tower scoring ~22 (waits component 0) and the same tower with six cars
  ~81; adding cars between two festivals lifts the score by 5+ points. A failed night costs nothing and is
  re-booked with 3 days' notice.
- **Tight** (start $700k, upkeep x1.45, demand x0.9, mood x1.2, incidents x1.5): charter 2 on day 14.2-14.5 for seeds
  1, 2, 3, 5 (Standard 7.3-8.1, Relaxed 1.4-2.3); charter 3 on day 42.5 (Standard 35.3, Relaxed 26.8). The
  competent bot never goes into the red. **The naive bot is still never bankrupt**: stacking offices earns about ten
  times its upkeep, so even with lifts that drive mood to ~20 it only brushes zero (lowest cash $149 to $4k over 60
  days on Tight, -$1.6k on Standard seed 2) and never reaches 7 red days. Real bankruptcy pressure would need a
  global rent/upkeep rebalance that was out of scope.
- **Offices-only no longer out-earns a mixed tower.** Office rent softens with the office market (`rentOf`). Day 120,
  seed 3, operating profit per week (rent + customer income - upkeep - damage): mixed **$5.09M** (60 floors,
  charter 5), offices only $1.91M (32 floors, charter 4), apartments only $3.15M (charter 4), shops only $0.37M (charter 3).
  Day 182 mixed cash exceeds offices-only cash several times over (offices-only at day 120 holds $3.7M only because it
  has stopped building; its profit is under 40% of the mixed tower's).
- **Lift waits** at the full tower stay 2-5 min average; the bot adds cars, then a second local lift, then express lifts.
- **Service lifts** barely move the balance: staff are about 2% of lift riders (0.8 staff riders in a guest car on
  average of 31-35), so zone service lifts shift only a few percent of them. They are tested, not tuned.
- **Bug found and fixed while tuning:** porters were turned away from any café or shop that was full or closed,
  so busy venues were never collected (waste piled 68 days, the inspector failed five times at 38-59). Staff now use
  the service door (no opening hours, no full check). Also: no amenity, waste, parking, clinic or power-cut penalty
  applies before the room that fixes it is unlocked (`tests/sim/unlocks.test.ts`).
- **Money is tight early** (unchanged): the bot spends the starting $800k on day 1 and sits between $35k and $110k
  until the first rent day.
- **Bad lift planning hurts but is recoverable** (naive bot, unchanged): weeks 3-4 waits 30-70 min, mood ~20-30,
  48 of 66 tenants leave at the week-5 review; five more cars and a café on day 28 bring it back.
- Main tuning knobs: `src/sim/constants.ts` (time, movement, mood, economy, `UPKEEP_MULT`, `OFFICE_RENT_FLOOR`,
  `STAFF_PUBLIC_LIFT_PENALTY`), `src/sim/rooms.ts` (room costs, refit / lift-upgrade / commission tables),
  `src/sim/lantern.ts` (weights, thresholds), `src/sim/visitors.ts`.
