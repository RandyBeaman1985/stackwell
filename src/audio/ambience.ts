import { clamp, smooth } from './rng';
import { ramp, type Graph } from './graph';
import { CHUNK } from './synth';
import { drain, type Steps } from './slices';
import type { SceneInfo } from './types';

interface Layer { gain: GainNode }

export interface AmbienceLevels {
  street: number; wind: number; crowd: number; chatter: number; crickets: number; hum: number;
}

/** Shortest gap between two clinks, seconds. */
// (the synthesised clinks only play while the recorded café bed in people.ts is unavailable)
export const CLINK_MIN_GAP = 2.5;

/** Mean clinks per second near `busyFood` occupants in cafés on screen: about one per 12 s to one per 4 s. */
export function clinkRate(busyFood: number): number {
  return 0.08 + 0.17 * clamp(busyFood / 4, 0, 1);
}

/** 0 at night .. 1 at full day, smooth around dawn and dusk. */
export function daylight(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smooth(h, 5, 7.5) * (1 - smooth(h, 18, 21));
}

/** Pure mapping from scene to layer target levels (0..~0.6), unit-testable. */
export function ambienceLevels(s: SceneInfo): AmbienceLevels {
  const day = daylight(s.hour);
  const night = 1 - day;
  const floor = clamp(s.visibleFloorMid, 0, 80);
  const low = 1 - smooth(floor, 2, 22);
  const high = smooth(floor, 5, 40);
  const zoom = clamp(s.zoom, 0, 1);
  const zoomF = 0.4 + 0.6 * zoom;
  const people = clamp(s.visiblePeople / 40, 0, 1);
  const rush = s.period === 'morning' || s.period === 'evening' ? 1.15 : 1;
  const pop = clamp(s.population / 400, 0, 1);
  return {
    street: 0.5 * low * zoomF * (0.3 + 0.7 * day) * rush,
    wind: 0.5 * high * (0.55 + 0.45 * zoom) * (0.8 + 0.2 * night),
    crowd: (0.45 * Math.sqrt(people) + 0.08 * pop) * zoomF * (0.55 + 0.45 * day),
    chatter: 0.35 * clamp(s.visibleBusyFood / 4, 0, 1) * zoomF,
    crickets: 0.4 * Math.pow(night, 1.5) * (1 - smooth(floor, 12, 45)),
    hum: 0.05 + 0.1 * night,
  };
}

export class Ambience {
  private readonly c: AudioContext;
  private layers: Record<keyof AmbienceLevels, Layer> | null = null;
  private clinks: AudioBuffer[] = [];
  private levels: AmbienceLevels = { street: 0, wind: 0, crowd: 0, chatter: 0, crickets: 0, hum: 0 };
  private paused = false;
  private nextClink = 0;
  private started = false;
  private sources: AudioScheduledSourceNode[] = [];
  /** total clink events scheduled (debug) */
  clinkCount = 0;

  private prepared: { crickets: AudioBuffer; clinks: AudioBuffer[] } | null = null;

  constructor(private readonly g: Graph) { this.c = g.c; }

  /** Render the cricket loop and clinks ahead of start(), in small chunks (see slices.ts). */
  *prepareSteps(): Steps<void> {
    const crickets = yield* this.cricketSteps();
    const clinks: AudioBuffer[] = [];
    for (let i = 0; i < 4; i++) { clinks.push(this.renderClink(i)); yield; }
    this.prepared = { crickets, clinks };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const { c, g } = this;
    const mk = (): Layer => {
      const gain = c.createGain();
      gain.gain.value = 0;
      gain.connect(g.ambIn);
      return { gain };
    };
    const loop = (buf: AudioBuffer, rate = 1): AudioBufferSourceNode => {
      const s = c.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(0, g.env.rng.next() * buf.duration * 0.9);
      this.sources.push(s);
      return s;
    };
    const lfo = (rate: number, depth: number, target: AudioParam): void => {
      const o = c.createOscillator();
      o.frequency.value = rate;
      const d = c.createGain();
      d.gain.value = depth;
      o.connect(d);
      d.connect(target);
      o.start();
      this.sources.push(o);
    };
    const filt = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };

