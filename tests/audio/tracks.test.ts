import { afterEach, describe, expect, it } from 'vitest';
import { createAudio, type DebugAudioEngine, type SceneInfo } from '../../src/audio';
import { trackFor, type TrackElement } from '../../src/audio/tracks';
import { fakeFactory, type FakeParam } from './fakeContext';

const scene = (o: Partial<SceneInfo> = {}): SceneInfo => ({
  period: 'midday', hour: 12, paused: false, speed: 1, population: 120, visiblePeople: 20,
  visibleBusyFood: 2, visibleFloorMid: 4, zoom: 0.7, incidentActive: false, screen: 'game', ...o,
});

class FakeEl implements TrackElement {
  src = '';
  loop = false;
  preload = '';
  currentTime = 0;
  duration = 150;
  paused = true;
  playCalls = 0;
  loads = 0;
  failWith: string | null = null;
  listeners = new Map<string, (() => void)[]>();
  canPlayType(): string { return 'probably'; }
  async play(): Promise<void> {
    this.playCalls++;
    if (this.failWith) { const e = new Error('x'); e.name = this.failWith; throw e; }
    this.paused = false;
  }
  pause(): void { this.paused = true; }
  load(): void { this.loads++; }
  removeAttribute(n: string): void { if (n === 'src') this.src = ''; }
  addEventListener(t: string, fn: () => void): void { this.listeners.set(t, [...(this.listeners.get(t) ?? []), fn]); }
  fire(t: string): void { for (const f of this.listeners.get(t) ?? []) f(); }
}

const made: DebugAudioEngine[] = [];
function make(initialFail: string | null = null) {
  const f = fakeFactory();
  const els: FakeEl[] = [];
  const e = createAudio(undefined, {
    contextFactory: f.make, seed: 7, autoUnlock: false,
    tracks: {
      urlFor: (n) => `music/${n}.m4a`,
      createElement: () => { const el = new FakeEl(); el.failWith = initialFail; els.push(el); return el; },
    },
  });
  made.push(e);
  /** advance audio time and let the player run; elements that are playing advance their clock */
  const step = async (secs: number): Promise<void> => {
    for (let i = 0; i < Math.round(secs / 0.5); i++) {
      f.ctx().currentTime += 0.5;
      for (const el of els) if (!el.paused && el.src) el.currentTime = (el.currentTime + 0.5) % el.duration;
      e.debug.pump();
      await Promise.resolve();
    }
  };
  return { e, f, els, step };
}
afterEach(() => { while (made.length) made.pop()?.dispose(); });

describe('trackFor', () => {
  it('maps screens and periods', () => {
    expect(trackFor('title', 'night')).toBe('title');
    expect(trackFor('game', 'morning')).toBe('morning');
    expect(trackFor('game', 'midday')).toBe('midday');
    expect(trackFor('game', 'afternoon')).toBe('midday');
    expect(trackFor('game', 'evening')).toBe('evening');
    expect(trackFor('game', 'night')).toBe('night');
  });
});

