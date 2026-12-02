// Firing-rate audit: how often each sound cue is asked for, and actually played, in a busy tower.
// Run: AUDIT=1 npx vitest run tests/audio/firing-audit.test.ts --silent=false
// Skipped in the default run because it drives the real sim and app glue (owned by other modules) for a few seconds.
import { describe, expect, it } from 'vitest';
import { createAudio, type SceneInfo, type SoundCue } from '../../src/audio';
import { cuesForEvents } from '../../src/app/audioGlue';
import type { SimEvent, SimWithEvents } from '../../src/sim';
import { must, newSim } from '../sim/helpers';
import { fillFloor } from '../sim/towers';
import { fakeFactory } from './fakeContext';

const enabled = !!process.env['AUDIT'];
const SHAFT_X = [8, 28, 48, 68, 88, 108];
const TICK_RATE = 30; // src/app/loop.ts
const FPS = 60;

/** Six local lift shafts, twelve floors of offices and flats, filled with tenants. */
function busyTower(): SimWithEvents {
  const sim = newSim(11);
  for (let i = 0; i < 3; i++) sim.apply({ type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: 50_000_000 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 120 });
  for (const x of SHAFT_X) must(sim, { type: 'placeShaft', kind: 'lift_local', x, bottom: 0, top: 12, cars: 3 });
  for (let f = 1; f <= 12; f++) fillFloor(sim, f, f % 3 === 0 ? ['apartment', 'office_s'] : ['office_s', 'office_s', 'apartment']);
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  return sim;
}

interface Audit {
  seconds: number; population: number; rawLift: number;
  requested: Map<string, number[]>; played: Map<string, number[]>;
}

/** Drive the sim frame by frame at `speed`, route events through the real glue and a fake-clock engine. */
async function audit(speed: 1 | 2 | 4, seconds: number, zoom: number, view: { x0: number; x1: number } = { x0: 0, x1: 120 }): Promise<Audit> {
  const sim = busyTower();
  // warm up to Tuesday 07:30 so the morning rush is under way
  while (sim.state.tick < 24 * 240 + 7.5 * 240) sim.step();
  const f = fakeFactory();
  const audio = createAudio(undefined, { contextFactory: f.make, autoUnlock: false, tracks: false, seed: 1 });
  const vp = { ...view, floor0: -1, floor1: 13, zoom };
  const scene = (): SceneInfo => ({
    period: 'morning', hour: 8, paused: false, speed, population: sim.state.stats.population, visiblePeople: 200,
    visibleBusyFood: 0, visibleFloorMid: 6, zoom, incidentActive: false, screen: 'game',
  });
  audio.setScene(scene());
  await audio.unlock();
  const ctx = f.ctx();
  const t0 = ctx.currentTime;
  const requested = new Map<string, number[]>();
  const played = new Map<string, number[]>();
  const log = (m: Map<string, number[]>, k: string, t: number): void => { const a = m.get(k) ?? []; a.push(t); m.set(k, a); };
  let rawLift = 0;
  const ticksPerFrame = (TICK_RATE * speed) / FPS;
  let acc = 0;
  for (let frame = 0; frame < seconds * FPS; frame++) {
    ctx.currentTime += 1 / FPS;
    const t = ctx.currentTime - t0;
    acc += ticksPerFrame;
    const events: SimEvent[] = [];
    while (acc >= 1) { acc -= 1; events.push(...sim.step()); }
    rawLift += events.filter((e) => e.type === 'liftArrived').length;
    for (const c of cuesForEvents(events, sim, vp)) {
      log(requested, c.cue, t);
      const before = audio.debug.played[c.cue] ?? 0;
      audio.play(c.cue, c.opts);
      if ((audio.debug.played[c.cue] ?? 0) > before) log(played, c.cue, t);
    }
    if (frame % 15 === 0) audio.setScene(scene());
  }
  if (process.env['AUDIT_WHY']) console.log(label(speed, zoom), JSON.stringify(audio.debug.dropReasons), JSON.stringify([...played.entries()].map(([k, v]) => [k, v.map((x) => x.toFixed(1))])));
  audio.dispose();
  return { seconds, population: sim.state.stats.population, requested, played, rawLift };
}

const label = (speed: number, zoom: number): string => `${speed}x z${zoom}`;

function peak10(times: readonly number[] = []): number {
  let best = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while ((times[i] ?? 0) - (times[j] ?? 0) >= 10) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}

function table(a: Audit, label: string): string {
  const cues = [...new Set([...a.requested.keys(), ...a.played.keys()])].sort();
  const avg = (t: number[] | undefined): string => (((t?.length ?? 0) * 10) / a.seconds).toFixed(1).padStart(6);
  const pk = (t: number[] | undefined): string => String(peak10(t)).padStart(4);
  const rows = cues.map((c) => `  ${c.padEnd(18)} requested/10s avg ${avg(a.requested.get(c))} peak ${pk(a.requested.get(c))}   played/10s avg ${avg(a.played.get(c))} peak ${pk(a.played.get(c))}`);
  const all = [...a.played.values()].flat().sort((x, y) => x - y);
  return `${label}: population ${a.population}, ${a.seconds}s real, raw liftArrived/10s ${((a.rawLift * 10) / a.seconds).toFixed(1)}\n${rows.join('\n')}\n  ALL played/10s avg ${((all.length * 10) / a.seconds).toFixed(1)} peak ${peak10(all)}`;
}

describe.skipIf(!enabled)('firing audit (busy tower, 6 shafts)', () => {
  it('reports per-cue rates at 1x and 4x', async () => {
    const r1 = await audit(1, 60, 0.5);
    const r1near = await audit(1, 60, 0.8, { x0: 35, x1: 65 });
    const r4 = await audit(4, 60, 0.5);
    const r1far = await audit(1, 60, 0.15);
    for (const [r, l] of [[r1, '1x zoom 0.5 (whole lot)'], [r1near, '1x zoom 0.8 (close on 2 shafts)'], [r4, '4x zoom 0.5'], [r1far, '1x zoom 0.15']] as const) console.log(table(r, l));
    expect(r1.population).toBeGreaterThan(300);
    const played = (a: Audit, cues: SoundCue[]): number[] => cues.flatMap((c) => a.played.get(c) ?? []).sort((x, y) => x - y);
    const lift: SoundCue[] = ['lift.ding', 'lift.doorsOpen', 'lift.doorsClose'];
    // sim-driven lift sounds: at most a couple in any 10 s
    expect(peak10(played(r1, lift))).toBeLessThanOrEqual(2);
    expect(peak10(played(r1near, lift))).toBeLessThanOrEqual(2);
    expect(played(r4, lift)).toHaveLength(0);
    expect(played(r1far, lift)).toHaveLength(0);
  });
});