    // street hum: low rumble of traffic
    const street = mk();
    const sLp = filt('lowpass', 380, 0.5);
    const sMod = c.createGain();
    sMod.gain.value = 0.85;
    loop(g.env.pink).connect(sLp);
    sLp.connect(sMod);
    sMod.connect(street.gain);
    lfo(0.09, 0.15, sMod.gain);
    // passing-traffic swish
    const sw = filt('bandpass', 900, 0.6);
    const swG = c.createGain();
    swG.gain.value = 0.25;
    loop(g.env.pink, 0.9).connect(sw);
    sw.connect(swG);
    swG.connect(street.gain);
    lfo(0.05, 0.2, swG.gain);

    // wind
    const wind = mk();
    const wBp = filt('bandpass', 460, 0.8);
    const wMod = c.createGain();
    wMod.gain.value = 0.7;
    loop(g.env.white).connect(wBp);
    wBp.connect(wMod);
    wMod.connect(wind.gain);
    lfo(0.13, 0.3, wMod.gain);
    lfo(0.07, 260, wBp.frequency);

    // crowd murmur: two formant-ish bands with syllabic wobble
    const crowd = mk();
    const cMod = c.createGain();
    cMod.gain.value = 0.75;
    const src = loop(g.env.pink, 1.1);
    const f1 = filt('bandpass', 650, 1.4);
    const f2 = filt('bandpass', 1500, 2);
    src.connect(f1);
    src.connect(f2);
    f1.connect(cMod);
    f2.connect(cMod);
    cMod.connect(crowd.gain);
    lfo(3.1, 0.22, cMod.gain);
    lfo(0.4, 0.15, cMod.gain);

    // chatter bed for food rooms (clinks are added in tick)
    const chatter = mk();
    const chBp = filt('bandpass', 2000, 1.6);
    const chMod = c.createGain();
    chMod.gain.value = 0.7;
    loop(g.env.pink, 1.3).connect(chBp);
    chBp.connect(chMod);
    chMod.connect(chatter.gain);
    lfo(5.3, 0.3, chMod.gain);

    // crickets from a pre-rendered loop
    const crickets = mk();
    const cr = c.createBufferSource();
    cr.buffer = this.prepared?.crickets ?? drain(this.cricketSteps());
    cr.loop = true;
    cr.connect(crickets.gain);
    cr.start();
    this.sources.push(cr);

    // air-con hum
    const hum = mk();
    const hLp = filt('lowpass', 180, 0.7);
    loop(g.env.pink, 0.8).connect(hLp);
    hLp.connect(hum.gain);
    for (const f of [50, 100.4]) {
      const o = c.createOscillator();
      o.frequency.value = f;
      const og = c.createGain();
      og.gain.value = f < 60 ? 0.1 : 0.04;
      o.connect(og);
      og.connect(hum.gain);
      o.start();
      this.sources.push(o);
    }

