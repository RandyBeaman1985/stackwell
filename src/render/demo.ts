// Dev harness for the renderer: a real sim, a scripted tower, a fake App (plain view state, no-op audio).
// Query: ?scenario=mid|full|empty  &hour=14  &people=10000  &speed=1
import type { App, AppEvent, Settings, ViewState } from '../app/contract';
import type { AudioEngine } from '../audio';
import type { Command, CommandResult, RoomKind, SimEvent, SimWithEvents } from '../sim';
import { ROOM_DEFS, createSim } from '../sim';
import { fillFloor, fullTower } from '../../tests/sim/towers';
import { createRenderer } from './index';
import type { StackwellRenderer } from './index';

const q = new URLSearchParams(location.search);
const scenario = q.get('scenario') ?? 'mid';

function must(sim: SimWithEvents, cmd: Command): void {
  const r = sim.apply(cmd);
  if (!r.ok) console.warn('demo build failed', JSON.stringify(cmd), r.reason);
}

function buildMid(sim: SimWithEvents): void {
  for (let i = 0; i < 4; i++) must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: 50_000_000 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 });
  must(sim, { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: -1, top: 14, cars: 3 });
  must(sim, { type: 'placeShaft', kind: 'lift_local', x: 61, bottom: 0, top: 14, cars: 2 });
  must(sim, { type: 'placeShaft', kind: 'lift_express', x: 66, bottom: 0, top: 12, cars: 2 });
  fillFloor(sim, 0, ['cafe', 'shop', 'diner'], 30, 38);
  fillFloor(sim, 0, ['cafe', 'shop'], 75, 90);
  const kinds: Record<number, RoomKind[]> = { 1: ['office_s', 'office_l'], 2: ['apartment', 'hotel_room'], 3: ['office_l', 'office_s'], 4: ['hotel_room', 'hotel_suite'], 5: ['apartment', 'garden'], 6: ['gym', 'office_s'], 7: ['office_s'], 8: ['apartment'] };
  for (let f = 1; f <= 8; f++) {
    const span = f <= 5 ? [30, 90] : [34, 86];
    fillFloor(sim, f, kinds[f]!, span[0]!, span[1]!);
  }
  fillFloor(sim, 9, ['office_s', 'apartment'], 38, 80);
  fillFloor(sim, 10, ['penthouse'], 38, 60);
  must(sim, { type: 'placeRoom', kind: 'ramp', floor: -1, x: 30 });
  fillFloor(sim, -1, ['parking', 'waste'], 38, 70);
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
}

function buildFull(sim: SimWithEvents): void {
  fullTower(sim);
}

const listeners = new Map<string, Set<(e: never) => void>>();
const defaultSettings: Settings = {
  uiScale: 1, colorBlindMood: false, reducedMotion: false, showPeople: true, edgePan: false, autosaveMinutes: 0,
  volumes: { master: 1, music: 1, sfx: 1, ambience: 1 }, muted: false,
};

