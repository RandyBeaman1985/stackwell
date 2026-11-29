import { clamp, createRng, lerp, mtof, type Rng } from './rng';
import { ramp, type Graph } from './graph';
import { bell, ep, noise, tone } from './synth';
import {
  MOODS, NUMERIC_KEYS, bassNote, nextMelodyNote, periodToMood, pickProgression, pickRhythm, scaleNotes,
  voiceChord, type MelodyState, type Mood, type MoodParams, type Progression,
} from './theory';
import type { SceneInfo } from './types';

const LOOKAHEAD = 0.3;
const TONICS = [0, 2, 3, 5, 7, 9, 10];
const SPEED_MUL: Record<1 | 2 | 4, number> = { 1: 1, 2: 1.09, 4: 1.18 };

export interface MusicStatus {
  mood: Mood;
  targetMood: Mood;
  progression: string;
  chordIndex: number;
  bar: number;
  bpm: number;
  stepsScheduled: number;
  running: boolean;
}

export class Music {
  private readonly c: AudioContext;
  private readonly rng: Rng;
  private readonly cur: MoodParams;
  private target: Mood = 'afternoon';
  private mood: Mood = 'afternoon';
  private prog: Progression;
  private tonic = 5;
  private chordIdx = 0;
  private barInChord = 0;
  private bar = 0;
  private step = 0;
  private nextT = 0;
  private rhythm = '........';
  private melody: MelodyState = { idx: 6 };
  private speedTarget = 1;
  private speedCur = 1;
  private paused = false;
  private running = false;
  private stepsScheduled = 0;
  private readonly epBus: GainNode;
  private readonly stingBus: GainNode;
  private readonly delay: DelayNode;
  private lastDelay = 0;

  constructor(private readonly g: Graph, seed: number) {
    this.c = g.c;
    this.rng = createRng(seed);
    this.cur = { ...MOODS.afternoon };
    this.prog = pickProgression(this.rng, 'afternoon');
    this.tonic = this.rng.pick(TONICS);

    this.epBus = this.c.createGain();
    this.epBus.connect(g.musicIn);
    this.delay = this.c.createDelay(2);
    this.delay.delayTime.value = 0.4;
    const fb = this.c.createGain();
    fb.gain.value = 0.34;
    const lp = this.c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200;
    const send = this.c.createGain();
    send.gain.value = 0.22;
    this.epBus.connect(send);
    send.connect(this.delay);
    this.delay.connect(lp);
    lp.connect(fb);
    fb.connect(this.delay);
    lp.connect(g.musicIn);

    this.stingBus = this.c.createGain();
    this.stingBus.gain.value = 0.9;
    this.stingBus.connect(g.musicBus);
  }

  get status(): MusicStatus {
    return {
      mood: this.mood, targetMood: this.target, progression: this.prog.name, chordIndex: this.chordIdx,
      bar: this.bar, bpm: this.cur.bpm * this.speedCur, stepsScheduled: this.stepsScheduled, running: this.running,
    };
  }

  setScene(s: SceneInfo): void {
    this.target = periodToMood(s.period, s.incidentActive);
    this.speedTarget = SPEED_MUL[s.speed] ?? 1;
    this.paused = s.paused;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.nextT = this.c.currentTime + 0.1;
    this.step = 0;
  }

  stop(): void { this.running = false; }

  /** Lookahead scheduler; call every ~50ms. */
  pump(): void {
    if (!this.running) return;
    const now = this.c.currentTime;
    if (this.nextT < now - 0.05) this.nextT = now + 0.05;
    let guard = 0;
    while (this.nextT < now + LOOKAHEAD && guard++ < 32) {
      const bpm = this.cur.bpm * this.speedCur;
      const stepDur = 60 / bpm / 2;
      const swingOff = this.step % 2 === 1 ? this.cur.swing * stepDur * 0.5 : 0;
      this.runStep(this.step, this.nextT + swingOff, stepDur);
      this.nextT += stepDur;
      this.step = (this.step + 1) % 8;
      this.stepsScheduled++;
    }
  }

