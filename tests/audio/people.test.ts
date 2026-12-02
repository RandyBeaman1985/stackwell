// The recorded people bed: the pure mix (scene -> layer levels), the loop-seam builder, and lazy loading with a
// silent fallback to the synthesised crowd when a file is missing.
import { afterEach, describe, expect, it } from 'vitest';
import { createAudio, type DebugAudioEngine, type SceneInfo } from '../../src/audio';
import {
  defaultPeopleUrl, fadeLength, LAYER_CEIL, loopGain, loopRange, PAUSE_DUCK, PEOPLE_LAYERS, peopleMix, peopleZoom,
  SEAM_FADE_S, seamlessLoop, SPEED_GAIN, wantsApplause, type PeopleLayer, type PeopleOptions,
} from '../../src/audio/people';
import { createRng } from '../../src/audio/rng';
import { FakeContext, type FakeNode, type FakeParam } from './fakeContext';

const scene = (o: Partial<SceneInfo> = {}): SceneInfo => ({
  period: 'midday', hour: 12, paused: false, speed: 1, population: 300, visiblePeople: 60,
  visibleBusyFood: 0, visibleFloorMid: 3, zoom: 0.8, incidentActive: false, screen: 'game',
  lobbyPeople: 0, walkingPeople: 0, busyOffices: 0, busyFoodRooms: 0, ...o,
});
const busy = (o: Partial<SceneInfo> = {}): SceneInfo =>
  scene({ lobbyPeople: 30, walkingPeople: 20, busyOffices: 8, busyFoodRooms: 4, visibleBusyFood: 12, ...o });
const total = (m: Record<PeopleLayer, number>): number => PEOPLE_LAYERS.reduce((s, l) => s + m[l], 0);

describe('peopleMix: what is on screen sets each layer', () => {
  it('empty tower: silence', () => {
    expect(peopleMix(scene())).toEqual({ lobby: 0, office: 0, cafe: 0, steps: 0 });
    expect(peopleMix(scene({ lobbyPeople: undefined, walkingPeople: undefined }))).toEqual({ lobby: 0, office: 0, cafe: 0, steps: 0 });
  });

  it('busy lobby: the murmur comes up and grows with the crowd, nothing else does', () => {
    const few = peopleMix(scene({ lobbyPeople: 3 }));
    const many = peopleMix(scene({ lobbyPeople: 30 }));
    expect(many.lobby).toBeGreaterThan(0.5);
    expect(few.lobby).toBeGreaterThan(0);
    expect(many.lobby).toBeGreaterThan(few.lobby);
    expect(many.office + many.cafe + many.steps).toBe(0);
  });

  it('each layer follows its own count and stays under its ceiling', () => {
    const m = peopleMix(busy({ zoom: 1 }));
    for (const l of PEOPLE_LAYERS) {
      expect(m[l], l).toBeGreaterThan(0.3);
      expect(m[l], l).toBeLessThanOrEqual(LAYER_CEIL[l] + 1e-9);
    }
    expect(peopleMix(scene({ busyOffices: 5 })).office).toBeGreaterThan(0);
    expect(peopleMix(scene({ busyFoodRooms: 2 })).cafe).toBeGreaterThan(0);
    expect(peopleMix(scene({ walkingPeople: 6 })).steps).toBeGreaterThan(0);
  });

  it('zoomed far out: inaudible; fuller the closer the camera', () => {
    expect(total(peopleMix(busy({ zoom: 0.1 })))).toBe(0);
    expect(total(peopleMix(busy({ zoom: 0.15 })))).toBe(0);
    const mid = total(peopleMix(busy({ zoom: 0.4 })));
    const near = total(peopleMix(busy({ zoom: 0.7 })));
    const closest = total(peopleMix(busy({ zoom: 1 })));
    expect(mid).toBeGreaterThan(0);
    expect(near).toBeGreaterThan(mid);
    expect(closest).toBeGreaterThan(near);
    expect(peopleZoom(1)).toBeCloseTo(1, 6);
  });

  it('paused: ducked, not cut', () => {
    const on = peopleMix(busy());
    const off = peopleMix(busy({ paused: true }));
    for (const l of PEOPLE_LAYERS) expect(off[l], l).toBeCloseTo(on[l] * PAUSE_DUCK, 9);
    expect(total(off)).toBeGreaterThan(0);
  });

  it('night: the tower thins out; an empty tower at night is silent', () => {
    const day = peopleMix(scene({ hour: 12, lobbyPeople: 6, walkingPeople: 4 }));
    const night = peopleMix(scene({ hour: 2, period: 'night', lobbyPeople: 6, walkingPeople: 4 }));
    expect(night.lobby).toBeLessThan(day.lobby * 0.5);
    expect(night.steps).toBeLessThan(day.steps * 0.5);
    expect(total(peopleMix(scene({ hour: 2, period: 'night' })))).toBe(0);
  });

  it('office typing only in working hours', () => {
    expect(peopleMix(scene({ hour: 11, busyOffices: 6 })).office).toBeGreaterThan(0.5);
    expect(peopleMix(scene({ hour: 22, period: 'night', busyOffices: 6 })).office).toBe(0);
    expect(peopleMix(scene({ hour: 5, period: 'night', busyOffices: 6 })).office).toBe(0);
  });

  it('fast-forward keeps the bed, slightly lower', () => {
    const one = peopleMix(busy());
    const four = peopleMix(busy({ speed: 4 }));
    const two = peopleMix(busy({ speed: 2 }));
    for (const l of PEOPLE_LAYERS) {
      expect(four[l], l).toBeCloseTo(one[l] * SPEED_GAIN[4], 9);
      expect(two[l], l).toBeGreaterThan(four[l]);
      expect(two[l], l).toBeLessThan(one[l]);
    }
    expect(SPEED_GAIN[4]).toBeGreaterThanOrEqual(0.6);
  });

  it('steps back during an incident, and is silent on the title screen', () => {
    expect(total(peopleMix(busy({ incidentActive: true })))).toBeLessThan(total(peopleMix(busy())));
    expect(total(peopleMix(busy({ screen: 'title' })))).toBe(0);
  });
});

