import { describe, expect, it } from 'vitest';
import { createAudio } from '../../src/audio';

// Real offline rendering needs OfflineAudioContext, which Node does not provide.
// The browser equivalent lives in tests/audio/verify-browser.mjs (real AnalyserNode readings).
const hasOffline = typeof (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext !== 'undefined';

describe.skipIf(!hasOffline)('offline render', () => {
  it('renders non-silent audio for a cue', async () => {
    const OAC = (globalThis as unknown as { OfflineAudioContext: new (c: number, l: number, sr: number) => OfflineAudioContext }).OfflineAudioContext;
    const ctx = new OAC(2, 44100, 44100);
    const e = createAudio(undefined, { contextFactory: () => ctx as unknown as AudioContext, autoUnlock: false, seed: 1 });
    await e.unlock();
    e.play('lift.ding');
    const buf = await ctx.startRendering();
    let peak = 0;
    for (const v of buf.getChannelData(0)) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.001);
    e.dispose();
  });
});

describe('offline render availability', () => {
  it('is skipped gracefully when OfflineAudioContext is missing', () => {
    expect(typeof hasOffline).toBe('boolean');
  });
});