  private glide(): void {
    const tgt = MOODS[this.target];
    const fast = this.target === 'tense' || this.mood === 'tense';
    const rate = fast ? 0.14 : 0.05;
    for (const k of NUMERIC_KEYS) this.cur[k] = lerp(this.cur[k], tgt[k], rate);
    this.speedCur = lerp(this.speedCur, this.speedTarget, 0.04);
  }

  private chord() { return this.prog.chords[this.chordIdx] ?? this.prog.chords[0]!; }

  private onBar(t: number, barDur: number): void {
    // advance chord / progression
    if (this.bar > 0) {
      this.barInChord++;
      const per = MOODS[this.mood].barsPerChord;
      if (this.barInChord >= per) {
        this.barInChord = 0;
        this.chordIdx++;
      }
    }
    const fits = this.prog.moods.includes(this.target);
    if (this.chordIdx >= this.prog.chords.length || (!fits && this.barInChord === 0)) {
      this.chordIdx = 0;
      this.barInChord = 0;
      this.mood = this.target;
      this.prog = pickProgression(this.rng, this.mood, this.prog.name);
      if (this.rng.chance(0.4)) this.tonic = (this.tonic + (this.rng.chance(0.5) ? 5 : 7)) % 12;
      this.melody.idx = 6;
    }
    this.bar++;

    const ch = this.chord();
    const per = MOODS[this.mood].barsPerChord;

    if (this.barInChord === 0) {
      const dur = barDur * per;
      const notes = voiceChord(this.tonic, ch, 62, true);
      if (this.cur.tension > 0.5) notes.push(48 + ((this.tonic + 1) % 12));
      const cutoff = clamp(this.cur.bright * 0.5, 500, 3200);
      for (const m of notes) this.padNote(t, mtof(m), dur, 0.05 * this.cur.pad, cutoff);
      this.padNote(t, mtof(bassNote(this.tonic, ch) + 12), dur, 0.03 * this.cur.pad, 500);
    }

    // melody rhythm for the bar, with phrase breathing
    this.rhythm = this.bar % 4 === 0 && this.rng.chance(0.45) ? '........' : pickRhythm(this.rng, this.cur.density);

    // tempo-synced dotted-eighth delay
    const beat = 60 / (this.cur.bpm * this.speedCur);
    const dt = clamp(beat * 0.75, 0.15, 1.8);
    if (Math.abs(dt - this.lastDelay) > 0.02) {
      this.delay.delayTime.setTargetAtTime(dt, t, 0.4);
      this.lastDelay = dt;
    }
  }

  private runStep(i: number, t: number, stepDur: number): void {
    this.glide();
    ramp(this.g.musicFilter.frequency, this.paused ? 900 : this.cur.bright, this.c, 0.6);
    if (i === 0) this.onBar(t, stepDur * 8);

    const ch = this.chord();
    const chordPcs = ch ? voiceChord(this.tonic, ch, 60, false).map((m) => m % 12) : [];
    const cur = this.cur;
    const rng = this.rng;

    // melody (electric piano), tense mood uses sparse bells
    if (this.rhythm[i] === 'x' && cur.ep > 0.05 && rng.chance(0.88)) {
      const lo = Math.round(cur.epBase);
      const scale = scaleNotes(this.tonic, this.prog.mode, lo, lo + 17);
      const note = nextMelodyNote(rng, this.melody, scale, chordPcs, i === 0 || i === 4);
      const vel = (i % 4 === 0 ? 1 : 0.7) * rng.range(0.7, 1) * cur.ep;
      let len = stepDur * rng.pick([2, 3, 4, 6]);
      if (this.mood === 'night') len *= 1.6;
      if (cur.tension > 0.5) bell(this.g.env, this.epBus, t, mtof(note + 12), 1.4, 0.07 * vel);
      else ep(this.g.env, this.epBus, t, mtof(note), Math.min(len, 2.4), 0.11 * vel, clamp(cur.bright / 6500, 0.1, 1));
    }

    // bass
    const root = bassNote(this.tonic, ch ?? { root: 0, q: 'm7' });
    if (cur.tension > 0.5) {
      if (i % 2 === 0) this.bassNote(t, root, stepDur * 1.6, 0.2 * cur.bass);
    } else if (i === 0 && rng.chance(0.4 + 0.6 * cur.bass)) {
      this.bassNote(t, root, stepDur * 3, 0.24 * Math.min(1, cur.bass + 0.3));
    } else if (i === 4 && rng.chance(cur.bass * 0.55)) {
      this.bassNote(t, rng.chance(0.5) ? root + 7 : root, stepDur * 2.5, 0.18 * cur.bass);
    } else if (i === 7 && rng.chance(cur.bass * 0.18)) {
      this.bassNote(t, root + (rng.chance(0.5) ? 2 : -1), stepDur * 1.2, 0.14 * cur.bass);
    }

    // brushed percussion
    if (cur.perc > 0.03) {
      if (rng.chance(cur.perc * (i % 2 === 1 ? 0.85 : 0.5))) {
        noise(this.g.env, this.g.musicIn, { t, dur: 0.05, g: 0.035 * cur.perc * rng.range(0.6, 1), type: 'highpass', f: 6500 });
      }
      if ((i === 2 || i === 6) && rng.chance(cur.perc + 0.15)) {
        noise(this.g.env, this.g.musicIn, { t, dur: 0.2, g: 0.06 * cur.perc, type: 'bandpass', f: 4200, q: 0.7, a: 0.03, pink: true });
      }
      if (cur.perc > 0.5 && (i === 0 || (i === 5 && rng.chance(0.4)))) {
        tone(this.g.env, this.g.musicIn, { t, f: 90, f2: 48, dur: 0.16, g: 0.14 * cur.perc, a: 0.003 });
      }
    }
  }