// ───────────────────────────── loop seam ─────────────────────────────

const SR = 8000;
function sine(secs: number, f: number): Float32Array {
  const n = Math.floor(secs * SR);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / SR);
  return d;
}
function noise(secs: number, seed: number, amp = 0.3): Float32Array {
  const r = createRng(seed);
  const d = new Float32Array(Math.floor(secs * SR));
  for (let i = 0; i < d.length; i++) d[i] = (r.next() * 2 - 1) * amp;
  return d;
}
const maxStep = (d: Float32Array): number => { let m = 0; for (let i = 1; i < d.length; i++) m = Math.max(m, Math.abs((d[i] ?? 0) - (d[i - 1] ?? 0))); return m; };
const wrapStep = (d: Float32Array): number => Math.abs((d[0] ?? 0) - (d[d.length - 1] ?? 0));
const rms = (d: Float32Array, a = 0, b = d.length): number => { let s = 0; for (let i = a; i < b; i++) s += (d[i] ?? 0) ** 2; return Math.sqrt(s / Math.max(1, b - a)); };

describe('seamlessLoop: the loop point never clicks', () => {
  it('a plain loop of the raw file jumps at the seam; the cross-faded loop runs straight on', () => {
    const raw = sine(3.013, 211.7); // whole cycles do not fit: a plain loop clicks
    expect(wrapStep(raw)).toBeGreaterThan(maxStep(raw) * 3);
    const [out] = seamlessLoop([raw], SR, 0.5);
    if (!out) throw new Error('no output');
    expect(wrapStep(out)).toBeLessThanOrEqual(maxStep(raw) * 1.05);
    // and no jump anywhere inside, including both ends of the cross-fade. (Equal power sums a correlated tone to at
    // most sqrt(2) of its level mid-fade, so its slope may grow that much; crowd recordings are uncorrelated.)
    expect(maxStep(out)).toBeLessThanOrEqual(maxStep(raw) * Math.SQRT2 * 1.02);
  });

  it('shortens by the fade, leaves the body untouched, and fades from tail into head', () => {
    const raw = noise(4, 3);
    const x = fadeLength(raw.length, SR, 0.5);
    expect(x).toBe(0.5 * SR);
    const [out] = seamlessLoop([raw], SR, 0.5);
    if (!out) throw new Error('no output');
    expect(out.length).toBe(raw.length - x);
    for (let i = x; i < out.length; i += 97) expect(out[i]).toBe(raw[i]);
    // first sample is (almost all) the sample after the loop's last one
    expect(out[0]).toBeCloseTo(raw[out.length] ?? 0, 2);
    expect(raw[0]).toBe(noise(4, 3)[0]); // input untouched
  });

  it('equal power: the blend of uncorrelated material keeps its loudness through the fade', () => {
    const raw = noise(6, 9);
    const [out] = seamlessLoop([raw], SR, 1.5);
    if (!out) throw new Error('no output');
    const x = fadeLength(raw.length, SR, 1.5);
    const body = rms(out, x, out.length);
    for (let w = 0; w < 3; w++) {
      const a = Math.floor((w * x) / 3), b = Math.floor(((w + 1) * x) / 3);
      expect(rms(out, a, b) / body).toBeGreaterThan(0.85);
      expect(rms(out, a, b) / body).toBeLessThan(1.15);
    }
  });

  it('treats every channel alike and caps the fade at a third of a short file', () => {
    const l = noise(1.2, 1), r = noise(1.2, 2);
    const out = seamlessLoop([l, r], SR, 2.5);
    expect(out).toHaveLength(2);
    const x = fadeLength(l.length, SR, 2.5);
    expect(x).toBe(Math.floor(l.length / 3));
    expect(out[0]?.length).toBe(l.length - x);
    expect(out[1]?.length).toBe(l.length - x);
    expect(out[1]?.[x + 5]).toBe(r[x + 5]);
  });

  it('loopRange skips a silent lead-in, a fade-in and a fade-out tail', () => {
    const lead = 0.3, fin = 1, steady = 8, fout = 0.8;
    const n = Math.floor((lead + fin + steady + fout) * SR);
    const src = noise(n / SR, 5);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const e = t < lead ? 0 : t < lead + fin ? (t - lead) / fin : t < lead + fin + steady ? 1 : Math.max(0, 1 - (t - lead - fin - steady) / fout);
      src[i] = (src[i] ?? 0) * e;
    }
    const { start, end } = loopRange([src], SR);
    expect(start / SR).toBeGreaterThan(lead + 0.2);
    expect(start / SR).toBeLessThan(lead + fin);
    expect(end / SR).toBeLessThan(lead + fin + steady + fout - 0.2);
    expect(end / SR).toBeGreaterThan(lead + fin + steady);
    // a steady recording is used whole
    const flat = noise(5, 6);
    expect(loopRange([flat], SR)).toEqual({ start: 0, end: flat.length });
  });

  it('loopGain brings any loop to its target loudness, within bounds', () => {
    const quiet = noise(2, 4, 0.01);
    const g = loopGain([quiet], -34);
    expect(20 * Math.log10(rms(quiet) * g)).toBeCloseTo(-34, 1);
    expect(loopGain([new Float32Array(100)], -34)).toBe(0);
    expect(loopGain([noise(1, 1, 1e-6)], -34)).toBe(8);
  });
});

