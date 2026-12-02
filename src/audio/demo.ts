import { ALL_CUES, createAudio, type DebugAudioEngine, type SceneInfo, type Volumes } from './index';

const engine: DebugAudioEngine = createAudio();
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const scene: SceneInfo = {
  period: 'midday', hour: 12, paused: false, speed: 1, population: 150, visiblePeople: 20,
  visibleBusyFood: 1, visibleFloorMid: 3, zoom: 0.7, incidentActive: false,
};

function periodFor(h: number): SceneInfo['period'] {
  if (h < 5.5 || h >= 21) return 'night';
  if (h < 10) return 'morning';
  if (h < 14) return 'midday';
  if (h < 18) return 'afternoon';
  return 'evening';
}

function push(): void { engine.setScene({ ...scene }); }

function slider(parent: HTMLElement, name: string, min: number, max: number, step: number, value: number, on: (v: number) => void): HTMLInputElement {
  const l = document.createElement('label');
  const span = document.createElement('span');
  span.textContent = name;
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), id: `s-${name.replace(/\W+/g, '-')}` });
  const out = document.createElement('output');
  out.textContent = String(value);
  input.addEventListener('input', () => { out.textContent = input.value; on(Number(input.value)); });
  l.append(span, input, out);
  parent.append(l);
  return input;
}

function check(parent: HTMLElement, name: string, value: boolean, on: (v: boolean) => void): void {
  const l = document.createElement('label');
  l.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = value;
  input.id = `c-${name.replace(/\W+/g, '-')}`;
  input.addEventListener('change', () => on(input.checked));
  l.append(input, document.createTextNode(name));
  parent.append(l);
}

const vols = engine.getVolumes();
for (const k of ['master', 'music', 'sfx', 'ambience'] as const) {
  slider($('volumes'), k, 0, 1, 0.01, vols[k], (v) => engine.setVolumes({ [k]: v } as Partial<Volumes>));
}

const sc = $('scene');
const hourInput = slider(sc, 'hour', 0, 24, 0.25, scene.hour, (v) => { scene.hour = v; scene.period = periodFor(v); push(); });
slider(sc, 'population', 0, 800, 10, scene.population, (v) => { scene.population = v; push(); });
slider(sc, 'visiblePeople', 0, 80, 1, scene.visiblePeople, (v) => { scene.visiblePeople = v; push(); });
slider(sc, 'visibleBusyFood', 0, 6, 1, scene.visibleBusyFood, (v) => { scene.visibleBusyFood = v; push(); });
slider(sc, 'floor', 0, 60, 1, scene.visibleFloorMid, (v) => { scene.visibleFloorMid = v; push(); });
slider(sc, 'zoom', 0, 1, 0.05, scene.zoom, (v) => { scene.zoom = v; push(); });
slider(sc, 'speed (1,2,4)', 1, 4, 1, 1, (v) => { scene.speed = v >= 4 ? 4 : v >= 2 ? 2 : 1; push(); });
check(sc, 'incident active', false, (v) => { scene.incidentActive = v; push(); });
check(sc, 'paused', false, (v) => { scene.paused = v; push(); });
check(sc, 'run the clock (1 game hour / 2 s)', false, (v) => {
  if (clock) { clearInterval(clock); clock = null; }
  if (v) clock = setInterval(() => {
    scene.hour = (scene.hour + 0.25) % 24;
    scene.period = periodFor(scene.hour);
    hourInput.value = String(scene.hour);
    (hourInput.nextElementSibling as HTMLOutputElement).textContent = String(scene.hour);
    push();
  }, 500);
});
let clock: ReturnType<typeof setInterval> | null = null;

const cues = $('cues');
for (const cue of ALL_CUES) {
  const b = document.createElement('button');
  b.textContent = cue;
  b.dataset.cue = cue;
  // force: audition every cue on demand (the game itself is governed by governor.ts)
  b.addEventListener('click', () => engine.play(cue, { pan: (Math.random() - 0.5) * 0.4, force: true }));
  cues.append(b);
}

let muted = false;
$('mute').addEventListener('click', () => { muted = !muted; engine.setMuted(muted); $('mute').textContent = muted ? 'Unmute' : 'Mute'; });
$('start').addEventListener('click', async () => {
  await engine.unlock();
  push();
  $('state').textContent = engine.debug.context?.state ?? 'unavailable';
});

push();

// Debug hook for automated verification and for peeking at levels.
const buf = new Float32Array(2048);
function rms(): number {
  const a = engine.debug.analyser;
  if (!a) return 0;
  a.getFloatTimeDomainData(buf);
  let s = 0;
  for (const v of buf) s += v * v;
  return Math.sqrt(s / buf.length);
}
function peak(): number {
  const a = engine.debug.analyser;
  if (!a) return 0;
  a.getFloatTimeDomainData(buf);
  let p = 0;
  for (const v of buf) p = Math.max(p, Math.abs(v));
  return p;
}
(window as unknown as { __audio: unknown }).__audio = { engine, rms, peak, scene, push };

const meter = $('meter');
const musicLabel = $('music');
function frame(): void {
  meter.style.width = `${Math.min(100, rms() * 400)}%`;
  const m = engine.debug.music();
  const t = engine.debug.tracks();
  if (t && !engine.debug.synthActive()) musicLabel.textContent = `music: recording ${t.leader ?? t.desired ?? '-'}${t.failed.length ? ` (failed: ${t.failed.join(', ')})` : ''}`;
  else if (m) musicLabel.textContent = `music: synth ${m.mood} / ${m.progression} / bar ${m.bar} / ${m.bpm.toFixed(0)} bpm`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
