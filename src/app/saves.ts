// Save slots: 3 manual slots plus 'auto'.
//
// Two stores share one interface (`SaveStoreLike`):
//   SaveStore        localStorage, uncompressed, fully synchronous. The fallback when IndexedDB is unavailable
//                    (private windows, blocked site data) and what unit tests use. Keys are versioned and the
//                    meta is kept apart from the (large) payload so listing never parses a whole save.
//   CachedSaveStore  IndexedDB + gzip. A late-game tower can be ~5 MB of JSON, which blows the ~5 MB localStorage
//                    quota with 4 slots, so saves live in IndexedDB, compressed with CompressionStream when the
//                    browser has it. Because `App.save/load` are synchronous, this store keeps every slot's
//                    (decompressed) text in memory: `read` is a Map lookup, `write` updates the Map at once and
//                    persists in the background, in order. The app awaits `ready` before the title screen shows.
//                    A tiny `meta` object store (name, clock, charter, population, thumbnail) is what the load
//                    dialog reads; the payload lives in a separate `data` store.
import { SaveError } from '../sim';
import type { SaveSlotInfo } from './contract';

export const SAVE_PREFIX = 'stackwell.v1.';
export const SLOTS = ['auto', '1', '2', '3'] as const;
export const isSlot = (s: string): boolean => (SLOTS as readonly string[]).includes(s);

export type SlotMeta = Omit<SaveSlotInfo, 'slot'>;

/** What `write` reports. `true` = stored synchronously; otherwise a promise for the background write. */
export type WriteResult = true | Promise<{ ok: true } | { ok: false; text: string }>;

export interface SaveStoreLike {
  readonly available: boolean;
  /** resolves once every slot is readable from memory (immediately for the sync store) */
  readonly ready: Promise<void>;
  write(slot: string, data: string, info: SlotMeta): WriteResult;
  setThumb(slot: string, savedAt: number, thumb: string): void;
  read(slot: string): string;
  delete(slot: string): void;
  info(slot: string): SaveSlotInfo | null;
  list(): SaveSlotInfo[];
  latest(): SaveSlotInfo | null;
  /** resolves when every queued background write has finished */
  flush(): Promise<void>;
  /** page is going away: park unfinished writes in localStorage so the next boot can pick them up */
  dumpPending(): void;
}

// ───────────────────────────── localStorage store ─────────────────────────────

const metaKey = (slot: string): string => `${SAVE_PREFIX}meta.${slot}`;
const dataKey = (slot: string): string => `${SAVE_PREFIX}data.${slot}`;

function parseMeta(slot: string, text: string | null): SaveSlotInfo | null {
  if (!text) return null;
  try {
    const m = JSON.parse(text) as Partial<SaveSlotInfo> & { v?: number };
    if (!m || typeof m.name !== 'string' || typeof m.savedAt !== 'number') return null;
    return {
      slot, name: m.name, clockLabel: String(m.clockLabel ?? ''), charter: Number(m.charter) || 1,
      population: Number(m.population) || 0, savedAt: m.savedAt,
      ...(typeof m.thumb === 'string' ? { thumb: m.thumb } : {}),
      ...(typeof m.bytes === 'number' ? { bytes: m.bytes } : {}),
    };
  } catch {
    return null;
  }
}

const isQuota = (e: unknown): boolean => {
  const x = e as { name?: string; code?: number } | null;
  return !!x && (x.name === 'QuotaExceededError' || x.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x.code === 22);
};
const QUOTA_TEXT = 'Browser storage is full, so this save did not fit. Delete an old save or export the tower to a file.';

export class SaveStore implements SaveStoreLike {
  readonly ready: Promise<void> = Promise.resolve();
  constructor(private storage: Storage | null) {}

  get available(): boolean { return this.storage !== null; }

  write(slot: string, data: string, info: SlotMeta): true {
    if (!isSlot(slot)) throw new SaveError(`Unknown save slot “${slot}”.`);
    const st = this.need();
    const meta = JSON.stringify({ v: 1, ...info, bytes: data.length });
    // Keep the old save if the new data does not fit: write data first, only then meta.
    const prevData = st.getItem(dataKey(slot));
    try {
      st.setItem(dataKey(slot), data);
      st.setItem(metaKey(slot), meta);
    } catch (e) {
      try { if (prevData !== null) st.setItem(dataKey(slot), prevData); } catch { /* nothing more to do */ }
      throw new SaveError(isQuota(e) ? QUOTA_TEXT : 'Could not write the save to browser storage.');
    }
    return true;
  }

