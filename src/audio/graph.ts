import type { Rng } from './rng';
import { drain, type Steps } from './slices';
import { impulseSteps, noiseSteps, type SynthEnv } from './synth';

/** The shared master chain: buses -> master -> compressor -> limiter -> soft clip -> out. */
export interface Graph {
  c: AudioContext;
  env: SynthEnv;
  master: GainNode;
  /** sfx voices connect here; band-limited (40 Hz .. 9 kHz) before the master */
  sfx: GainNode;
  /** the master's dynamics: gentle glue, then a fast limiter */
  glue: DynamicsCompressorNode;
  limiter: DynamicsCompressorNode;
  /** last-resort soft clip after the limiter (null where WaveShaper is unavailable) */
  clip: WaveShaperNode | null;
  /** reverb sends of sfx voices (tracks the sfx volume) */
  sfxWet: GainNode;
  /** music voices connect here (pre filter + duck) */
  musicIn: GainNode;
  musicFilter: BiquadFilterNode;
  musicDuck: GainNode;
  /** post duck: stingers connect here */
  musicBus: GainNode;
  ambIn: GainNode;
  ambDuck: GainNode;
  ambBus: GainNode;
  reverbIn: GainNode;
  analyser: AnalyserNode;
  /** ambience sits a little under music: base level of ambDuck */
  ambBase: number;
}

export function buildGraph(c: AudioContext, rng: Rng): Graph {
  return drain(buildGraphSteps(c, rng));
}

/** buildGraph as a generator: the noise and reverb buffers are filled in small chunks (see slices.ts). */
export function* buildGraphSteps(c: AudioContext, rng: Rng): Steps<Graph> {
  const white = yield* noiseSteps(c, rng, 3, 'white');
  const pink = yield* noiseSteps(c, rng, 6, 'pink');
  const impulse = yield* impulseSteps(c, rng, 1.9, 2.6);
  yield;
  const env: SynthEnv = { c, white, pink, rng };

  const master = c.createGain();
  master.gain.value = 0.8;
  const glue = c.createDynamicsCompressor();
  glue.threshold.value = -20;
  glue.knee.value = 14;
  glue.ratio.value = 3;
  glue.attack.value = 0.012;
  glue.release.value = 0.25;
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  const analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  master.connect(glue);
  glue.connect(limiter);
  // the compressor's 2 ms attack can let a transient through: a soft clip keeps the output inside +-1
  let clip: WaveShaperNode | null = null;
  try {
    clip = c.createWaveShaper();
    clip.curve = softClipCurve(1024);
    limiter.connect(clip);
    clip.connect(c.destination);
    clip.connect(analyser);
  } catch {
    clip = null;
    limiter.connect(c.destination);
    limiter.connect(analyser);
  }

  // sfx bus: trim sub rumble and fizz so stacked cues stay round
  const sfx = c.createGain();
  const sfxHp = c.createBiquadFilter();
  sfxHp.type = 'highpass';
  sfxHp.frequency.value = 40;
  sfxHp.Q.value = 0.5;
  const sfxLp = c.createBiquadFilter();
  sfxLp.type = 'lowpass';
  sfxLp.frequency.value = 9000;
  sfxLp.Q.value = 0.5;
  sfx.connect(sfxHp);
  sfxHp.connect(sfxLp);
  sfxLp.connect(master);
  const sfxWet = c.createGain();

  const musicIn = c.createGain();
  const musicFilter = c.createBiquadFilter();
  musicFilter.type = 'lowpass';
  musicFilter.frequency.value = 6000;
  musicFilter.Q.value = 0.5;
  const musicDuck = c.createGain();
  const musicBus = c.createGain();
  musicIn.connect(musicFilter);
  musicFilter.connect(musicDuck);
  musicDuck.connect(musicBus);
  musicBus.connect(master);

  const ambIn = c.createGain();
  const ambDuck = c.createGain();
  const ambBus = c.createGain();
  const ambBase = 0.85;
  ambDuck.gain.value = ambBase;
  ambIn.connect(ambDuck);
  ambDuck.connect(ambBus);
  ambBus.connect(master);

  // Shared reverb: sends from sfx and music.
  const reverbIn = c.createGain();
  const conv = c.createConvolver();
  conv.buffer = impulse;
  const reverbOut = c.createGain();
  reverbOut.gain.value = 0.55;
  reverbIn.connect(conv);
  conv.connect(reverbOut);
  reverbOut.connect(master);
  sfxWet.connect(reverbIn);
  const musicSend = c.createGain();
  musicSend.gain.value = 0.3;
  musicBus.connect(musicSend);
  musicSend.connect(reverbIn);

  return { c, env, master, sfx, glue, limiter, clip, sfxWet, musicIn, musicFilter, musicDuck, musicBus, ambIn, ambDuck, ambBus, reverbIn, analyser, ambBase };
}

/** Transfer curve: unity up to 0.8, then a tanh knee that never exceeds 1. */
export function softClipCurve(n: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  const knee = 0.8;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    out[i] = Math.sign(x) * y;
  }
  return out;
}

/** Smoothly move a param. */
export function ramp(p: AudioParam, v: number, c: AudioContext, tc = 0.2): void {
  p.setTargetAtTime(v, c.currentTime, tc);
}

/** Dip music and/or ambience, then let them recover. */
export function duck(g: Graph, depth: number, hold: number, release: number, ambToo = true): void {
  const t = g.c.currentTime;
  const dip = (p: AudioParam, base: number): void => {
    p.cancelScheduledValues(t);
    p.setTargetAtTime(base * (1 - depth), t, 0.04);
    p.setTargetAtTime(base, t + hold, release / 3);
  };
  dip(g.musicDuck.gain, 1);
  if (ambToo) dip(g.ambDuck.gain, g.ambBase);
}