// ───────────────────────────── loading and fallback ─────────────────────────────

/** FakeContext that can "decode": any non-empty bytes become 3 s of stereo noise; empty bytes fail. */
class DecodingContext extends FakeContext {
  decodes = 0;
  decodeAudioData(bytes: ArrayBuffer, ok?: (b: AudioBuffer) => void, bad?: (e: unknown) => void): Promise<AudioBuffer> {
    this.decodes++;
    if (bytes.byteLength === 0) {
      const e = new Error('EncodingError');
      bad?.(e);
      return Promise.reject(e);
    }
    const b = this.createBuffer(2, 3 * this.sampleRate, this.sampleRate);
    const r = createRng(bytes.byteLength);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (r.next() * 2 - 1) * 0.02; }
    const buf = b as unknown as AudioBuffer;
    ok?.(buf);
    return Promise.resolve(buf);
  }
}

const made: DebugAudioEngine[] = [];
afterEach(() => { while (made.length) made.pop()?.dispose(); });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

function make(files: Partial<Record<PeopleLayer, 'ok' | 'missing' | 'garbage'>> = {}, gate?: Promise<void>) {
  let ctx: DecodingContext | null = null;
  const fetched: string[] = [];
  const people: PeopleOptions = {
    urlFor: (l) => `ambience/${l}.m4a`,
    fetchBytes: async (url) => {
      fetched.push(url);
      if (gate) await gate;
      const layer = /ambience\/(\w+)\.m4a/.exec(url)?.[1] as PeopleLayer;
      const how = files[layer] ?? 'ok';
      if (how === 'missing') throw new Error('404');
      return new ArrayBuffer(how === 'garbage' ? 0 : 64 + url.length);
    },
  };
  const e = createAudio(undefined, {
    contextFactory: () => { ctx = new DecodingContext(); return ctx as unknown as AudioContext; },
    seed: 3, autoUnlock: false, tracks: false, people,
  });
  made.push(e);
  return { e, fetched, ctx: () => { if (!ctx) throw new Error('no context'); return ctx; } };
}