describe('recorded score', () => {
  it('creates no element before unlock, then streams the title track and mutes the synth', async () => {
    const { e, f, els, step } = make();
    e.setScene(scene({ screen: 'title', paused: true }));
    expect(els.length).toBe(0);
    await e.unlock();
    await step(1);
    expect(els.length).toBe(1);
    expect(els[0]!.src).toBe('music/title.m4a');
    expect(els[0]!.paused).toBe(false);
    expect(els[0]!.loop).toBe(true);
    expect(e.debug.tracks()?.leader).toBe('title');
    expect(e.debug.synthActive()).toBe(false);
    expect(e.debug.music()?.running).toBe(false);
    // routed into the music input
    const src = f.ctx().of('mediasrc')[0]!;
    expect(src.outputs.length).toBe(1);
  });

  it('follows the period, cross-fades, and switches once per change', async () => {
    const { e, els, step } = make();
    e.setScene(scene({ period: 'morning' }));
    await e.unlock();
    await step(5);
    expect(e.debug.tracks()?.leader).toBe('morning');
    e.setScene(scene({ period: 'midday' }));
    await step(1.5);
    expect(els.length).toBe(2);
    expect(e.debug.tracks()?.leader).toBe('midday');
    // both play during the cross-fade
    expect(e.debug.tracks()?.decks.length).toBe(2);
    await step(5);
    expect(e.debug.tracks()?.decks.map((d) => d.name)).toEqual(['midday']);
    // midday -> afternoon is the same recording: nothing new is opened
    e.setScene(scene({ period: 'afternoon' }));
    await step(2);
    expect(els.length).toBe(2);
    // repeated identical scenes never reopen anything
    for (let i = 0; i < 10; i++) e.setScene(scene({ period: 'afternoon' }));
    await step(2);
    expect(els.length).toBe(2);
    e.setScene(scene({ period: 'evening' }));
    await step(5);
    e.setScene(scene({ period: 'night' }));
    await step(5);
    expect(e.debug.tracks()?.leader).toBe('night');
    expect(els.length).toBe(4);
  });

  it('never changes playback rate with game speed', async () => {
    const { e, els, step } = make();
    e.setScene(scene({ speed: 4 }));
    await e.unlock();
    await step(2);
    expect((els[0] as unknown as { playbackRate?: number }).playbackRate).toBeUndefined();
  });

  it('dips to silence at the loop seam', async () => {
    const { e, f, els, step } = make();
    e.setScene(scene());
    await e.unlock();
    await step(5);
    const el = els[0]!;
    const seamGain = (): number => {
      const ctx = f.ctx();
      const src = ctx.of('mediasrc')[0]!;
      return (src.outputs[0]!.gain as FakeParam).value;
    };
    el.currentTime = 70;
    e.debug.pump();
    expect(seamGain()).toBe(1);
    el.currentTime = el.duration - 0.2;
    e.debug.pump();
    expect(seamGain()).toBeLessThan(0.2);
    el.currentTime = 0.1;
    e.debug.pump();
    expect(seamGain()).toBeLessThan(0.2);
  });

  it('falls back to the synth when the track errors, silently', async () => {
    const { e, els, step } = make();
    e.setScene(scene());
    await e.unlock();
    await step(1);
    expect(e.debug.synthActive()).toBe(false);
    els[0]!.fire('error');
    await step(1);
    expect(e.debug.tracks()?.failed).toEqual(['midday']);
    expect(e.debug.synthActive()).toBe(true);
    expect(e.debug.music()?.running).toBe(true);
    // a later period with a healthy track hands back to the recordings
    e.setScene(scene({ period: 'evening' }));
    await step(2);
    expect(e.debug.synthActive()).toBe(false);
    expect(e.debug.tracks()?.leader).toBe('evening');
  });

  it('falls back when play() is rejected for a non-autoplay reason, retries autoplay refusals', async () => {
    const a = make('NotAllowedError');
    a.e.setScene(scene());
    await a.e.unlock();
    await a.step(5);
    expect(a.els[0]!.playCalls).toBeGreaterThan(1);
    expect(a.e.debug.synthActive()).toBe(false); // still retrying
    a.els[0]!.failWith = 'NotSupportedError';
    await a.step(3);
    expect(a.e.debug.synthActive()).toBe(true);
  });

  it('a failing next track hands the score to the synth instead of leaving the old one looping', async () => {
    const { e, els, step } = make();
    e.setScene(scene({ period: 'morning' }));
    await e.unlock();
    await step(5);
    e.setScene(scene({ period: 'evening' }));
    await step(0.5);
    expect(els.length).toBe(2);
    els[1]!.fire('error');
    await step(1);
    expect(e.debug.synthActive()).toBe(true);
    expect(e.debug.tracks()?.leader).toBeNull();
  });

  it('keeps the synth when streaming is unavailable (no media element source)', async () => {
    const f = fakeFactory();
    const ctxMake = (): AudioContext => { const c = f.make(); (c as unknown as { createMediaElementSource?: unknown }).createMediaElementSource = undefined; return c; };
    const e = createAudio(undefined, { contextFactory: ctxMake, autoUnlock: false, tracks: { createElement: () => new FakeEl() } });
    made.push(e);
    await e.unlock();
    expect(e.debug.tracks()).toBeNull();
    expect(e.debug.synthActive()).toBe(true);
  });

  it('stops everything on dispose', async () => {
    const { e, els, step } = make();
    e.setScene(scene());
    await e.unlock();
    await step(1);
    e.dispose();
    expect(els[0]!.paused).toBe(true);
    expect(els[0]!.src).toBe('');
  });
});
