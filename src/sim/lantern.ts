// Lantern Night: the final charter's festival, scored as a graded, legible challenge.
//
// The score (0..100) is a weighted sum of four visible components, computed the same way before and
// during the festival, so the player can watch it while preparing:
//   mood 50%    mean mood of everyone in the tower            30 -> 0 ... 80 -> 100
//   waits 30%   average lift wait (during the festival: its own window)   1.5 min -> 100, -14 per extra minute
//   upkeep 10%  dirty guest rooms, closed rooms, uncollected waste, unpowered floors
//   calm 10%    no live fire, power cut, stuck lift or burst pipe
// During the festival the score is sampled every hour and the final score is the mean of the samples.
// Bronze 55, silver 70, gold 85. Silver or gold earns the charter; a lesser night is simply tried
// again on a Saturday at least three days later, and nothing is lost.
import { TICKS_PER_DAY, TICKS_PER_MINUTE } from './constants';
import { atHour, weekdayIndex } from './clock';
import { adviceList } from './advice';
import { requirementsMetExcept } from './charters';
import { towerMood, uncoveredFloors } from './incidents';
import { kindIndex } from './index-cache';
import type { Incident, LanternComponent, LanternGrade, LanternReport } from './types';
import type { Ctx } from './world';

export const LANTERN_THRESHOLDS = { bronze: 55, silver: 70, gold: 85 } as const;
export const LANTERN_WEIGHTS = { mood: 0.5, waits: 0.3, upkeep: 0.1, calm: 0.1 } as const;
/** The festival is announced at least this long before it starts. */
export const LANTERN_PREP_TICKS = 3 * TICKS_PER_DAY;

/** The first Saturday 18:00 that leaves at least LANTERN_PREP_TICKS to prepare. */
export function nextLanternStart(now: number): number {
  let t = atHour(now, 18);
  if (t <= now) t += TICKS_PER_DAY;
  while (weekdayIndex(t) !== 5 || t - now < LANTERN_PREP_TICKS) t += TICKS_PER_DAY;
  return t;
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 100 ? 100 : v);
const r1 = (v: number): number => Math.round(v * 10) / 10;

export const GRADE_RANK: Record<LanternGrade, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };

/** Grades the score as shown to the player (rounded), so "You scored 85. Gold needs 85." is always gold. */
export function gradeOf(raw: number): LanternGrade {
  const score = Math.round(raw);
  return score >= LANTERN_THRESHOLDS.gold ? 'gold' : score >= LANTERN_THRESHOLDS.silver ? 'silver' : score >= LANTERN_THRESHOLDS.bronze ? 'bronze' : 'none';
}

export const liveFestival = (ctx: Ctx): Incident | undefined => ctx.s.incidents.find((i) => i.kind === 'lantern');

/** Average lift wait in minutes: the festival's own window while it runs, else today's tower average. */
function waitMinutes(ctx: Ctx): number {
  const st = ctx.s.stats;
  const inc = liveFestival(ctx);
  let sum = st.waitSum, n = st.waitCount;
  if (inc && inc.waitSum0 !== undefined && inc.waitCount0 !== undefined) { sum -= inc.waitSum0; n -= inc.waitCount0; }
  if (n >= 20) return sum / n / TICKS_PER_MINUTE;
  return st.waitEma / TICKS_PER_MINUTE;
}

export function lanternComponents(ctx: Ctx): LanternComponent[] {
  const s = ctx.s;
  const mood = towerMood(ctx);
  const wait = waitMinutes(ctx);
  // upkeep: dirt, closures, waste, power
  const hotels = [...kindIndex(ctx, 'hotel_room'), ...kindIndex(ctx, 'hotel_suite')];
  const dirty = hotels.length ? hotels.filter((r) => r.dirty).length / hotels.length : 0;
  const closed = s.rooms.length ? s.rooms.filter((r) => r.closedUntil > s.tick).length / s.rooms.length : 0;
  const piled = s.rooms.filter((r) => r.wasteDays >= 2).length;
  const dark = uncoveredFloors(ctx).length;
  const upkeep = clamp(100 - dirty * 80 - closed * 120 - piled * 5 - Math.min(40, dark * 8));
  // calm: live incidents
  let calm = 100;
  for (const i of s.incidents) {
    if (i.kind === 'fire') calm -= 30;
    else if (i.kind === 'outage') calm -= 20;
    else if (i.kind === 'breakdown') calm -= 12;
    else if (i.kind === 'pipe') calm -= 6;
  }
  calm = clamp(calm);
  return [
    { key: 'mood', label: 'Tower mood', value: Math.round(clamp((mood - 30) * 2)), weight: LANTERN_WEIGHTS.mood, detail: `Mood ${Math.round(mood)} (80 or more is full marks)` },
    { key: 'waits', label: 'Lift waits', value: Math.round(clamp(100 - Math.max(0, wait - 1.5) * 14)), weight: LANTERN_WEIGHTS.waits, detail: `Average wait ${r1(wait)} min (1.5 min or less is full marks)` },
    { key: 'upkeep', label: 'Cleanliness and upkeep', value: Math.round(upkeep), weight: LANTERN_WEIGHTS.upkeep,
      detail: `${Math.round(dirty * 100)}% of guest rooms dirty, ${Math.round(closed * 100)}% of rooms closed${dark ? `, ${dark} unpowered floors` : ''}` },
    { key: 'calm', label: 'No trouble', value: Math.round(calm), weight: LANTERN_WEIGHTS.calm, detail: calm >= 100 ? 'Nothing is on fire' : 'Incidents are under way' },
  ];
}