/** The loop sources the bed made: looping buffer sources whose buffer is not one of the graph's noise buffers. */
const loopSources = (ctx: FakeContext): FakeNode[] =>
  ctx.of('bufsrc').filter((n) => n.loop === true && (n.buffer as { numberOfChannels?: number } | undefined)?.numberOfChannels === 2);

describe('PeopleBed: lazy loading and silent fallback', () => {
  it('fetches nothing before the game screen is up with audio unlocked, then each file once', async () => {
    const { e, fetched } = make();
    e.setScene(busy({ screen: 'title' }));
    await e.unlock();
    await flush();
    expect(fetched).toHaveLength(0);
    expect(e.debug.people()?.requested).toBe(false);
    e.setScene(busy());
    await flush();
    expect(fetched.sort()).toEqual(['ambience/cafe.m4a', 'ambience/lobby.m4a', 'ambience/office.m4a', 'ambience/steps.m4a']);
    e.setScene(busy({ lobbyPeople: 2 }));
    await flush();
    expect(fetched).toHaveLength(4);
  });

  it('a scene before unlock does not fetch; unlocking on the game screen does', async () => {
    const { e, fetched } = make();
    e.setScene(busy());
    await flush();
    expect(fetched).toHaveLength(0);
    await e.unlock();
    await flush();
    expect(fetched).toHaveLength(4);
  });

  it('loaded loops play seamlessly looped through the ambience input and follow the scene', async () => {
    const { e, ctx } = make();
    e.setScene(scene());
    await e.unlock();
    await flush();
    const st = e.debug.people();
    expect(st?.states).toEqual({ lobby: 'ready', office: 'ready', cafe: 'ready', steps: 'ready' });
    const srcs = loopSources(ctx());
    expect(srcs).toHaveLength(4);
    for (const s of srcs) expect(s.started).toBe(true);
    // 3 s files: each loses its loop fade (capped at a third, 1 s)
    for (const l of PEOPLE_LAYERS) expect(st?.loopSeconds[l]).toBeCloseTo(3 - Math.min(1, SEAM_FADE_S[l]), 2);
    // each loop -> trim -> level -> people bus (high-pass, low-pass) -> ambience input
    const g = e.debug.graph;
    if (!g) throw new Error('no graph');
    const level = (srcs[0]?.outputs[0] as FakeNode).outputs[0] as FakeNode;
    const bus = level.outputs[0] as FakeNode;
    const hp = bus.outputs[0] as FakeNode;
    const lp = hp.outputs[0] as FakeNode;
    expect(hp.type).toBe('highpass');
    expect(lp.type).toBe('lowpass');
    expect(lp.outputs).toContain(g.ambIn as unknown as FakeNode);
    // empty tower: every level at 0; busy lobby: the lobby level rises to the mix value
    const levels = srcs.map((s) => ((s.outputs[0] as FakeNode).outputs[0] as FakeNode).gain as FakeParam);
    for (const p of levels) expect(p.value).toBe(0);
    e.setScene(busy());
    const want = peopleMix(busy());
    expect(levels.map((p) => p.value).sort()).toEqual(PEOPLE_LAYERS.map((l) => want[l]).sort());
    expect(levels.every((p) => p.calls.includes('target'))).toBe(true); // glides, never jumps
  });

  it('missing files fail silently and leave the synthesised crowd and clinks in place', async () => {
    const { e, ctx } = make({ lobby: 'missing', office: 'missing', cafe: 'missing', steps: 'garbage' });
    e.setScene(busy({ visibleBusyFood: 8 }));
    await e.unlock();
    await flush();
    expect(e.debug.people()?.states).toEqual({ lobby: 'failed', office: 'failed', cafe: 'failed', steps: 'failed' });
    expect(loopSources(ctx())).toHaveLength(0);
    // the synthesised café clinks carry on
    for (let i = 0; i < 400; i++) { ctx().currentTime += 0.05; e.debug.pump(); }
    expect(e.debug.ambienceClinks()).toBeGreaterThan(0);
  });

  it('one missing file costs only its own layer; the recorded café replaces the synthesised clinks', async () => {
    const { e, ctx } = make({ lobby: 'missing' });
    e.setScene(busy({ visibleBusyFood: 8 }));
    await e.unlock();
    await flush();
    expect(e.debug.people()?.states).toEqual({ lobby: 'failed', office: 'ready', cafe: 'ready', steps: 'ready' });
    expect(loopSources(ctx())).toHaveLength(3);
    const before = e.debug.ambienceClinks();
    for (let i = 0; i < 400; i++) { ctx().currentTime += 0.05; e.debug.pump(); }
    expect(e.debug.ambienceClinks()).toBe(before);
  });

  it('dispose stops the loops; a load finishing after dispose builds nothing', async () => {
    const { e, ctx } = make();
    e.setScene(busy());
    await e.unlock();
    await flush();
    const srcs = loopSources(ctx());
    e.dispose();
    for (const s of srcs) expect(s.stopped).toBe(true);

    let open: () => void = () => undefined;
    const late = make({}, new Promise<void>((r) => { open = r; }));
    late.e.setScene(busy());
    await late.e.unlock();
    await flush();
    expect(late.fetched).toHaveLength(4); // in flight
    late.e.dispose();
    open();
    await flush();
    expect(late.ctx().decodes).toBe(0);
    expect(loopSources(late.ctx())).toHaveLength(0);
  });

  it('a charter fanfare brings a round of applause only from people on screen', async () => {
    expect(wantsApplause(null)).toBe(false);
    expect(wantsApplause(busy({ visiblePeople: 2 }))).toBe(false);
    expect(wantsApplause(busy({ zoom: 0.1 }))).toBe(false);
    expect(wantsApplause(busy({ screen: 'title' }))).toBe(false);
    expect(wantsApplause(busy())).toBe(true);
    const { e, ctx } = make();
    e.setScene(busy({ visiblePeople: 0 }));
    await e.unlock();
    ctx().currentTime = 10;
    e.play('charter.earned');
    expect(e.debug.played['people.applause'] ?? 0).toBe(0);
    e.setScene(busy());
    ctx().currentTime = 40;
    e.play('charter.earned');
    expect(e.debug.played['people.applause']).toBe(1);
    ctx().currentTime = 45; // a second charter soon after: fanfare yes, applause not again so soon
    e.play('charter.final');
    expect(e.debug.played['charter.final']).toBe(1);
    expect(e.debug.played['people.applause']).toBe(1);
  });

  it('contexts without decodeAudioData simply have no people bed', async () => {
    const e = createAudio(undefined, { contextFactory: () => new FakeContext() as unknown as AudioContext, autoUnlock: false, tracks: false });
    made.push(e);
    e.setScene(busy());
    await e.unlock();
    expect(e.debug.people()).toBeNull();
  });

  it('default urls resolve against the page, so a sub-path deployment finds public/ambience', () => {
    const g = globalThis as { document?: unknown };
    const had = 'document' in g;
    const old = g.document;
    try {
      g.document = { baseURI: 'https://example.github.io/stackwell/' };
      expect(defaultPeopleUrl('lobby')).toBe('https://example.github.io/stackwell/ambience/lobby.m4a');
      g.document = { baseURI: 'https://example.github.io/stackwell/index.html?x=1' };
      expect(defaultPeopleUrl('steps')).toBe('https://example.github.io/stackwell/ambience/steps.m4a');
      delete g.document;
      expect(defaultPeopleUrl('cafe')).toBe('ambience/cafe.m4a');
    } finally {
      if (had) g.document = old; else delete g.document;
    }
  });
});
