import type { Rng } from './rng';
import { makeImpulse, makeNoise, type SynthEnv } from './synth';

/** The shared master chain: buses -> master -> compressor -> limiter -> out. */
export interface Graph {
  c: AudioContext;
  env: SynthEnv;
  master: GainNode;
  sfx: GainNode;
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
  const white = makeNoise(c, rng, 3, 'white');
  const pink = makeNoise(c, rng, 6, 'pink');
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
  limiter.threshold.value = -4;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  const analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  master.connect(glue);
  glue.connect(limiter);
  limiter.connect(c.destination);
  limiter.connect(analyser);

  const sfx = c.createGain();
  sfx.connect(master);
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
  conv.buffer = makeImpulse(c, rng, 1.9, 2.6);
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

  return { c, env, master, sfx, sfxWet, musicIn, musicFilter, musicDuck, musicBus, ambIn, ambDuck, ambBus, reverbIn, analyser, ambBase };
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
