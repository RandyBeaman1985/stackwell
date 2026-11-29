import { describe, expect, it } from 'vitest';
import type { AppEvent } from '../../src/app/contract';
import { createApp } from '../../src/app/store';
import { SaveStore } from '../../src/app/saves';
import { createStubRenderer } from '../../src/app/stubRenderer';
import { SETTINGS_KEY } from '../../src/app/settings';
import { fakeAudio, MemoryStorage } from './fakes';

function setup(opts: { storage?: Storage | null; demo?: boolean } = {}) {
  const audio = fakeAudio();
  const storage = opts.storage === undefined ? new MemoryStorage() : opts.storage;
  let t = 1_700_000_000_000;
  const app = createApp({ audio, storage, demo: opts.demo ?? false, now: () => (t += 1000) });
  const log: AppEvent[] = [];
  for (const type of ['viewChanged', 'simReplaced', 'simEvents', 'command', 'toast', 'saved'] as const) app.on(type, (e) => log.push(e));
  return { app, audio, storage, log };
}

const startGame = (app: ReturnType<typeof setup>['app'], name = 'Test Tower') => app.newGame({ name, difficulty: 'standard', seed: 7 });

describe('view state', () => {
  it('starts on the title screen and merges patches', () => {
    const { app, log } = setup();
    expect(app.view.screen).toBe('title');
    app.setView({ overlay: 'mood' });
    expect(app.view.overlay).toBe('mood');
    expect(log.find((e) => e.type === 'viewChanged')).toMatchObject({ keys: ['overlay'] });
  });

  it('does not emit when nothing changed (deep equal objects too)', () => {
    const { app, log } = setup();
    app.setView({ hover: { floor: 1, x: 2 } });
    const n = log.length;
    app.setView({ hover: { floor: 1, x: 2 }, overlay: null });
    expect(log.length).toBe(n);
  });

  it('clears follow when the selection stops being a person', () => {
    const { app } = setup();
    startGame(app);
    app.setView({ selection: { kind: 'person', id: 3 }, follow: 3 });
    expect(app.view.follow).toBe(3);
    app.setView({ selection: { kind: 'room', id: 1 } });
    expect(app.view.follow).toBeNull();
  });

  it('plays a cue when speed or pause changes in game only', () => {
    const { app, audio } = setup();
    app.setView({ paused: true });
    expect(audio.played).toHaveLength(0);
    startGame(app);
    app.setView({ speed: 4 });
    expect(audio.played.map((p) => p.cue)).toContain('time.speedChange');
  });
});

describe('commands', () => {
  it('run emits command, plays a build cue and charges cash', () => {
    const { app, audio, log } = setup();
    startGame(app);
    const cash = app.sim.state.cash;
    const res = app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    expect(res.ok).toBe(true);
    expect(app.sim.state.cash).toBeLessThan(cash);
    expect(log.some((e) => e.type === 'command' && e.source === 'ui')).toBe(true);
    expect(audio.played.map((p) => p.cue)).toContain('build.place');
  });

  it('failed commands toast the sim text and play the invalid cue', () => {
    const { app, audio, log } = setup();
    startGame(app);
    const res = app.run({ type: 'placeRoom', kind: 'office_s', floor: 5, x: 50 }, 'canvas');
    expect(res.ok).toBe(false);
    const toast = log.find((e) => e.type === 'toast');
    expect(toast).toMatchObject({ severity: 'warn', text: res.text });
    expect(audio.played.map((p) => p.cue)).toContain('build.invalid');
  });

  it('undo and redo work and report failures', () => {
    const { app, log } = setup();
    startGame(app);
    expect(app.undo().ok).toBe(false);
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    expect(app.undo().ok).toBe(true);
    expect(app.sim.state.rooms).toHaveLength(0);
    expect(app.redo().ok).toBe(true);
    expect(app.sim.state.rooms).toHaveLength(1);
    expect(log.filter((e) => e.type === 'toast').length).toBeGreaterThan(0);
  });
});