  setThumb(slot: string, savedAt: number, thumb: string): void {
    const st = this.storage;
    if (!st) return;
    try {
      const cur = this.info(slot);
      if (!cur || cur.savedAt !== savedAt) return;
      st.setItem(metaKey(slot), JSON.stringify({ v: 1, ...cur, slot: undefined, thumb }));
    } catch { /* the thumbnail is a nicety; a full quota just means no picture */ }
  }

  read(slot: string): string {
    const st = this.need();
    const text = st.getItem(dataKey(slot));
    if (!text) throw new SaveError('That slot is empty.');
    return text;
  }

  delete(slot: string): void {
    const st = this.storage;
    if (!st) return;
    try { st.removeItem(dataKey(slot)); st.removeItem(metaKey(slot)); } catch { /* ignore */ }
  }

  info(slot: string): SaveSlotInfo | null {
    const st = this.storage;
    if (!st) return null;
    try { return parseMeta(slot, st.getItem(metaKey(slot))); } catch { return null; }
  }

  list(): SaveSlotInfo[] {
    const out: SaveSlotInfo[] = [];
    for (const s of SLOTS) {
      const i = this.info(s);
      if (i) out.push(i);
    }
    return out;
  }

  /** Newest save of any slot. */
  latest(): SaveSlotInfo | null {
    const all = this.list();
    all.sort((a, b) => b.savedAt - a.savedAt);
    return all[0] ?? null;
  }

  flush(): Promise<void> { return Promise.resolve(); }
  dumpPending(): void { /* every write is already in localStorage */ }

  private need(): Storage {
    if (!this.storage) throw new SaveError('Browser storage is not available, so saving is off. Use Export to keep a copy.');
    return this.storage;
  }
}

// ───────────────────────────── compression ─────────────────────────────

export const canGzip = (): boolean => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined' && typeof Response !== 'undefined' && typeof Blob !== 'undefined';

export async function gzipText(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzipBytes(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

// ───────────────────────────── key-value layer (IndexedDB in the browser) ─────────────────────────────

export interface PayloadRow { enc: 'gzip' | 'raw'; data: Uint8Array | ArrayBuffer | string }

/** The little storage interface the cached store needs; IndexedDB implements it, tests use a Map. */
export interface SaveKV {
  getMetas(): Promise<(SlotMeta & { slot: string })[]>;
  getData(slot: string): Promise<PayloadRow | null>;
  /** data and meta in one atomic write */
  put(slot: string, meta: SlotMeta & { slot: string }, payload: PayloadRow): Promise<void>;
  putMeta(slot: string, meta: SlotMeta & { slot: string }): Promise<void>;
  remove(slot: string): Promise<void>;
}

const DB_NAME = 'stackwell-saves';

const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error ?? new Error('IndexedDB request failed')); });
const txDone = (tx: IDBTransaction): Promise<void> => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error ?? new Error('IndexedDB transaction failed'));
  tx.onabort = () => rej(tx.error ?? new Error('IndexedDB transaction aborted'));
});

/** Open the real IndexedDB (rejects after a few seconds if the browser never answers). */
export function openIdbKV(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): Promise<SaveKV> {
  return new Promise((resolve, reject) => {
    if (!factory) { reject(new Error('IndexedDB is not available')); return; }
    const timer = setTimeout(() => reject(new Error('IndexedDB did not open')), 5000);
    let open: IDBOpenDBRequest;
    try { open = factory.open(DB_NAME, 1); } catch (e) { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); return; }
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'slot' });
      if (!db.objectStoreNames.contains('data')) db.createObjectStore('data', { keyPath: 'slot' });
    };
    open.onerror = () => { clearTimeout(timer); reject(open.error ?? new Error('IndexedDB open failed')); };
    open.onblocked = () => { clearTimeout(timer); reject(new Error('IndexedDB is blocked')); };
    open.onsuccess = () => {
      clearTimeout(timer);
      const db = open.result;
      resolve({
        async getMetas() { return req(db.transaction('meta').objectStore('meta').getAll()) as Promise<(SlotMeta & { slot: string })[]>; },
        async getData(slot) {
          const row = (await req(db.transaction('data').objectStore('data').get(slot))) as ({ slot: string } & PayloadRow) | undefined;
          return row ? { enc: row.enc, data: row.data } : null;
        },
        async put(slot, meta, payload) {
          const tx = db.transaction(['meta', 'data'], 'readwrite');
          tx.objectStore('data').put({ slot, ...payload });
          tx.objectStore('meta').put(meta);
          await txDone(tx);
        },
        async putMeta(_slot, meta) {
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put(meta);
          await txDone(tx);
        },
        async remove(slot) {
          const tx = db.transaction(['meta', 'data'], 'readwrite');
          tx.objectStore('meta').delete(slot);
          tx.objectStore('data').delete(slot);
          await txDone(tx);
        },
      });
    };
  });
}

