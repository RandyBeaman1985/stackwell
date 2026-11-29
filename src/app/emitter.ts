// Tiny typed event emitter for AppEvent.
import type { AppEvent } from './contract';

type Handler = (e: never) => void;

export class Emitter {
  private handlers = new Map<AppEvent['type'], Set<Handler>>();

  on<T extends AppEvent['type']>(type: T, fn: (e: Extract<AppEvent, { type: T }>) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) { set = new Set(); this.handlers.set(type, set); }
    set.add(fn as Handler);
    return () => { set!.delete(fn as Handler); };
  }

  emit(e: AppEvent): void {
    const set = this.handlers.get(e.type);
    if (!set) return;
    // copy so handlers may unsubscribe while we iterate
    for (const fn of [...set]) {
      try { (fn as (e: AppEvent) => void)(e); } catch (err) { console.error('[stackwell] handler failed for', e.type, err); }
    }
  }

  clear(): void { this.handlers.clear(); }
}
