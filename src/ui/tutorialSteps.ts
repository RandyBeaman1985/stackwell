// Guided first tower: pure step logic. Progress is stored in sim.state.tutorial flags, so it saves and loads with the tower.
import type { ViewState } from '../app/contract';
import type { BuildableId, Sim } from '../sim';
import { ROOM_DEFS } from '../sim';
import { CHARTER_NAMES } from '../sim/constants';

export interface TutCtx { sim: Sim; view: Readonly<ViewState>; /** the open side sheet (ledger, charter...), if the UI knows it */ sheet?: string | null }

/** A tile rectangle for the renderer to outline (ViewState.guide). */
export type Guide = NonNullable<ViewState['guide']>;

export interface TutorialStep {
  id: string;
  title: string;
  text: string;
  /** build card to point at (falls back to its category tab when the card is hidden) */
  build?: BuildableId[];
  /** extra elements to point at */
  spot?: string[];
  check(c: TutCtx): boolean;
  /** step only completes when the player presses its button */
  manual?: boolean;
  /** where the camera should look when the step begins: a floor to frame (x = middle of the lobby) */
  focusFloor?: number;
  /** tile rectangle to outline on the canvas while the step is current (null = nothing to point at right now) */
  guide?(c: TutCtx): Guide | null;
  /** copy that depends on the game (live requirements); falls back to `text` */
  liveText?(c: TutCtx): string;
  /** an optional chapter after the first tower: skippable on its own */
  chapter?: boolean;
}

export const FLAG_ACTIVE = 'tut.active';
export const FLAG_SKIPPED = 'tut.skipped';
/** the player chose "keep learning" at the end of the first tower: the optional chapters follow */
export const FLAG_MORE = 'tut.more';
export const stepFlag = (id: string): string => `tut.done.${id}`;
/** an optional lesson the player put off because its rooms are still locked: it comes back once they unlock */
export const laterFlag = (id: string): string => `tut.later.${id}`;

/** Width of the lobby the first step outlines. */
export const LOBBY_W = 26;

const count = (sim: Sim, ...kinds: string[]): number => sim.state.rooms.filter((r) => kinds.includes(r.kind)).length;

/** Money the tower has made so far: rent owed by tenants (collected on Monday) plus every sale, night and ticket. */
function earnings(sim: Sim): { owed: number; taken: number } {
  const l = sim.state.ledger.lifetime;
  const taken = l.rent + l.hotel + l.sales + l.gym + l.tickets + l.parking + l.clinic;
  const owed = sim.state.rooms.reduce((a, r) => a + r.accrued, 0);
  return { owed, taken };
}


// ───────────────────────────── where to build: tile rectangles for the on-canvas guide ─────────────────────────────

function lobby(sim: Sim): { x0: number; x1: number } | null {
  const rs = sim.state.rooms.filter((r) => r.kind === 'concourse' && r.floor === 0);
  if (!rs.length) return null;
  return { x0: Math.min(...rs.map((r) => r.x)), x1: Math.max(...rs.map((r) => r.x + r.w)) };
}

/**
 * Leftmost x of `n` side-by-side rooms of `kind` on `floor` that the sim would accept, closest to `nearX`.
 * Uses the sim's own ghost check, so what the guide outlines is always buildable.
 */
export function findSpot(sim: Sim, kind: BuildableId, floor: number, n: number, nearX: number): number | null {
  const w = ROOM_DEFS[kind].w;
  const best: { x: number; d: number }[] = [];
  for (let x = 0; x + w * n <= 120; x++) best.push({ x, d: Math.abs(x + (w * n) / 2 - nearX) });
  best.sort((a, b) => a.d - b.d || a.x - b.x);
  for (const { x } of best) {
    const rs = sim.query.ghost({ kind, floor, xs: Array.from({ length: n }, (_, i) => x + i * w) });
    if (rs.length === n && rs.every((r) => r.ok)) return x;
  }
  return null;
}