    this.layers = { street, wind, crowd, chatter, crickets, hum };
    this.clinks = this.prepared?.clinks ?? [0, 1, 2, 3].map((i) => this.renderClink(i));
    this.prepared = null;
    this.nextClink = c.currentTime + 1;
    this.apply(true);
  }

  stop(): void {
    for (const s of this.sources) { try { s.stop(); } catch { /* not started */ } }
    this.sources = [];
    this.started = false;
    this.layers = null;
  }

  setScene(s: SceneInfo): void {
    this.levels = ambienceLevels(s);
    this.paused = s.paused;
    // a cup or plate now and then near busy cafés: one every 4-12 s, never a patter
    this.clinkRate = clinkRate(s.visibleBusyFood);
    this.clinkOn = s.visibleBusyFood > 0 && s.speed === 1 && s.zoom >= 0.2;
    this.clinkLevel = clamp(s.zoom * 0.7 + 0.3, 0, 1);
    this.apply(false);
  }

  private clinkRate = 0;
  private clinkOn = false;
  private clinkLevel = 0.5;
  /** recorded people layers that have taken over from the synthesised crowd and café chatter */
  private recCrowd = false;
  private recCafe = false;

  /**
   * The people bed (people.ts) has recordings playing: thin the synthesised crowd under the recorded lobby
   * murmur, and drop the synthesised chatter and clinks under the recorded café (which has its own clinks).
   */
  setRecorded(r: { crowd: boolean; cafe: boolean }): void {
    this.recCrowd = r.crowd;
    this.recCafe = r.cafe;
    this.apply(false);
  }

  get currentLevels(): AmbienceLevels { return this.levels; }

  private apply(first: boolean): void {
    if (!this.layers) return;
    const k = this.paused ? 0.3 : 1;
    const tc = first ? 0.01 : 0.9;
    const L = this.levels;
    // scale factors: calibrated against the noise buffers' loudness
    const set = (l: Layer, v: number): void => ramp(l.gain.gain, v, this.c, tc);
    set(this.layers.street, L.street * 0.36 * k);
    set(this.layers.wind, L.wind * 0.8 * k);
    set(this.layers.crowd, L.crowd * 0.4 * k * (this.recCrowd ? 0.3 : 1));
    set(this.layers.chatter, L.chatter * 0.25 * k * (this.recCafe ? 0 : 1));
    set(this.layers.crickets, L.crickets * 0.2 * k);
    set(this.layers.hum, L.hum * 0.5 * k);
  }

  /** Called from the engine's timer: schedules sparse clinks near busy food rooms. */
  tick(): void {
    if (!this.layers || !this.clinkOn || this.paused || this.recCafe) return;
    const now = this.c.currentTime;
    let guard = 0;
    while (this.nextClink < now + 0.3 && guard++ < 8) {
      const rng = this.g.env.rng;
      const buf = this.clinks[rng.int(this.clinks.length)];
      if (buf) {
        const s = this.c.createBufferSource();
        s.buffer = buf;
        s.playbackRate.value = rng.range(0.85, 1.25);
        const gn = this.c.createGain();
        gn.gain.value = rng.range(0.08, 0.18) * this.clinkLevel;
        const pan = this.c.createStereoPanner();
        pan.pan.value = rng.range(-0.8, 0.8);
        s.connect(gn);
        gn.connect(pan);
        pan.connect(this.g.ambIn);
        s.start(Math.max(now, this.nextClink));
        s.onended = () => { try { s.disconnect(); gn.disconnect(); pan.disconnect(); } catch { /* gone */ } };
        this.clinkCount++;
      }
      this.nextClink += (-Math.log(1 - rng.next() * 0.98) / this.clinkRate) * 0.8 + CLINK_MIN_GAP;
    }
    if (this.nextClink < now) this.nextClink = now + 0.2;
  }

  private renderClink(variant: number): AudioBuffer {
    const { c } = this;
    const sr = c.sampleRate;
    const len = Math.floor(sr * 0.28);
    const buf = c.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    // lower, rounder porcelain: partials kept under ~7 kHz, a 2 ms onset instead of a click
    const base = [2100, 2450, 2800, 1850][variant % 4] ?? 2200;
    const ratios = [1, 1.52, 2.31];
    const ramp = Math.max(1, Math.floor(sr * 0.002));
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let v = 0;
      ratios.forEach((r, j) => { v += Math.sin(2 * Math.PI * base * r * t) * Math.exp(-t * (30 + j * 26)) * (1 / (j + 1)); });
      d[i] = v * 0.3 * (i < ramp ? i / ramp : 1);
    }
    return buf;
  }

  private *cricketSteps(): Steps<AudioBuffer> {
    const { c } = this;
    const sr = c.sampleRate;
    // long enough that the pattern's repeat is not noticed over an hour
    const secs = 17;
    const len = Math.floor(sr * secs);
    const buf = c.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const rng = this.g.env.rng;
    const voices = [{ f: 4250, rate: 0.9 }, { f: 4700, rate: 1.3 }, { f: 3900, rate: 0.6 }];
    let written = 0;
    for (const v of voices) {
      let t = rng.next() * 0.8;
      while (t < secs - 0.6) {
        const pulses = 2 + rng.int(3);
        const pulseGap = 0.032 / v.rate;
        for (let p = 0; p < pulses; p++) {
          const st = Math.floor((t + p * pulseGap) * sr);
          const plen = Math.floor(0.016 * sr);
          for (let i = 0; i < plen && st + i < len; i++) {
            const env = Math.sin((Math.PI * i) / plen);
            d[st + i] = (d[st + i] ?? 0) + Math.sin((2 * Math.PI * v.f * i) / sr) * env * 0.12;
          }
          written += plen;
          if (written >= CHUNK) { written = 0; yield; }
        }
        t += (0.5 + rng.next() * 1.4) / v.rate;
      }
    }
    return buf;
  }
}
