// Derived index: rooms grouped by kind, in state order. Rebuilt lazily after any build change.
import type { Room, RoomKind } from './types';
import type { Ctx } from './world';

const EMPTY: readonly Room[] = [];

export function kindIndex(ctx: Ctx, kind: RoomKind): readonly Room[] {
  let idx = ctx.w.byKind;
  if (!idx) {
    idx = new Map();
    for (const r of ctx.s.rooms) {
      let list = idx.get(r.kind);
      if (!list) { list = []; idx.set(r.kind, list); }
      list.push(r);
    }
    ctx.w.byKind = idx;
  }
  return idx.get(kind) ?? EMPTY;
}

export function countKind(ctx: Ctx, kind: RoomKind): number {
  return kindIndex(ctx, kind).length;
}
