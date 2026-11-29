import { describe, expect, it } from 'vitest';
import { lightningAt, overcast, weatherAt, wetness, WEATHER_NODE_TICKS } from '../../src/render/weather';

describe('weather', () => {
  it('is a pure function of tick and seed', () => {
    for (const t of [0, 100, 5760, 123456, 999999]) {
      expect(weatherAt(t, 42)).toEqual(weatherAt(t, 42));
    }
    expect(weatherAt(50000, 1).wet).not.toBe(weatherAt(50000, 2).wet);
  });

  it('opens on a fair day and changes slowly (no jumps between adjacent ticks)', () => {
    expect(weatherAt(0, 7).kind).toBe('clear');
    let maxStep = 0;
    for (let t = 0; t < WEATHER_NODE_TICKS * 6; t += 30) maxStep = Math.max(maxStep, Math.abs(wetness(t + 30, 9) - wetness(t, 9)));
    expect(maxStep).toBeLessThan(0.02);
  });

  it('visits every state over a few weeks and keeps values in range', () => {
    const kinds = new Set<string>();
    for (let t = 0; t < 5760 * 60; t += 240) {
      const w = weatherAt(t, 12345);
      kinds.add(w.kind);
      for (const v of [w.cloud, w.rain, w.storm, w.wet]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(w.rain).toBeLessThanOrEqual(w.cloud + 1e-9);
      expect(overcast(w)).toBeLessThanOrEqual(1);
    }
    expect(kinds.has('clear')).toBe(true);
    expect(kinds.has('cloudy')).toBe(true);
    expect(kinds.has('rain')).toBe(true);
  });

  it('lightning only strikes at night in a storm, and is deterministic', () => {
    const storm = { kind: 'storm' as const, cloud: 1, rain: 1, storm: 1, wet: 1 };
    const calm = { kind: 'clear' as const, cloud: 0, rain: 0, storm: 0, wet: 0.1 };
    let flashes = 0;
    for (let t = 0; t < 5000; t++) {
      const a = lightningAt(t, 3, storm, 1);
      expect(lightningAt(t, 3, storm, 1).flash).toBe(a.flash);
      if (a.flash > 0.3) flashes++;
      expect(lightningAt(t, 3, storm, 0.1).flash).toBe(0); // daytime
      expect(lightningAt(t, 3, calm, 1).flash).toBe(0); // no storm
    }
    expect(flashes).toBeGreaterThan(5);
    expect(flashes).toBeLessThan(2500);
  });
});