describe('frame loop', () => {
  it('steps the sim at 30 ticks/s x speed and emits simEvents once per frame', () => {
    const { app, log } = setup();
    startGame(app);
    const t0 = app.sim.state.tick;
    for (let i = 0; i < 30; i++) app.frame(100); // 3 s at 1x = 90 ticks
    expect(app.sim.state.tick - t0).toBeGreaterThanOrEqual(88);
    expect(app.sim.state.tick - t0).toBeLessThanOrEqual(92);
    app.setView({ speed: 4 });
    const t1 = app.sim.state.tick;
    app.frame(100);
    expect(app.sim.state.tick - t1).toBe(12);
    expect(log.filter((e) => e.type === 'simEvents').length).toBeLessThanOrEqual(31);
  });

  it('does not advance while paused', () => {
    const { app } = setup();
    startGame(app);
    app.setView({ paused: true });
    const t = app.sim.state.tick;
    for (let i = 0; i < 20; i++) app.frame(100);
    expect(app.sim.state.tick).toBe(t);
  });

  it('survives a huge dt (background tab) without running away', () => {
    const { app } = setup();
    startGame(app);
    const t = app.sim.state.tick;
    app.frame(600_000);
    expect(app.sim.state.tick - t).toBeLessThanOrEqual(32);
  });

  it('feeds the renderer and ui each frame and pushes audio scenes', () => {
    const { app, audio } = setup();
    startGame(app);
    let r = 0, u = 0;
    const renderer = { ...createStubRenderer(), frame: () => { r++; } };
    app.attach({ renderer, ui: { frame: () => { u++; }, destroy() { /* */ } } });
    for (let i = 0; i < 10; i++) app.frame(50);
    expect(r).toBe(10);
    expect(u).toBe(10);
    expect(audio.scenes.length).toBeGreaterThan(0);
    expect(audio.scenes.at(-1)).toMatchObject({ paused: false, speed: 1 });
  });

  it('drains command events into the next frame', () => {
    const { app, log } = setup();
    startGame(app);
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    app.frame(16);
    const ev = log.filter((e) => e.type === 'simEvents').flatMap((e) => (e.type === 'simEvents' ? e.events : []));
    expect(ev.some((e) => e.type === 'roomBuilt')).toBe(true);
  });
});

describe('saving and loading', () => {
  it('saves to a slot and loads it back (paused), keeping the tower', () => {
    const { app, log } = setup();
    startGame(app, 'Saved Tower');
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    app.save('2');
    expect(log.some((e) => e.type === 'saved' && e.slot === '2')).toBe(true);
    const infos = app.listSaves();
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({ slot: '2', name: 'Saved Tower', charter: 1 });
    app.newGame({ name: 'Other', difficulty: 'tight', seed: 1 });
    expect(app.sim.state.rooms).toHaveLength(0);
    expect(app.load('2')).toBe(true);
    expect(app.sim.state.name).toBe('Saved Tower');
    expect(app.sim.state.rooms).toHaveLength(1);
    expect(app.view.paused).toBe(true);
    expect(app.view.screen).toBe('game');
  });

  it('emits simReplaced on new game and load', () => {
    const { app, log } = setup();
    startGame(app);
    app.save('1');
    app.load('1');
    expect(log.filter((e) => e.type === 'simReplaced')).toHaveLength(2);
  });

  it('does not save from the title screen', () => {
    const { app } = setup();
    app.save('1');
    expect(app.listSaves()).toHaveLength(0);
  });

  it('refuses a corrupt save with a toast and stays put', () => {
    const storage = new MemoryStorage();
    const { app, log } = setup({ storage });
    startGame(app, 'Stay Here');
    storage.setItem('stackwell.v1.data.1', '{"version":1,"name":');
    storage.setItem('stackwell.v1.meta.1', JSON.stringify({ name: 'x', savedAt: 1, clockLabel: '', charter: 1, population: 0 }));
    expect(app.load('1')).toBe(false);
    expect(app.sim.state.name).toBe('Stay Here');
    expect(log.find((e) => e.type === 'toast' && e.severity === 'bad')).toBeTruthy();
  });

  it('loading an empty slot fails politely', () => {
    const { app, log } = setup();
    startGame(app);
    expect(app.load('3')).toBe(false);
    expect(log.some((e) => e.type === 'toast' && e.severity === 'bad')).toBe(true);
  });

  it('handles a full browser storage: toast, keep the old save', () => {
    const storage = new MemoryStorage(400_000);
    const { app, log } = setup({ storage });
    startGame(app);
    app.save('1'); // a fresh tower is small enough
    const before = storage.getItem('stackwell.v1.data.1');
    expect(before).toBeTruthy();
    const tiny = new MemoryStorage(2000);
    const { app: app2, log: log2 } = setup({ storage: tiny });
    startGame(app2);
    app2.save('1');
    expect(log2.find((e) => e.type === 'toast' && e.severity === 'bad')?.type).toBe('toast');
    expect(app2.listSaves()).toHaveLength(0);
    expect(log.filter((e) => e.type === 'toast' && e.severity === 'bad')).toHaveLength(0);
  });

  it('works without any storage (private window)', () => {
    const { app, log } = setup({ storage: null });
    startGame(app);
    app.save('1');
    expect(log.find((e) => e.type === 'toast' && e.severity === 'bad')).toBeTruthy();
    expect(app.listSaves()).toEqual([]);
  });

  it('delete removes a slot', () => {
    const { app } = setup();
    startGame(app);
    app.save('1');
    app.deleteSave('1');
    expect(app.listSaves()).toHaveLength(0);
  });

  it('export then import reproduces the tower; garbage is rejected', () => {
    const { app, log } = setup();
    startGame(app, 'Exported');
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    const json = app.exportSave();
    app.newGame({ name: 'Blank', difficulty: 'relaxed', seed: 3 });
    expect(app.importSave(json)).toBe(true);
    expect(app.sim.state.name).toBe('Exported');
    expect(app.sim.state.rooms).toHaveLength(1);
    expect(app.importSave('definitely not json')).toBe(false);
    expect(app.importSave('{"version":99}')).toBe(false);
    expect(app.importSave('[]')).toBe(false);
    expect(app.sim.state.name).toBe('Exported');
    expect(log.filter((e) => e.type === 'toast' && e.severity === 'bad').length).toBe(3);
  });

  it('autosaves on the real-time interval from settings', () => {
    const { app } = setup();
    startGame(app);
    app.setSettings({ autosaveMinutes: 1 });
    for (let i = 0; i < 59; i++) app.frame(1000);
    expect(app.listSaves().find((s) => s.slot === 'auto')).toBeUndefined();
    for (let i = 0; i < 3; i++) app.frame(1000);
    expect(app.listSaves().find((s) => s.slot === 'auto')).toBeTruthy();
  });

  it('does not autosave when off, paused, or on the title screen', () => {
    const { app } = setup();
    app.frame(1000);
    app.setSettings({ autosaveMinutes: 0 });
    startGame(app);
    for (let i = 0; i < 400; i++) app.frame(1000);
    expect(app.listSaves()).toHaveLength(0);
    app.setSettings({ autosaveMinutes: 1 });
    app.setView({ paused: true });
    for (let i = 0; i < 400; i++) app.frame(1000);
    expect(app.listSaves()).toHaveLength(0);
  });

  it('quit to title autosaves the game first', () => {
    const { app } = setup();
    startGame(app, 'Quitter');
    app.quitToTitle();
    expect(app.view.screen).toBe('title');
    expect(app.listSaves().map((s) => s.slot)).toEqual(['auto']);
    expect(app.load('auto')).toBe(true);
    expect(app.sim.state.name).toBe('Quitter');
  });
});

