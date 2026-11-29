import { describe, expect, it } from 'vitest';
import { CachedSaveStore, canGzip, gunzipBytes, gzipText, SaveStore, SLOTS } from '../../src/app/saves';
import type { PayloadRow, SaveKV, SlotMeta } from '../../src/app/saves';
import { coverCrop } from '../../src/app/thumb';
import { createApp } from '../../src/app/store';
import { createStubRenderer } from '../../src/app/stubRenderer';
import { fakeAudio, MemoryStorage } from './fakes';

type Row = { meta: SlotMeta & { slot: string }; payload: PayloadRow };

/** An in-memory stand-in for IndexedDB, with switchable failures and a latency so ordering bugs show up. */
class FakeKV implements SaveKV {
  rows = new Map<string, Row>();
  failPut: Error | null = null;
  puts = 0;
  async getMetas() { return [...this.rows.values()].map((r) => ({ ...r.meta })); }
  async getData(slot: string) { return this.rows.get(slot)?.payload ?? null; }
  async put(slot: string, meta: SlotMeta & { slot: string }, payload: PayloadRow) {
    await new Promise((r) => setTimeout(r, 2));
    if (this.failPut) throw this.failPut;
    this.puts++;
    this.rows.set(slot, { meta: { ...meta }, payload });
  }
  async putMeta(slot: string, meta: SlotMeta & { slot: string }) { const r = this.rows.get(slot); if (r) r.meta = { ...meta }; }
  async remove(slot: string) { this.rows.delete(slot); }
}

const info = (n: number, extra: Partial<SlotMeta> = {}): SlotMeta => ({ name: `T${n}`, clockLabel: 'Week 1', charter: 1, population: n, savedAt: 1000 + n, ...extra });
const big = (n = 400_000): string => JSON.stringify({ rooms: Array.from({ length: n / 20 }, (_, i) => ({ id: i, kind: 'office_s', x: i % 100, name: 'Studio' })) });

describe('gzip', () => {
  it('round-trips text and really shrinks a repetitive save', async () => {
    expect(canGzip()).toBe(true);
    const text = big();
    const z = await gzipText(text);
    expect(z.byteLength).toBeLessThan(text.length / 10);
    expect(await gunzipBytes(z)).toBe(text);
  });
});

describe('CachedSaveStore (IndexedDB layer)', () => {
  it('is readable synchronously once ready, and the write is persisted compressed in the background', async () => {
    const kv = new FakeKV();
    const store = new CachedSaveStore(async () => kv, null);
    await store.ready;
    const data = big();
    const res = store.write('2', data, info(2));
    expect(res).not.toBe(true); // background write
    expect(store.read('2')).toBe(data); // visible at once, before it is persisted
    expect(store.list().map((i) => i.slot)).toEqual(['2']);
    expect(await res).toEqual({ ok: true });
    const row = kv.rows.get('2')!;
    expect(row.payload.enc).toBe('gzip');
    expect((row.payload.data as Uint8Array).byteLength).toBeLessThan(data.length / 10);
    expect(row.meta.bytes).toBe((row.payload.data as Uint8Array).byteLength);
  });

  it('a second store over the same database loads every slot back (the boot cache)', async () => {
    const kv = new FakeKV();
    const a = new CachedSaveStore(async () => kv, null);
    await a.ready;
    await a.write('1', big(1000), info(1));
    await a.write('auto', big(2000), info(2));
    const b = new CachedSaveStore(async () => kv, null);
    expect(() => b.read('1')).toThrow(); // not ready yet: nothing is cached
    await b.ready;
    expect(b.read('1')).toBe(big(1000));
    expect(b.read('auto')).toBe(big(2000));
    expect(b.latest()?.slot).toBe('auto');
  });

  it('keeps writes in order: the last write of a slot wins even if an earlier one is slower', async () => {
    const kv = new FakeKV();
    const s = new CachedSaveStore(async () => kv, null);
    await s.ready;
    s.write('1', 'first', info(1));
    s.write('1', 'second', info(5));
    await s.flush();
    const t = new CachedSaveStore(async () => kv, null);
    await t.ready;
    expect(t.read('1')).toBe('second');
  });

  it('reports a failed background write instead of losing it silently, and keeps the cached save', async () => {
    const kv = new FakeKV();
    const seen: string[] = [];
    const s = new CachedSaveStore(async () => kv, null, { onSettled: (slot, r) => seen.push(`${slot}:${r.ok ? 'ok' : r.text}`) });
    await s.ready;
    kv.failPut = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    const r = (await s.write('3', 'x', info(3))) as { ok: boolean };
    expect(r.ok).toBe(false);
    expect(seen[0]).toMatch(/^3:Browser storage is full/);
    expect(s.read('3')).toBe('x');
  });

  it('migrates v1 localStorage saves into the database, then removes them', async () => {
    const kv = new FakeKV();
    const ls = new MemoryStorage();
    const old = new SaveStore(ls);
    old.write('1', big(5000), info(1, { thumb: undefined }));
    old.write('auto', '{"v":1}', info(3));
    const s = new CachedSaveStore(async () => kv, ls);
    await s.ready;
    expect(s.read('1')).toBe(big(5000));
    expect(s.list().map((i) => i.slot).sort()).toEqual(['1', 'auto']);
    expect(kv.rows.get('1')?.payload.enc).toBe('gzip');
    expect(ls.getItem('stackwell.v1.data.1')).toBeNull();
    expect(ls.getItem('stackwell.v1.meta.auto')).toBeNull();
  });

  it('prefers the newer copy when both stores have a slot, and keeps legacy keys it could not move', async () => {
    const kv = new FakeKV();
    const seed = new CachedSaveStore(async () => kv, null);
    await seed.ready;
    await seed.write('1', 'db-copy', info(1)); // savedAt 1001
    const ls = new MemoryStorage();
    new SaveStore(ls).write('1', 'newer-parked-copy', info(9)); // savedAt 1009, e.g. parked by dumpPending at page exit
    const s = new CachedSaveStore(async () => kv, ls);
    await s.ready;
    expect(s.read('1')).toBe('newer-parked-copy');
    await s.flush();
    expect(ls.getItem('stackwell.v1.data.1')).toBeNull();
    // and a database that will not open falls back to localStorage without losing anything
    const ls2 = new MemoryStorage();
    new SaveStore(ls2).write('2', 'only-here', info(2));
    const f = new CachedSaveStore(async () => { throw new Error('no idb'); }, ls2);
    await f.ready;
    expect(f.fallbackReason).toBe('no idb');
    expect(f.read('2')).toBe('only-here');
    expect(ls2.getItem('stackwell.v1.data.2')).toBe('only-here');
    await f.write('3', 'written-to-fallback', info(3));
    expect(ls2.getItem('stackwell.v1.data.3')).toBe('written-to-fallback');
  });

  it('marks a slot damaged (and refuses to load it) when its payload cannot be decoded', async () => {
    const kv = new FakeKV();
    kv.rows.set('2', { meta: { slot: '2', ...info(2) }, payload: { enc: 'gzip', data: new Uint8Array([1, 2, 3, 4]) } });
    const s = new CachedSaveStore(async () => kv, null);
    await s.ready;
    expect(s.info('2')?.damaged).toBe(true);
    expect(() => s.read('2')).toThrow(/damaged/);
  });

  it('delete removes the slot from the cache and the database; thumbnails attach only to the save they belong to', async () => {
    const kv = new FakeKV();
    const s = new CachedSaveStore(async () => kv, null);
    await s.ready;
    await s.write('1', 'x', info(1));
    s.setThumb('1', 9999, 'data:image/jpeg;base64,stale'); // wrong savedAt: ignored
    expect(s.info('1')?.thumb).toBeUndefined();
    s.setThumb('1', info(1).savedAt, 'data:image/jpeg;base64,AAA');
    await s.flush();
    expect(kv.rows.get('1')?.meta.thumb).toBe('data:image/jpeg;base64,AAA');
    s.delete('1');
    await s.flush();
    expect(kv.rows.has('1')).toBe(false);
    expect(s.list()).toEqual([]);
  });

  it('dumpPending parks an unfinished write in localStorage for the next boot', async () => {
    const kv = new FakeKV();
    const ls = new MemoryStorage();
    const s = new CachedSaveStore(async () => kv, ls);
    await s.ready;
    s.write('2', 'pending-data', info(2));
    s.dumpPending();
    expect(ls.getItem('stackwell.v1.data.2')).toBe('pending-data');
    await s.flush();
  });

  it('knows the four slots', () => { expect([...SLOTS]).toEqual(['auto', '1', '2', '3']); });
});