export const lanternScore = (components: readonly LanternComponent[]): number =>
  Math.round(components.reduce((n, c) => n + c.value * c.weight, 0) * 10) / 10;

/** The composite score right now (what one hourly sample records). */
export const lanternNow = (ctx: Ctx): number => lanternScore(lanternComponents(ctx));

/** Final score of a festival: the mean of its hourly samples. */
export const festivalFinal = (samples: readonly number[]): number =>
  samples.length ? Math.round((samples.reduce((a, b) => a + b, 0) / samples.length) * 10) / 10 : 0;

export function lanternReport(ctx: Ctx): LanternReport {
  const s = ctx.s;
  const ch = s.charter;
  const inc = liveFestival(ctx);
  const comps = lanternComponents(ctx);
  const now = lanternScore(comps);
  const samples = inc ? inc.samples.slice() : [];
  // what the festival would score if it ended now: the samples so far plus this moment
  const score = inc ? festivalFinal([...samples, now]) : now;
  let phase: LanternReport['phase'];
  if (inc) phase = 'live';
  else if (ch.festivalAt >= 0 && ch.festivalAt > s.tick) phase = 'preparing';
  else if (ch.festivalPassed || ch.level >= 6) phase = 'done';
  else if (ch.level >= 5 && ch.festivalAt === -1 && lanternReady(ctx)) phase = 'ready';
  else phase = 'locked';
  const startsAt = inc ? inc.start : ch.festivalAt >= 0 ? ch.festivalAt : null;
  const tips = lanternTips(ctx, comps);
  return {
    phase, startsAt, endsAt: inc ? inc.end : startsAt !== null ? startsAt + 5 * 240 : null,
    startsIn: startsAt !== null && !inc ? Math.max(0, startsAt - s.tick) : 0,
    score, grade: gradeOf(score), thresholds: { ...LANTERN_THRESHOLDS }, components: comps, samples,
    bestGrade: ch.festivalGrade, lastGrade: ch.festivalScore === null ? 'none' : gradeOf(ch.festivalScore), lastScore: ch.festivalScore,
    tries: ch.festivalTries, passed: ch.festivalPassed, tips,
  };
}

export const lanternReady = (ctx: Ctx): boolean => requirementsMetExcept(ctx, 6, 'festival');

function lanternTips(ctx: Ctx, comps: readonly LanternComponent[]): LanternReport['tips'] {
  const tips: LanternReport['tips'] = [];
  const loss = (k: LanternComponent['key']): number => { const c = comps.find((x) => x.key === k)!; return (100 - c.value) * c.weight; };
  const order = (['mood', 'waits', 'upkeep', 'calm'] as const).slice().sort((a, b) => loss(b) - loss(a));
  const advice = adviceList(ctx, 12);
  for (const k of order) {
    if (loss(k) < 1.5) continue;
    if (k === 'waits') {
      const a = advice.find((x) => x.code === 'longWaits' || x.code === 'brokenLift');
      tips.push({ text: a ? a.text : 'Lift waits are costing points: add cars or another shaft.', floor: a?.target.floor ?? null, shaftId: a?.target.shaftId ?? -1, roomId: -1 });
    } else if (k === 'upkeep') {
      const a = advice.find((x) => x.code === 'dirtyNoLinen' || x.code === 'dirtyRooms' || x.code === 'unpowered' || x.code === 'wasteOverflow' || x.code === 'closedRooms');
      tips.push({ text: a ? a.text : 'Dirt, closed rooms or unpowered floors are costing points.', floor: a?.target.floor ?? null, shaftId: -1, roomId: a?.target.roomId ?? -1 });
    } else if (k === 'calm') {
      tips.push({ text: 'An incident is under way: fires, power cuts and stuck lifts cost points until they are over.', floor: null, shaftId: -1, roomId: -1 });
    } else {
      const a = advice.find((x) => x.code === 'noticeGiven' || x.code === 'unreachable' || x.code === 'tenantAtRisk');
      tips.push({ text: a ? `Tower mood is dragging the score. ${a.text}` : 'Tower mood is dragging the score: check the mood overlay for the unhappiest floors.', floor: a?.target.floor ?? null, shaftId: -1, roomId: a?.target.roomId ?? -1 });
    }
  }
  return tips;
}