const guideFor = (sim: Sim, kind: BuildableId, floor: number, n: number, label: string): Guide | null => {
  const l = lobby(sim);
  const x = findSpot(sim, kind, floor, n, l ? (l.x0 + l.x1) / 2 : 60);
  return x === null ? null : { floor, x, w: ROOM_DEFS[kind].w * n, h: 1, label };
};

/** True for an optional lesson that builds something the charter does not allow yet. */
export function lessonLocked(sim: Sim, s: TutorialStep): boolean {
  return !!s.chapter && !!s.build?.length && s.build.every((id) => ROOM_DEFS[id].charter > sim.state.charter.level);
}

/** Copy for a lesson whose room is still locked: say plainly what unlocks it, and that the lesson will wait. */
function lockedLesson(sim: Sim, kind: BuildableId, text: string): string {
  const def = ROOM_DEFS[kind];
  if (def.charter <= sim.state.charter.level) return text;
  return `${def.name}s unlock with charter ${def.charter}, ${CHARTER_NAMES[def.charter] ?? ''}. The Charter panel (C) shows what is still missing. `
    + 'You can carry on now: "Skip this lesson for now" puts it aside, and it comes back here as soon as they unlock.';
}

/** Lessons put aside until their rooms unlock (and still locked). */
export function waitingLessons(sim: Sim): TutorialStep[] {
  const t = sim.state.tutorial;
  return CHAPTERS.filter((s) => t[laterFlag(s.id)] && !t[stepFlag(s.id)] && lessonLocked(sim, s));
}

/** Where the first lift could go: two tiles near the middle of the lobby, starting on the ground floor. */
function liftGuide(sim: Sim): Guide | null {
  const l = lobby(sim);
  if (!l) return null;
  const w = ROOM_DEFS.lift_local.w;
  const x = Math.round((l.x0 + l.x1) / 2 - w / 2);
  return { floor: 0, x, w, h: 5, label: 'Drag the lift up from here' };
}

/** Where a room goes beside the first lift on `floor`, using the sim's own placement check. */
function besideLift(sim: Sim, kind: BuildableId, floor: number, n: number, label: string): Guide | null {
  const sh = sim.state.shafts[0];
  const near = sh ? sh.x + sh.w / 2 : undefined;
  if (near === undefined) return guideFor(sim, kind, floor, n, label);
  const x = findSpot(sim, kind, floor, n, near);
  return x === null ? null : { floor, x, w: ROOM_DEFS[kind].w * n, h: 1, label };
}