async function main(): Promise<void> {
  const sim = createSim({ seed: 7, difficulty: 'standard', name: 'Demo', debug: true });
  if (scenario === 'full') buildFull(sim);
  else if (scenario === 'mid') buildMid(sim);
  else must(sim, { type: 'cheat', cheat: 'money', amount: 50_000_000 });
  const warm = Number(q.get('warm') ?? (scenario === 'empty' ? 0 : 400));
  for (let i = 0; i < warm; i++) sim.step();
  const wantPeople = Number(q.get('people') ?? 0);
  if (wantPeople && sim.state.people.length < wantPeople) {
    for (let i = 0; i < 700; i++) {
      if (i % 20 === 0 && sim.state.people.length < wantPeople) must(sim, { type: 'cheat', cheat: 'crowd', amount: wantPeople - sim.state.people.length });
      sim.step();
    }
  }

  sim.drainEvents();
  let simNow = sim;
  const view: ViewState = {
    screen: 'game', tool: { kind: 'inspect' }, rentBrush: 'fair', overlay: null, speed: 1, paused: false, selection: null, follow: null,
    ghost: null, hover: null, hint: null, settings: { ...defaultSettings },
  };
  const eventsOut: SimEvent[] = [];
  const fake = {
    get sim() { return simNow; },
    get view() { return view; },
    audio: new Proxy({}, { get: () => () => undefined }) as unknown as AudioEngine,
    setView(p: Partial<ViewState>) { Object.assign(view, p); fake.emit({ type: 'viewChanged', keys: Object.keys(p) as (keyof ViewState)[] }); },
    setSettings(p: Partial<Settings>) { Object.assign(view.settings, p); fake.emit({ type: 'viewChanged', keys: ['settings'] }); },
    on<T extends AppEvent['type']>(type: T, fn: (e: Extract<AppEvent, { type: T }>) => void) {
      let s = listeners.get(type);
      if (!s) { s = new Set(); listeners.set(type, s); }
      s.add(fn as (e: never) => void);
      return () => { s!.delete(fn as (e: never) => void); };
    },
    emit(e: AppEvent) { for (const f of listeners.get(e.type) ?? []) (f as (e: AppEvent) => void)(e); },
    run(cmd: Command, source: 'canvas' | 'ui' | 'key'): CommandResult {
      const r = simNow.apply(cmd);
      fake.emit({ type: 'command', result: r, source });
      if (!r.ok) fake.emit({ type: 'toast', text: r.text, severity: 'warn' });
      return r;
    },
    undo() { return simNow.undo(); },
    redo() { return simNow.redo(); },
    newGame() { /* unused */ }, save() { /* unused */ }, load() { return false; }, listSaves() { return []; }, deleteSave() { /* unused */ },
    exportSave() { return simNow.serialize(); }, importSave() { return false; }, quitToTitle() { /* unused */ },
  } as unknown as App;

  const host = document.getElementById('stage')!;
  const renderer = (await createRenderer(fake, host)) as StackwellRenderer;
  const hourQ = q.get('hour');
  if (hourQ) renderer.debug.setTimeOfDay(Number(hourQ));
  if (q.get('overlay')) view.overlay = q.get('overlay') as ViewState['overlay'];
  const wq = q.get('weather');
  if (wq) renderer.debug.setWeather(wq as 'clear' | 'cloudy' | 'rain' | 'storm');
  if (q.get('lantern') === '1') renderer.debug.setLantern(true);
  if (q.get('commissions')) for (const c of ['lobbyMural', 'atriumFountain', 'lightSculpture', 'skyTelescope'] as const) if (q.get('commissions') === 'all' || q.get('commissions')!.split(',').includes(c)) sim.state.commissions.push(c);
  if (q.get('refit') === '1') {
    sim.state.rooms.forEach((r, i) => { if (i % 3 === 0) r.tier = 1 + (i % 3 === 0 ? (i >> 1) % 3 : 0); });
    sim.state.shafts.forEach((sh, i) => { sh.drive = i % 4; sh.cabin = (i + 1) % 4; });
  }
  if (q.get('guide')) (view as unknown as { guide: unknown }).guide = { floor: 1, x: 40, w: 8, h: 1, label: 'Build an office here' };
  if (q.get('reduced') === '1') view.settings.reducedMotion = true;

  let acc = 0;
  let last = performance.now();
  let speed = Number(q.get('speed') ?? 1);
  let paused = q.get('paused') === '1';
  const hud = document.getElementById('hud')!;
  let hudT = 0;
  const loop = (): void => {
    const now = performance.now();
    const dt = Math.min(100, now - last);
    last = now;
    if (!paused) {
      acc += (dt / 1000) * 30 * speed;
      let n = 0;
      while (acc >= 1 && n < 12) {
        acc -= 1;
        n++;
        eventsOut.push(...simNow.step());
        if (wantPeople && simNow.state.tick % 30 === 0 && simNow.state.people.length < wantPeople) simNow.apply({ type: 'cheat', cheat: 'crowd', amount: wantPeople - simNow.state.people.length });
      }
      if (acc > 1) acc = 0;
    }
    eventsOut.push(...simNow.drainEvents());
    if (eventsOut.length) { fake.emit({ type: 'simEvents', events: eventsOut.splice(0) }); }
    renderer.frame(dt, paused ? 0 : acc);
    if (now - hudT > 500) {
      hudT = now;
      const st = renderer.debug.stats();
      hud.textContent = `${simNow.query.clock().label}  people ${st.people.total} drawn ${st.people.drawn} (${st.people.lod})  avg ${st.avgMs.toFixed(2)}ms p95 ${st.p95Ms.toFixed(2)}  zoom ${st.zoom.toFixed(2)}`;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  Object.assign(window, {
    __demo: {
      app: fake, sim: simNow, renderer,
      setSpeed(s: number) { speed = s; },
      pause(p: boolean) { paused = p; },
      stepN(n: number) { for (let i = 0; i < n; i++) eventsOut.push(...simNow.step()); },
      replaceSim() {
        simNow = createSim({ seed: 9, difficulty: 'standard', name: 'Second', debug: true });
        must(simNow, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
        must(simNow, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 20 });
        fake.emit({ type: 'simReplaced' });
      },
    },
  });
  window.addEventListener('error', (e) => console.error('window error', e.message));
}

void main();
