// City charters: requirements, progress, unlocks and the ceremony.
import { CHARTER_NAMES, CONCOURSE_FLOORS, fi } from './constants';
import { kindIndex } from './index-cache';
import { builtFloors, plantCoverage } from './incidents';
import { notify } from './notify';
import { BUILDABLE_IDS, ROOM_DEFS } from './rooms';
import { wasteCapacity } from './tenancy';
import { roomReachable } from './topology';
import type { BuildableId, CharterProgress, CharterRequirement } from './types';
import type { Ctx } from './world';

export const CHARTER_POP = [0, 0, 250, 900, 2500, 5000, 6500];

export function requirements(ctx: Ctx, level: number): CharterRequirement[] {
  const s = ctx.s;
  const pop = s.stats.population;
  const req: CharterRequirement[] = [];
  const has = (k: Parameters<typeof kindIndex>[1]): number => kindIndex(ctx, k).filter((r) => roomReachable(ctx, r, true)).length;
  if (level >= 2) req.push({ key: 'population', label: 'Population', current: pop, target: CHARTER_POP[level]!, met: pop >= CHARTER_POP[level]! });
  switch (level) {
    case 3: {
      req.push({ key: 'security', label: 'Security desk', current: has('security'), target: 1, met: has('security') >= 1 });
      const cov = plantCoverage(ctx);
      const floors = builtFloors(ctx).filter((f) => f < -1 || f > 2);
      const covered = floors.filter((f) => cov[fi(f)]).length;
      req.push({ key: 'power', label: 'Plant coverage for every built floor', current: covered, target: floors.length, met: covered >= floors.length });
      break;
    }
    case 4: {
      req.push({ key: 'clinic', label: 'Clinic', current: has('clinic'), target: 1, met: has('clinic') >= 1 });
      const sky = kindIndex(ctx, 'concourse').filter((r) => r.floor > 0 && CONCOURSE_FLOORS.includes(r.floor)).length;
      req.push({ key: 'skyConcourse', label: 'A sky concourse', current: Math.min(1, sky), target: 1, met: sky >= 1 });
      const mood = Math.round(s.stats.avgMood);
      req.push({ key: 'mood', label: 'Average mood', current: mood, target: 60, met: mood >= 60 });
      req.push({ key: 'inspection', label: "Pass the city inspector's visit", current: s.charter.inspectionPassed ? 1 : 0, target: 1, met: s.charter.inspectionPassed });
      break;
    }
    case 5: {
      req.push({ key: 'tram', label: 'Tram stop', current: has('tram'), target: 1, met: has('tram') >= 1 });
      req.push({ key: 'hall', label: 'Concert hall', current: has('hall'), target: 1, met: has('hall') >= 1 });
      const cap = wasteCapacity(ctx);
      req.push({ key: 'recycling', label: 'Recycling capacity', current: cap, target: pop, met: cap >= pop });
      break;
    }
    case 6: {
      req.push({ key: 'beacon', label: 'The Beacon built', current: has('beacon'), target: 1, met: has('beacon') >= 1 });
      // rank 0 none, 1 bronze, 2 silver, 3 gold: silver or gold earns the charter
      const rank = ['none', 'bronze', 'silver', 'gold'].indexOf(s.charter.festivalGrade);
      req.push({ key: 'festival', label: 'Host Lantern Night and earn silver or gold', current: rank, target: 2, met: s.charter.festivalPassed });
      break;
    }
    default:
  }
  return req;
}

export function requirementsMetExcept(ctx: Ctx, level: number, except: string): boolean {
  return requirements(ctx, level).every((r) => r.met || r.key === except);
}

export function unlocksAt(level: number): BuildableId[] {
  return BUILDABLE_IDS.filter((id) => ROOM_DEFS[id].charter === level);
}

/** Hourly: award the next charter when every requirement is met. */
export function checkCharters(ctx: Ctx): void {
  const s = ctx.s;
  const next = s.charter.level + 1;
  if (next > 6) return;
  const req = requirements(ctx, next);
  if (!req.every((r) => r.met)) return;
  s.charter.level = next;
  s.charter.earned.push({ level: next, tick: s.tick });
  const name = CHARTER_NAMES[next]!;
  ctx.ev.push({ type: 'charter', level: next, name });
  const unlocks = unlocksAt(next).map((id) => ROOM_DEFS[id].name);
  notify(ctx, 'good', `Charter ${next}: ${name}! ${unlocks.length ? `Unlocked: ${unlocks.join(', ')}.` : 'The city salutes your tower.'}`);
  s.stats.reputation = Math.min(100, s.stats.reputation + 5);
}

export function charterProgress(ctx: Ctx): CharterProgress {
  const s = ctx.s;
  const level = s.charter.level;
  const all = CHARTER_NAMES.slice(1).map((name, i) => ({
    level: i + 1, name, earnedTick: s.charter.earned.find((e) => e.level === i + 1)?.tick ?? null,
  }));
  const next = level < 6 ? { level: level + 1, name: CHARTER_NAMES[level + 1]!, requirements: requirements(ctx, level + 1), unlocks: unlocksAt(level + 1) } : null;
  return { level, name: CHARTER_NAMES[level]!, next, all };
}