export const STEPS: TutorialStep[] = [
  {
    id: 'lobby', focusFloor: 0, title: 'Lay the lobby',
    text: 'Everyone enters at street level. Concourse is already in your hand: press inside the glowing outline and drag along the ground floor to lay a lobby at least 8 tiles wide (a click lays the whole outline). To look around, scroll with two fingers or right-drag; pinch or the mouse wheel zooms.',
    build: ['concourse'],
    guide: ({ sim }) => {
      const l = lobby(sim);
      const have = l ? l.x1 - l.x0 : 0;
      // 26 tiles: wide enough that the lift in the middle still leaves room for two offices on either side
      return l ? { floor: 0, x: l.x1, w: Math.max(4, LOBBY_W - have), h: 1, label: 'Keep dragging: widen the lobby' } : { floor: 0, x: 60 - LOBBY_W / 2, w: LOBBY_W, h: 1, label: 'Drag a lobby along here (or click it)' };
    },
    check: ({ sim }) => sim.state.rooms.filter((r) => r.kind === 'concourse' && r.floor === 0).reduce((a, r) => a + r.w, 0) >= 8,
  },
  {
    id: 'connect', focusFloor: 2, title: 'Connect the floors',
    text: 'People will climb at most three flights of stairs. A Local lift is in your hand: press on the lobby inside the outline and drag up a few floors (a click builds the outlined height). It carves its own doorway. In this game, the lifts are the game.',
    build: ['lift_local', 'stairs'],
    guide: ({ sim }) => liftGuide(sim),
    check: ({ sim }) => sim.state.shafts.length > 0 || count(sim, 'stairs', 'escalator') > 0,
  },
  {
    id: 'offices', focusFloor: 1.5, title: 'Open for business',
    text: 'Studio offices are in your hand: click twice inside the outline on floor 1, beside your lift, or drag across it. A green ghost means it fits; a red ghost tells you exactly why not. Esc or a right-click puts the tool down.',
    build: ['office_s'],
    guide: ({ sim }) => {
      const have = count(sim, 'office_s', 'office_l');
      // two side by side if they fit, else one at a time (a narrow lobby split by the lift)
      return besideLift(sim, 'office_s', 1, Math.max(1, 2 - have), have ? 'One more office here' : 'Two offices here, beside the lift')
        ?? (have ? null : besideLift(sim, 'office_s', 1, 1, 'An office here, beside the lift'));
    },
    check: ({ sim }) => count(sim, 'office_s', 'office_l') >= 2,
  },
  {
    id: 'cafe', focusFloor: 1, title: 'Feed your workers',
    text: 'Workers want lunch close by. A Café is in your hand: click inside the outline, on the ground floor next to the lobby or near the offices.',
    build: ['cafe'],
    guide: ({ sim }) => guideFor(sim, 'cafe', 0, 1, 'A café here, next to the lobby') ?? guideFor(sim, 'cafe', 1, 1, 'A café here'),
    check: ({ sim }) => count(sim, 'cafe', 'diner') >= 1,
  },
  {
    id: 'rush', focusFloor: 1, title: 'Watch the first rush',
    text: 'Tap Space to run or pause time, and 2 or 3 to speed it up. Tenants move in during the day. Watch the first workers arrive and queue for your lift. Press H (or Home) to fit the whole tower in view.',
    spot: ['[data-tut="speed"]'],
    check: ({ sim }) => sim.state.people.some((p) => p.role === 'worker' && p.loc !== 'offsite'),
  },
  {
    id: 'mood', focusFloor: 1, title: 'Read a mood',
    text: 'Click one of the little people (zoom in with a pinch, the mouse wheel or the + key to make them bigger). The inspector shows how they feel and why. Long waits and crowding sour moods, and sour moods empty rooms.',
    check: ({ view }) => view.selection?.kind === 'person',
  },
  {
    // a new tower starts on Monday just after rent day, so waiting for the first collection would take a game week:
    // the lesson pays off as soon as there is money to look at (rent owed, or the café's first sales) in the Ledger
    id: 'rent', title: 'Your first income',
    text: 'Tenants owe rent from the day they move in, and it is collected every Monday at 06:00. The café earns on every sale. Run time at 4x (key 3) until money comes in, then open the Ledger (F) to see where it comes from.',
    spot: ['[data-tut="speed"]', '[data-tut="ledger"]'],
    liveText: ({ sim }) => {
      const e = earnings(sim);
      if (e.owed + e.taken < 1) return 'Tenants owe rent from the day they move in, and it is collected every Monday at 06:00. The café earns on every sale. Run time at 4x (key 3) until money comes in.';
      return `Money is coming in: ${e.taken >= 1 ? `$${Math.round(e.taken).toLocaleString('en-US')} taken so far` : 'nothing taken yet'}${e.owed >= 1 ? `, and $${Math.round(e.owed).toLocaleString('en-US')} of rent owed, collected on Monday at 06:00` : ''}. Open the Ledger (F) to see where it comes from.`;
    },
    check: ({ sim, sheet }) => sim.state.ledger.lifetime.rent > 0 || (sheet === 'ledger' && (() => { const e = earnings(sim); return e.owed + e.taken >= 1; })()),
  },
  {
    id: 'finish', title: 'You are running a tower',
    text: 'From here: keep lifts quick, watch the Advisor chip for the top problem, press O for overlays, and open the Charter (C) to see what unlocks next. Good luck! Or keep learning: six short optional lessons cover moods, long waits, rent levels, charter 2 and hotels.',
    manual: true,
    check: () => false,
  },
];

