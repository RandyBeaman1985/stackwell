// Cosmetic weather: a pure function of the sim tick and the tower seed, so a save looks the same every time it is loaded.
// A slow value-noise "wetness" curve drives everything: clear -> cloudy -> rain -> storm blend continuously.
import { hash01 } from './geom';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm';

export interface WeatherState {
  kind: WeatherKind;
  /** 0 clear .. 1 overcast */
  cloud: number;
  /** 0 dry .. 1 downpour */
  rain: number;
  /** 0..1, thunderstorm strength (lightning at night) */
  storm: number;
  /** raw wetness 0..1 */
  wet: number;
}

/** One noise node every 1.5 game days: weather changes slowly, over many hours. */
export const WEATHER_NODE_TICKS = 8640;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Raw wetness at a (possibly fractional) tick. Day 0 starts fair so a new tower opens on a clear morning. */
export function wetness(tick: number, seed: number): number {
  const u = tick / WEATHER_NODE_TICKS;
  const i = Math.floor(u);
  const f = u - i;
  const node = (n: number): number => (n <= 0 ? 0.18 : Math.pow(hash01(seed | 0, n, 91), 0.9));
  const s = f * f * (3 - 2 * f);
  return node(i) * (1 - s) + node(i + 1) * s;
}

export function weatherAt(tick: number, seed: number): WeatherState {
  const wet = wetness(tick, seed);
  const cloud = smooth(0.28, 0.68, wet);
  const rain = smooth(0.62, 0.8, wet);
  const storm = smooth(0.8, 0.94, wet);
  const kind: WeatherKind = storm > 0.5 ? 'storm' : rain > 0.35 ? 'rain' : cloud > 0.4 ? 'cloudy' : 'clear';
  return { kind, cloud, rain, storm, wet };
}

/** Write-into variant for the per-frame path (no allocation). */
export function weatherInto(out: WeatherState, tick: number, seed: number): WeatherState {
  const wet = wetness(tick, seed);
  out.wet = wet;
  out.cloud = smooth(0.28, 0.68, wet);
  out.rain = smooth(0.62, 0.8, wet);
  out.storm = smooth(0.8, 0.94, wet);
  out.kind = out.storm > 0.5 ? 'storm' : out.rain > 0.35 ? 'rain' : out.cloud > 0.4 ? 'cloudy' : 'clear';
  return out;
}

export interface Lightning {
  /** 0..1 flash brightness right now */
  flash: number;
  /** 0..1 horizontal placement of the bolt for this strike */
  x: number;
  /** strike id, changes per strike */
  id: number;
}

const WINDOW = 150;

/**
 * Distant lightning: only at night in a thunderstorm. Time is cut into windows; some windows hold a strike at
 * a seeded offset, as a bright pulse, a dip and a weaker afterflash.
 */
export function lightningAt(tickF: number, seed: number, w: WeatherState, night: number, out: Lightning = { flash: 0, x: 0.5, id: 0 }): Lightning {
  out.flash = 0;
  if (w.storm < 0.25 || night < 0.4) return out;
  const win = Math.floor(tickF / WINDOW);
  const chance = 0.25 + 0.5 * w.storm;
  if (hash01(seed | 0, win, 5) > chance) return out;
  const start = win * WINDOW + hash01(seed | 0, win, 6) * (WINDOW - 30);
  const t = tickF - start;
  if (t < 0 || t > 18) return out;
  out.id = win;
  out.x = 0.1 + 0.8 * hash01(seed | 0, win, 7);
  const pulse = (a: number, b: number, k: number): number => (t >= a && t < b ? k * (1 - (t - a) / (b - a)) : 0);
  out.flash = Math.min(1, pulse(0, 4, 1) + pulse(7, 12, 0.55) + pulse(13, 18, 0.25)) * Math.min(1, night * 1.1) * (0.6 + 0.4 * w.storm);
  return out;
}

/** How dark the day gets from cloud and rain: 0..1 multiplier on how much light is removed. */
export const overcast = (w: WeatherState): number => Math.min(1, w.cloud * 0.55 + w.rain * 0.35 + w.storm * 0.2);