// ───────────────────────────── cached IndexedDB store ─────────────────────────────

interface Entry { info: SaveSlotInfo; data: string | null }

export interface CachedHooks {
  /** a background write finished (ok) or failed (text) */
  onSettled?(slot: string, result: { ok: true } | { ok: false; text: string }): void;
}

export class CachedSaveStore implements SaveStoreLike {
  readonly ready: Promise<void>;
  private cache = new Map<string, Entry>();
  private kv: SaveKV | null = null;
  private chain: Promise<void> = Promise.resolve();
  private pending = new Map<string, string>(); // slot -> data not yet persisted
  /** why IndexedDB is not in use, if so (then everything falls back to localStorage) */
  fallbackReason: string | null = null;

  constructor(private openKV: () => Promise<SaveKV>, private legacy: Storage | null, private hooks: CachedHooks = {}) {
    this.ready = this.init();
  }

  get available(): boolean { return this.kv !== null || this.legacy !== null; }

  private async init(): Promise<void> {
    try {
      this.kv = await this.openKV();
    } catch (e) {
      this.kv = null;
      this.fallbackReason = e instanceof Error ? e.message : String(e);
    }
    if (this.kv) {
      try {
        const metas = await this.kv.getMetas();
        await Promise.all(metas.filter((m) => isSlot(m.slot)).map(async (m) => {
          const { slot, ...rest } = m;
          const info: SaveSlotInfo = { slot, ...rest };
          const entry: Entry = { info, data: null };
          this.cache.set(slot, entry);
          try {
            const row = await this.kv!.getData(slot);
            entry.data = row ? await decodePayload(row) : null;
            if (entry.data === null) info.damaged = true;
          } catch {
            info.damaged = true;
          }
        }));
      } catch (e) {
        this.kv = null;
        this.fallbackReason = e instanceof Error ? e.message : String(e);
      }
    }
    await this.importLegacy();
  }

  /** Pull saves written by the old localStorage store (or parked by `dumpPending`) into the cache and the database. */
  private async importLegacy(): Promise<void> {
    const st = this.legacy;
    if (!st) return;
    const gone: string[] = [];
    for (const slot of SLOTS) {
      let metaText: string | null = null, data: string | null = null;
      try { metaText = st.getItem(metaKey(slot)); data = st.getItem(dataKey(slot)); } catch { return; }
      const info = parseMeta(slot, metaText);
      if (!info || !data) continue;
      const have = this.cache.get(slot);
      if (have && have.info.savedAt >= info.savedAt && !have.info.damaged) { gone.push(slot); continue; }
      this.cache.set(slot, { info, data });
      if (!this.kv) continue; // no database: the legacy keys *are* the storage, leave them
      const res = await this.persist(slot, data, info);
      if (res.ok) gone.push(slot);
    }
    for (const slot of gone) { try { st.removeItem(dataKey(slot)); st.removeItem(metaKey(slot)); } catch { /* ignore */ } }
  }

  write(slot: string, data: string, info: SlotMeta): WriteResult {
    if (!isSlot(slot)) throw new SaveError(`Unknown save slot “${slot}”.`);
    if (!this.available) throw new SaveError('Browser storage is not available, so saving is off. Use Export to keep a copy.');
    const full: SaveSlotInfo = { slot, ...info, bytes: data.length };
    delete full.damaged;
    this.cache.set(slot, { info: full, data });
    this.pending.set(slot, data);
    const run = this.persist(slot, data, full).then((r) => {
      if (this.pending.get(slot) === data) this.pending.delete(slot);
      this.hooks.onSettled?.(slot, r);
      return r;
    });
    return run;
  }