  private padNote(t: number, f: number, dur: number, g: number, cutoff: number): void {
    const c = this.c;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    lp.Q.value = 0.3;
    const e = c.createGain();
    const att = Math.min(1.1, dur * 0.4);
    const rel = 1.4;
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(g, t + att);
    e.gain.setValueAtTime(g, t + dur - 0.1);
    e.gain.linearRampToValueAtTime(0.0001, t + dur + rel);
    lp.connect(e);
    e.connect(this.g.musicIn);
    const end = t + dur + rel + 0.05;
    const oscs: OscillatorNode[] = [];
    for (const det of [-8, 8]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(end);
      oscs.push(o);
    }
    const sub = c.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = f;
    sub.connect(lp);
    sub.start(t);
    sub.stop(end);
    sub.onended = () => {
      for (const n of [...oscs, sub, lp, e]) { try { n.disconnect(); } catch { /* gone */ } }
    };
  }

  private bassNote(t: number, midi: number, dur: number, g: number): void {
    const f = mtof(midi);
    tone(this.g.env, this.g.musicIn, { t, f, dur: Math.max(0.2, dur), g, a: 0.012, lp: 420 });
    tone(this.g.env, this.g.musicIn, { t, f: f * 2, dur: Math.max(0.15, dur * 0.5), g: g * 0.25, type: 'triangle', lp: 700 });
  }

  /** Short celebratory flourish in the current key. */
  stinger(big: boolean): void {
    const c = this.c;
    const t = c.currentTime + 0.06;
    const root = 60 + this.tonic;
    const degs = big ? [0, 4, 7, 11, 14, 18, 19, 23, 26, 31] : [0, 4, 7, 11, 14, 18, 19];
    degs.forEach((d, i) => bell(this.g.env, this.stingBus, t + i * (big ? 0.12 : 0.095), mtof(root + 12 + d), big ? 2.4 : 1.4, 0.13));
    const dur = big ? 4.2 : 2.2;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(big ? 0.1 : 0.07, t + 0.35);
    e.gain.setValueAtTime(big ? 0.1 : 0.07, t + dur * 0.55);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(e);
    e.connect(this.stingBus);
    const oscs: OscillatorNode[] = [];
    for (const d of [0, 4, 7, 11, 14]) {
      for (const det of [-6, 6]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(root + d);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.05);
        oscs.push(o);
      }
    }
    const last = oscs[oscs.length - 1];
    if (last) last.onended = () => { for (const n of [...oscs, lp, e]) { try { n.disconnect(); } catch { /* gone */ } } };
  }
}
