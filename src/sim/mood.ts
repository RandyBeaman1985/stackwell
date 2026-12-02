// Mood: 0..100 per person, with a short log of recent causes ("why they feel this way").
import {
  LONG_WALK_TILES, MOOD_BASELINE, MOOD_LOG_LIMIT, MOOD_SENSITIVITY, PATIENCE, TICKS_PER_MINUTE,
  WAIT_PENALTY_CAP, WAIT_PENALTY_SCALE,
} from './constants';
import type { MoodCause, Person } from './types';
import type { Ctx } from './world';

export function moodBand(m: number): 'calm' | 'uneasy' | 'fuming' {
  return m >= 55 ? 'calm' : m >= 30 ? 'uneasy' : 'fuming';
}

/**
 * Where a mood sits on the overlay heat ramp (0 = good .. 1 = bad). Anchored on the bands, so a "Calm" room is drawn
 * from the ramp's calm (teal) end, an "Uneasy" one from its middle and a "Fuming" one from its bad end: the same places
 * the overlay legend puts those words.
 */
export function moodHeat(m: number): number {
  const v = Math.max(0, Math.min(100, m));
  if (v >= 55) return (0.12 * (100 - v)) / 45;
  if (v >= 30) return 0.4 + (0.2 * (55 - v)) / 25;
  return 0.82 + (0.18 * (30 - v)) / 30;
}

/** Change mood and log the cause when it matters. Negative deltas scale with difficulty. */
export function bump(ctx: Ctx, p: Person, delta: number, cause: MoodCause, text: string): void {
  let d = delta;
  if (d < 0) d *= MOOD_SENSITIVITY[ctx.s.difficulty];
  const before = p.mood;
  p.mood = Math.max(0, Math.min(100, p.mood + d));
  const applied = p.mood - before;
  if (Math.abs(applied) >= 1) {
    const last = p.moods[p.moods.length - 1];
    if (last && last.cause === cause && last.text === text && ctx.s.tick - last.tick < 240) {
      last.delta = Math.round((last.delta + applied) * 10) / 10;
      last.tick = ctx.s.tick;
    } else {
      p.moods.push({ tick: ctx.s.tick, delta: Math.round(applied * 10) / 10, cause, text });
      if (p.moods.length > MOOD_LOG_LIMIT) p.moods.shift();
    }
  }
}

export const patienceOf = (p: Person): number => PATIENCE[p.role] ?? 16;

/** Mood change for a lift wait of `wait` ticks: free under patience, non-linear above it. */
export function waitPenalty(p: Person, wait: number): number {
  const pat = patienceOf(p);
  if (wait <= pat) return wait <= pat * 0.4 ? 0.5 : 0;
  const over = (wait - pat) / pat;
  return -Math.min(WAIT_PENALTY_CAP, WAIT_PENALTY_SCALE * Math.pow(over, 1.3) + 1);
}

export function applyWait(ctx: Ctx, p: Person, wait: number, lobbyMusic: boolean): void {
  let d = waitPenalty(p, wait);
  if (d < 0 && lobbyMusic) d *= 0.85;
  if (d <= -1) bump(ctx, p, d, 'wait', `Waited ${Math.round(wait / TICKS_PER_MINUTE)} min for a lift`);
  else if (d > 0) p.mood = Math.min(100, p.mood + d);
}

/** End-of-trip effects: long walks, stair climbs, quick trips. */
export function applyTripEnd(ctx: Ctx, p: Person, stairs: number): void {
  if (p.walked > LONG_WALK_TILES) bump(ctx, p, -Math.min(6, (p.walked - LONG_WALK_TILES) / 20 + 1), 'walk', `Long walk (${Math.round(p.walked)} tiles)`);
  if (stairs > 1) bump(ctx, p, -(stairs - 1) * 1.2, 'stairs', `Climbed ${stairs} flights of stairs`);
  const dur = ctx.s.tick - p.tripStart;
  if (dur > 0 && dur < 30 && p.tripWait <= 4) bump(ctx, p, 1.5, 'trip', 'Quick, easy trip');
}

/** Hourly drift toward a baseline, plus ambient effects applied by the caller. */
export function drift(p: Person, target = MOOD_BASELINE): void {
  p.mood += (target - p.mood) * 0.04;
}