const totalCars = (sim: Sim): number => sim.state.shafts.reduce((a, sh) => a + sh.cars.length, 0);

/** Optional lessons after the first tower. They only start when the player asks for them at the finish step. */
export const CHAPTERS: TutorialStep[] = [
  {
    id: 'ch-mood', chapter: true, title: 'Read the mood overlay',
    text: 'Press O to colour the tower by mood: teal is calm, amber uneasy, magenta fuming. Find the angriest floor, then click a person there to learn why.',
    spot: ['[data-tut="overlay"]'],
    check: ({ view }) => view.overlay === 'mood',
  },
  {
    id: 'ch-wait', chapter: true, title: 'Fix a long wait',
    text: 'Press O again for Lift waits: a hot floor means a long queue. Click that lift, then use Add a car in the inspector, or build a second lift beside it. Waits over five minutes sour moods.',
    spot: ['[data-tut="overlay"]'],
    check: ({ sim }) => sim.state.shafts.some((sh) => sh.cars.length >= 2) || sim.state.shafts.length >= 2 || totalCars(sim) >= 2,
  },
  {
    id: 'ch-rent', chapter: true, title: 'Rent levels',
    text: 'Click a room with a tenant and look at its Rent section. Premium earns more but needs a happier tenant; Budget fills faster. Set one room to a level other than Fair, and watch its satisfaction.',
    check: ({ sim }) => sim.state.rooms.some((r) => (ROOM_DEFS[r.kind].rentable || ROOM_DEFS[r.kind].hotel) && r.rent !== 'fair'),
  },
  {
    id: 'ch-charter2', chapter: true, title: 'Earn charter 2',
    text: 'The city grants charter 2, Corner Block, once its requirements are met. Open the Charter panel (C) to see them. It unlocks hotels, boutiques and diners.',
    spot: ['[data-tut="charter"]'],
    liveText: ({ sim }) => {
      const cp = sim.query.charterProgress();
      const left = (cp.next?.requirements ?? []).filter((r) => !r.met);
      return `The city grants charter 2, Corner Block, once its requirements are met. It unlocks hotels, boutiques and diners.${left.length ? ` Still needed: ${left.map((r) => `${r.label} (${Math.round(r.current)}/${r.target})`).join('; ')}.` : ' Everything is met: the city will grant it within the hour.'}`;
    },
    check: ({ sim }) => sim.state.charter.level >= 2,
  },
  {
    id: 'ch-hotel', chapter: true, title: 'Hotel rooms',
    text: 'Guests pay per night and check in from mid-afternoon. Guest rooms are in your hand: build two inside the outline near your lift (they are in the Stay tab too). Remember: guests leave rooms dirty.',
    build: ['hotel_room'], focusFloor: 2,
    liveText: ({ sim }) => lockedLesson(sim, 'hotel_room', 'Guests pay per night and check in from mid-afternoon. Guest rooms are in your hand: build two inside the outline near your lift (they are in the Stay tab too). Remember: guests leave rooms dirty.'),
    guide: ({ sim }) => {
      const n = Math.max(1, 2 - count(sim, 'hotel_room'));
      return besideLift(sim, 'hotel_room', 2, n, 'Guest rooms here') ?? besideLift(sim, 'hotel_room', 1, n, 'Guest rooms here');
    },
    check: ({ sim }) => count(sim, 'hotel_room', 'hotel_suite') >= 2,
  },
  {
    id: 'ch-linen', chapter: true, title: 'Add a linen room',
    text: 'Cleaners need a Linen room within six floors of the guest rooms, or the rooms stay dirty and guests leave unhappy. A Linen room is in your hand: click inside the outline (it is in the Services tab too).',
    build: ['housekeeping'], focusFloor: 2,
    liveText: ({ sim }) => lockedLesson(sim, 'housekeeping', 'Cleaners need a Linen room within six floors of the guest rooms, or the rooms stay dirty and guests leave unhappy. A Linen room is in your hand: click inside the outline (it is in the Services tab too).'),
    guide: ({ sim }) => besideLift(sim, 'housekeeping', 1, 1, 'A linen room here') ?? besideLift(sim, 'housekeeping', 2, 1, 'A linen room here'),
    check: ({ sim }) => count(sim, 'housekeeping') >= 1,
  },
  {
    id: 'chdone', chapter: true, title: 'That is the whole course',
    text: 'You know the loop: build, watch the queues, read the moods, adjust rents, grow. The Charter panel (C) always shows the next goal. Good luck!',
    liveText: ({ sim }) => {
      const wait = waitingLessons(sim);
      const base = 'You know the loop: build, watch the queues, read the moods, adjust rents, grow. The Charter panel (C) always shows the next goal.';
      if (!wait.length) return `${base} Good luck!`;
      const lv = Math.min(...wait.flatMap((s) => (s.build ?? []).map((id) => ROOM_DEFS[id].charter)));
      return `${base} ${wait.length === 1 ? 'One lesson is' : `${wait.length} lessons are`} waiting for charter ${lv} (${wait.map((s) => s.title).join(', ')}): ${wait.length === 1 ? 'it comes' : 'they come'} back here once it is earned. Press Done to end the course now instead.`;
    },
    manual: true,
    check: () => false,
  },
];