describe('settings', () => {
  it('persist, clamp, and reach the audio engine', () => {
    const { app, audio, storage } = setup();
    app.setSettings({ uiScale: 3, muted: true, volumes: { master: 0.3, music: 0.5, sfx: 0.5, ambience: 0.5 } });
    expect(app.view.settings.uiScale).toBe(1.5);
    expect(audio.muted).toBe(true);
    expect(audio.volumes.master).toBe(0.3);
    const saved = JSON.parse((storage as MemoryStorage).getItem(SETTINGS_KEY)!);
    expect(saved.uiScale).toBe(1.5);
    // a new app on the same storage restores them
    const again = createApp({ audio: fakeAudio(), storage, demo: false });
    expect(again.view.settings.uiScale).toBe(1.5);
    expect(again.view.settings.muted).toBe(true);
  });

  it('a partial volumes patch keeps the other volumes', () => {
    const { app } = setup();
    app.setSettings({ volumes: { master: 0.1 } as never });
    expect(app.view.settings.volumes.master).toBe(0.1);
    expect(app.view.settings.volumes.music).toBe(0.5);
  });
});

describe('SaveStore', () => {
  it('reports latest and ignores damaged meta', () => {
    const st = new MemoryStorage();
    const s = new SaveStore(st);
    s.write('1', '{}', { name: 'a', clockLabel: 'x', charter: 1, population: 0, savedAt: 10 });
    s.write('2', '{}', { name: 'b', clockLabel: 'x', charter: 2, population: 5, savedAt: 20 });
    st.setItem('stackwell.v1.meta.3', 'garbage');
    expect(s.latest()?.slot).toBe('2');
    expect(s.list().map((i) => i.slot)).toEqual(['1', '2']);
    expect(() => s.write('9', '{}', { name: 'z', clockLabel: '', charter: 1, population: 0, savedAt: 1 })).toThrow(/slot/);
  });
});