describe('the app with the cached store', () => {
  it('awaits the cache, saves in the background, and loads synchronously from memory', async () => {
    const kv = new FakeKV();
    const app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), saveKV: async () => kv, demo: false });
    await app.ready;
    app.newGame({ name: 'Cached', difficulty: 'relaxed', seed: 3 });
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }, 'ui');
    const toasts: string[] = [];
    app.on('toast', (e) => toasts.push(e.text));
    app.save('1');
    expect(app.listSaves()).toHaveLength(1); // cache updated at once
    expect(toasts).toEqual([]); // "Saved" is only said once it is really stored
    await app.flushSaves();
    expect(toasts).toContain('Saved to slot 1.');
    expect(kv.rows.get('1')?.payload.enc).toBe('gzip');
    app.newGame({ name: 'Other', difficulty: 'tight', seed: 1 });
    expect(app.load('1')).toBe(true);
    expect(app.sim.state.name).toBe('Cached');
  });

  it('says so when a background save fails', async () => {
    const kv = new FakeKV();
    const app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), saveKV: async () => kv, demo: false });
    await app.ready;
    app.newGame({ name: 'Full', difficulty: 'relaxed', seed: 3 });
    kv.failPut = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    const sev: string[] = [];
    app.on('toast', (e) => sev.push(`${e.severity}:${e.text}`));
    app.save('2');
    await app.flushSaves();
    expect(sev.some((t) => t.startsWith('bad:Browser storage is full'))).toBe(true);
  });

  it('notes when a loaded save came from an older version', async () => {
    const app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), demo: false });
    app.newGame({ name: 'Old', difficulty: 'relaxed', seed: 3 });
    const raw = JSON.parse(app.exportSave()) as Record<string, unknown>;
    raw['version'] = 1;
    delete raw['commissions'];
    const ch = raw['charter'] as Record<string, unknown>;
    delete ch['festivalGrade']; delete ch['festivalTries'];
    const toasts: string[] = [];
    app.on('toast', (e) => toasts.push(e.text));
    expect(app.importSave(JSON.stringify(raw))).toBe(true);
    expect(toasts.join(' ')).toMatch(/older version \(v1\) and has been upgraded to v2/);
    toasts.length = 0;
    expect(app.importSave(app.exportSave())).toBe(true);
    expect(toasts.join(' ')).not.toMatch(/upgraded/);
  });

  it('screenshots become thumbnails only when there is something to shrink', () => {
    expect(coverCrop(1280, 720)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 });
    expect(coverCrop(1000, 1000)).toEqual({ sx: 0, sy: 219, sw: 1000, sh: 563 });
    expect(coverCrop(2000, 500)).toEqual({ sx: 556, sy: 0, sw: 889, sh: 500 });
    expect(createStubRenderer().screenshot()).toBe('');
  });
});