export type TutorialStatus = 'off' | 'active' | 'done';

export function tutorialStatus(sim: Sim): TutorialStatus {
  const t = sim.state.tutorial;
  if (!t[FLAG_ACTIVE]) return 'off';
  if (t[FLAG_SKIPPED] || t[stepFlag('chdone')]) return 'done';
  if (t[stepFlag('finish')] && !t[FLAG_MORE]) return 'done';
  return 'active';
}

/** "Keep learning" at the finish step: start the optional chapters (the finish step is done either way). */
export function startChapters(sim: Sim): void {
  sim.apply({ type: 'tutorialFlag', flag: FLAG_MORE, value: true });
  completeStep(sim, 'finish');
}

export function startTutorial(sim: Sim): void {
  sim.apply({ type: 'tutorialFlag', flag: FLAG_ACTIVE, value: true });
}
export function skipTutorial(sim: Sim): void {
  sim.apply({ type: 'tutorialFlag', flag: FLAG_ACTIVE, value: true });
  sim.apply({ type: 'tutorialFlag', flag: FLAG_SKIPPED, value: true });
}
export function completeStep(sim: Sim, id: string): void {
  sim.apply({ type: 'tutorialFlag', flag: stepFlag(id), value: true });
}

/**
 * Walk the steps in order, marking each finished step whose condition holds, and return the current one.
 * Steps stay finished even if the player later tears the building down.
 */
export function advance(c: TutCtx): { index: number; step: TutorialStep | null; justCompleted: string[] } {
  const done: string[] = [];
  if (tutorialStatus(c.sim) !== 'active') return { index: -1, step: null, justCompleted: done };
  const flags = c.sim.state.tutorial;
  const all = flags[FLAG_MORE] ? [...STEPS, ...CHAPTERS] : STEPS;
  for (let i = 0; i < all.length; i++) {
    const s = all[i]!;
    if (flags[stepFlag(s.id)]) continue;
    // put aside until its rooms unlock: skip it for now, it is picked up again once they do
    if (flags[laterFlag(s.id)] && lessonLocked(c.sim, s)) continue;
    if (!s.manual && s.check(c)) { completeStep(c.sim, s.id); done.push(s.id); continue; }
    return { index: i, step: s, justCompleted: done };
  }
  return { index: all.length, step: null, justCompleted: done };
}
