// Numerical checks of how the cues sound: relative levels, attacks, band-limiting, pitch variation, master chain.
// Rendered with tests/audio/specRender.ts (Node has no OfflineAudioContext).
import { describe, expect, it } from 'vitest';
import { ALL_CUES, type SoundCue } from '../../src/audio';
import { clinkRate, CLINK_MIN_GAP } from '../../src/audio/ambience';
import { POLICY, type CueClass } from '../../src/audio/governor';
import { buildGraph, softClipCurve } from '../../src/audio/graph';
import { createRng } from '../../src/audio/rng';
import { CUES, recordCue } from '../../src/audio/sfx';
import { FakeContext, type FakeNode, type FakeParam } from './fakeContext';
import { db, metrics, renderCue, type Metrics } from './specRender';

const M = new Map<SoundCue, Metrics>(ALL_CUES.map((c) => [c, metrics(renderCue(c))]));
const m = (c: SoundCue): Metrics => M.get(c) as Metrics;
const ofClass = (cls: CueClass): SoundCue[] => ALL_CUES.filter((c) => POLICY[c].cls === cls);
const loud = (c: SoundCue): number => db(m(c).loud);

describe('levels', () => {
  it('nothing comes close to clipping on its own', () => {
    for (const c of ALL_CUES) expect(db(m(c).peak), c).toBeLessThanOrEqual(-6);
  });

  it('the lift chime is soft: well below every alert and event, near the UI clicks', () => {
    expect(loud('lift.ding')).toBeLessThanOrEqual(-32);
    for (const c of [...ofClass('alert'), ...ofClass('event')]) expect(loud('lift.ding'), c).toBeLessThan(loud(c) - 2);
    expect(loud('lift.doorsOpen')).toBeLessThanOrEqual(-36);
    expect(loud('lift.doorsClose')).toBeLessThanOrEqual(-36);
  });

  it('UI is the quietest layer and alerts the clearest', () => {
    const ui = ofClass('ui').map(loud);
    const alerts = ofClass('alert').map(loud);
    const builds = ofClass('build').map(loud);
    expect(Math.max(...ui)).toBeLessThan(Math.min(...alerts));
    expect(Math.max(...ui)).toBeLessThanOrEqual(-29);
    expect(Math.max(...builds)).toBeLessThan(Math.max(...alerts));
    expect(loud('build.place')).toBeLessThan(loud('alert.info'));
    // the danger alert is the clearest alert
    for (const c of ['alert.info', 'alert.warning'] as SoundCue[]) expect(loud('alert.danger')).toBeGreaterThan(loud(c));
  });
});

describe('timbre', () => {
  it('the lift chime is a short, rounded, low-passed tone with a soft onset', () => {
    const specs = recordCue('lift.ding');
    for (const s of specs) {
      expect(s.kind).toBe('tone');
      if (s.kind === 'tone') {
        expect(s.a ?? 0.004, 'attack').toBeGreaterThanOrEqual(0.01);
        expect(s.type ?? 'sine').toBe('sine');
        if (s.f > 2000) expect(s.g, `partial ${s.f.toFixed(0)} Hz`).toBeLessThanOrEqual(0.07);
        expect(s.f).toBeLessThan(2500);
      }
    }
    expect(m('lift.ding').centroid).toBeLessThan(1000);
    expect(m('lift.ding').length).toBeLessThan(0.8);
  });

  it('no harsh raw waveforms: square/saw only behind a low-pass at 1.5 kHz or lower', () => {
    for (const c of ALL_CUES) {
      for (const s of recordCue(c)) {
        if (s.kind === 'tone' && (s.type === 'square' || s.type === 'sawtooth')) expect(s.lp ?? Infinity, c).toBeLessThanOrEqual(1500);
      }
    }
  });

  it('tonal voices above 300 Hz open over at least 3 ms (no clicky strikes)', () => {
    for (const c of ALL_CUES) {
      for (const s of recordCue(c)) {
        if (s.kind !== 'tone' || s.f <= 300 || s.g < 0.02) continue;
        expect(s.a ?? 0.004, `${c} ${s.f.toFixed(0)} Hz`).toBeGreaterThanOrEqual(0.003);
      }
    }
  });

  it('band-limited: under 2% of any cue’s energy sits above 4 kHz', () => {
    for (const c of ALL_CUES) expect(m(c).hf, c).toBeLessThan(0.02);
  });

  it('repeats never sound identical: pitch drift on every repeatable cue, the chime picks among notes', () => {
    for (const c of ALL_CUES) {
      if (POLICY[c].cls === 'fanfare') continue;
      expect(CUES[c].drift, c).toBeGreaterThan(0);
    }
    const notes = new Set<number>();
    for (let seed = 1; seed < 30; seed++) {
      const first = recordCue('lift.ding', 1, createRng(seed))[0];
      if (first && first.kind === 'tone') notes.add(Math.round(first.f));
    }
    expect(notes.size).toBeGreaterThanOrEqual(3);
  });
});

describe('master chain', () => {
  const ctx = new FakeContext();
  const g = buildGraph(ctx as unknown as AudioContext, createRng(1));
  const p = (n: unknown, k: string): number => ((n as FakeNode)[k] as FakeParam).value;

  it('has a glue compressor, a fast limiter and a soft clip before the output', () => {
    expect(p(g.glue, 'ratio')).toBeGreaterThanOrEqual(2);
    expect(p(g.limiter, 'ratio')).toBeGreaterThanOrEqual(12);
    expect(p(g.limiter, 'threshold')).toBeLessThanOrEqual(-3);
    expect(p(g.limiter, 'attack')).toBeLessThanOrEqual(0.005);
    expect(g.clip).not.toBeNull();
    expect((g.limiter as unknown as FakeNode).outputs).toContain(g.clip);
    expect((g.clip as unknown as FakeNode).outputs).toContain(ctx.destination);
  });

  it('the soft clip is transparent for normal levels and never exceeds full scale', () => {
    const curve = softClipCurve(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      const y = curve[i] ?? 0;
      expect(Math.abs(y)).toBeLessThanOrEqual(1);
      if (Math.abs(x) <= 0.8) expect(y).toBeCloseTo(x, 2);
    }
  });

  it('band-limits the sfx bus', () => {
    const chain: FakeNode[] = [];
    let n = g.sfx as unknown as FakeNode;
    while (n.outputs[0] && n.outputs[0] !== (g.master as unknown as FakeNode)) { n = n.outputs[0]; chain.push(n); }
    const lp = chain.find((x) => x.type === 'lowpass');
    const hp = chain.find((x) => x.type === 'highpass');
    expect(lp && p(lp, 'frequency')).toBeLessThanOrEqual(10000);
    expect(hp && p(hp, 'frequency')).toBeGreaterThanOrEqual(30);
  });
});

describe('ambience', () => {
  it('café clinks are occasional: at most about two in 10 s even when busy', () => {
    const meanGap = 0.8 / clinkRate(10) + CLINK_MIN_GAP;
    expect(meanGap).toBeGreaterThanOrEqual(5);
    expect(CLINK_MIN_GAP).toBeGreaterThanOrEqual(2);
    expect(clinkRate(1)).toBeLessThan(clinkRate(4));
  });
});
