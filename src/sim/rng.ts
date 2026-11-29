// Seeded randomness. The stream state lives in GameState.rng; hashes are pure functions.

export type RngState = [number, number, number, number];

export function seedRng(seed: number): RngState {
  // splitmix32 to expand the seed into four words
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const st: RngState = [next(), next(), next(), next()];
  for (let i = 0; i < 12; i++) nextU32(st);
  return st;
}

/** sfc32 step, mutates the state in place. */
export function nextU32(st: RngState): number {
  let a = st[0], b = st[1], c = st[2], d = st[3];
  const t = (((a + b) >>> 0) + d) >>> 0;
  d = (d + 1) >>> 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) >>> 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) >>> 0;
  st[0] = a >>> 0; st[1] = b; st[2] = c; st[3] = d;
  return t;
}

/** Uniform float in [0, 1). */
export function rand(st: RngState): number {
  return nextU32(st) / 4294967296;
}

export function randInt(st: RngState, lo: number, hiInclusive: number): number {
  return lo + Math.floor(rand(st) * (hiInclusive - lo + 1));
}

export function chance(st: RngState, p: number): boolean {
  return rand(st) < p;
}

/** Pure 32-bit hash of up to four integers. */
export function hash4(a: number, b: number, c: number, d: number): number {
  let h = 0x811c9dc5 ^ (a | 0);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= b | 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= c | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= d | 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Pure uniform float in [0,1) from four integers. */
export function hashFloat(a: number, b: number, c: number, d: number): number {
  return hash4(a, b, c, d) / 4294967296;
}