  /** Store one slot: compress, then one atomic database write (or localStorage when there is no database). */
  private persist(slot: string, data: string, info: SaveSlotInfo): Promise<{ ok: true } | { ok: false; text: string }> {
    const task = async (): Promise<{ ok: true } | { ok: false; text: string }> => {
      const cur = this.cache.get(slot);
      if (cur && cur.data !== data && cur.info.savedAt > info.savedAt) return { ok: true }; // superseded by a newer write
      try {
        if (!this.kv) return this.persistLegacy(slot, data, info);
        let payload: PayloadRow;
        if (canGzip()) {
          try { payload = { enc: 'gzip', data: await gzipText(data) }; } catch { payload = { enc: 'raw', data }; }
        } else payload = { enc: 'raw', data };
        const bytes = typeof payload.data === 'string' ? payload.data.length : (payload.data as Uint8Array).byteLength;
        const meta = { ...info, bytes } as SlotMeta & { slot: string };
        delete meta.damaged;
        await this.kv.put(slot, meta, payload);
        const e = this.cache.get(slot);
        if (e && e.info.savedAt === info.savedAt) e.info.bytes = bytes;
        return { ok: true };
      } catch (e) {
        return { ok: false, text: isQuota(e) ? QUOTA_TEXT : 'Could not write the save to browser storage.' };
      }
    };
    const out = this.chain.then(task);
    this.chain = out.then(() => undefined, () => undefined);
    return out;
  }

  private persistLegacy(slot: string, data: string, info: SaveSlotInfo): { ok: true } | { ok: false; text: string } {
    const st = this.legacy;
    if (!st) return { ok: false, text: 'Browser storage is not available, so saving is off. Use Export to keep a copy.' };
    try {
      st.setItem(dataKey(slot), data);
      st.setItem(metaKey(slot), JSON.stringify({ v: 1, ...info, thumb: undefined }));
      return { ok: true };
    } catch (e) {
      return { ok: false, text: isQuota(e) ? QUOTA_TEXT : 'Could not write the save to browser storage.' };
    }
  }

  setThumb(slot: string, savedAt: number, thumb: string): void {
    const e = this.cache.get(slot);
    if (!e || e.info.savedAt !== savedAt) return;
    e.info.thumb = thumb;
    if (!this.kv) return;
    const kv = this.kv;
    const meta = { ...e.info } as SlotMeta & { slot: string };
    delete meta.damaged;
    const out = this.chain.then(async () => {
      const cur = this.cache.get(slot);
      if (!cur || cur.info.savedAt !== savedAt) return;
      try { await kv.putMeta(slot, { ...meta, ...(cur.info.bytes !== undefined ? { bytes: cur.info.bytes } : {}) }); } catch { /* no picture, no harm */ }
    });
    this.chain = out;
  }

  read(slot: string): string {
    if (!this.available) throw new SaveError('Browser storage is not available, so saving is off. Use Export to keep a copy.');
    const e = this.cache.get(slot);
    if (!e) throw new SaveError('That slot is empty.');
    if (e.data === null) throw new SaveError('That save could not be read back from browser storage: it is damaged.');
    return e.data;
  }

  delete(slot: string): void {
    this.cache.delete(slot);
    this.pending.delete(slot);
    if (this.legacy) { try { this.legacy.removeItem(dataKey(slot)); this.legacy.removeItem(metaKey(slot)); } catch { /* ignore */ } }
    const kv = this.kv;
    if (!kv) return;
    this.chain = this.chain.then(async () => {
      if (this.cache.has(slot)) return; // saved again since
      try { await kv.remove(slot); } catch { /* ignore */ }
    });
  }

  info(slot: string): SaveSlotInfo | null {
    const e = this.cache.get(slot);
    return e ? { ...e.info } : null;
  }

  list(): SaveSlotInfo[] {
    const out: SaveSlotInfo[] = [];
    for (const s of SLOTS) { const i = this.info(s); if (i) out.push(i); }
    return out;
  }

  latest(): SaveSlotInfo | null {
    const all = this.list();
    all.sort((a, b) => b.savedAt - a.savedAt);
    return all[0] ?? null;
  }

  async flush(): Promise<void> {
    let last: Promise<void>;
    do { last = this.chain; await last; } while (last !== this.chain);
  }

  dumpPending(): void {
    const st = this.legacy;
    if (!st) return;
    for (const [slot, data] of this.pending) {
      const e = this.cache.get(slot);
      if (!e || data.length > 2_500_000) continue; // too big for localStorage; the visibilitychange autosave usually beat the exit
      try {
        st.setItem(dataKey(slot), data);
        st.setItem(metaKey(slot), JSON.stringify({ v: 1, ...e.info, thumb: undefined }));
      } catch { /* nothing more to try */ }
    }
  }
}

async function decodePayload(row: PayloadRow): Promise<string> {
  if (row.enc === 'raw') return typeof row.data === 'string' ? row.data : new TextDecoder().decode(row.data as ArrayBuffer);
  if (typeof row.data === 'string') return row.data;
  if (!canGzip()) throw new SaveError('This browser cannot read compressed saves.');
  return gunzipBytes(row.data as Uint8Array | ArrayBuffer);
}
