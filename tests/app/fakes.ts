// Test doubles shared by app and UI tests.
import type { AudioEngine, PlayOpts, SceneInfo, SoundCue, Volumes } from '../../src/audio';

export interface FakeAudio extends AudioEngine {
  played: { cue: SoundCue; opts?: PlayOpts }[];
  scenes: SceneInfo[];
  muted: boolean;
  volumes: Volumes;
  unlocked: number;
}

export function fakeAudio(): FakeAudio {
  const a: FakeAudio = {
    played: [], scenes: [], muted: false, unlocked: 0,
    volumes: { master: 1, music: 1, sfx: 1, ambience: 1 },
    async unlock() { a.unlocked++; },
    play(cue, opts) { a.played.push(opts ? { cue, opts } : { cue }); },
    setScene(s) { a.scenes.push(s); },
    setVolumes(v) { a.volumes = { ...a.volumes, ...v }; },
    getVolumes() { return a.volumes; },
    setMuted(m) { a.muted = m; },
    dispose() { /* nothing */ },
  };
  return a;
}

/** In-memory Storage with an optional byte quota. */
export class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  constructor(private quota = Infinity) {}
  get length(): number { return this.map.size; }
  clear(): void { this.map.clear(); }
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string): void { this.map.delete(k); }
  setItem(k: string, v: string): void {
    const used = [...this.map.entries()].filter(([key]) => key !== k).reduce((a, [key, val]) => a + key.length + val.length, 0);
    if (used + k.length + v.length > this.quota) throw new DOMException('quota', 'QuotaExceededError');
    this.map.set(k, v);
  }
}
