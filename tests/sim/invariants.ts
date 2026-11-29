// Invariant checks used by fuzz and edge-case tests.
import { LOT_W, MIN_FLOOR, MAX_FLOOR, ROOM_DEFS } from '../../src/sim';
import type { GameState, SimWithEvents } from '../../src/sim';

function findNaN(v: unknown, path: string, out: string[]): void {
  if (out.length > 5) return;
  if (typeof v === 'number') { if (!Number.isFinite(v)) out.push(path); return; }
  if (v === undefined) { out.push(path + ' (undefined)'); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => findNaN(x, `${path}[${i}]`, out)); return; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) findNaN(x, `${path}.${k}`, out);
}

export function checkInvariants(sim: SimWithEvents): string[] {
  const s = sim.state as GameState;
  const errs: string[] = [];
  const rooms = new Map(s.rooms.map((r) => [r.id, r]));
  const shafts = new Map(s.shafts.map((sh) => [sh.id, sh]));
  // money
  const sum = Object.values(s.ledger.lifetime).reduce((a, b) => a + b, 0);
  if (s.ledger.startCash + sum !== s.cash) errs.push(`ledger mismatch: start ${s.ledger.startCash} + ${sum} != cash ${s.cash}`);
  // NaN / undefined
  const bad: string[] = [];
  findNaN(s, 'state', bad);
  if (bad.length) errs.push('non-finite values at ' + bad.join(', '));
  // people
  const queued = new Map<number, number>();
  for (const sh of s.shafts) {
    sh.queues.forEach((q, i) => {
      for (const list of [q.up, q.down]) for (const id of list) {
        queued.set(id, (queued.get(id) ?? 0) + 1);
        const p = s.people.find((x) => x.id === id);
        if (!p) errs.push(`queue of shaft ${sh.id} holds missing person ${id}`);
        else if (p.loc !== 'queue' || p.transit !== sh.id || p.floor !== sh.bottom + i) errs.push(`queued person ${id} state ${p.loc}/${p.transit}/${p.floor}`);
      }
      if (q.up.length < 0 || q.down.length < 0) errs.push('negative queue');
    });
    for (const c of sh.cars) for (const id of c.riders) {
      const p = s.people.find((x) => x.id === id);
      if (!p || p.loc !== 'car' || p.car !== c.id) errs.push(`rider ${id} of car ${c.id} invalid (${p?.loc})`);
    }
  }
  const occ = new Map<number, number>();
  for (const p of s.people) {
    if (p.flags & 128) { errs.push(`gone person ${p.id} still in state`); continue; }
    if (p.loc === 'room') {
      const r = rooms.get(p.room);
      if (!r) errs.push(`person ${p.id} in demolished room ${p.room}`);
      occ.set(p.room, (occ.get(p.room) ?? 0) + 1);
    }
    if (p.loc === 'flight') {
      if (!rooms.has(p.transit)) errs.push(`person ${p.id} on missing flight ${p.transit}`);
      occ.set(p.transit, (occ.get(p.transit) ?? 0) + 1);
    }
    if (p.loc === 'queue' && (queued.get(p.id) ?? 0) !== 1) errs.push(`person ${p.id} queued ${queued.get(p.id) ?? 0} times`);
    if (p.loc === 'queue' && !shafts.has(p.transit)) errs.push(`person ${p.id} queued at missing shaft`);
    if (p.loc === 'car') {
      const sh = shafts.get(p.transit);
      if (!sh || !sh.cars.some((c) => c.id === p.car && c.riders.includes(p.id))) errs.push(`person ${p.id} in missing car`);
    }
    if (p.floor < MIN_FLOOR || p.floor > MAX_FLOOR || !(p.x >= 0 && p.x <= LOT_W)) errs.push(`person ${p.id} out of bounds ${p.floor}/${p.x}`);
    if ((p.loc === 'walk' || p.loc === 'idle' || p.loc === 'queue') && p.floor !== 0) {
      const tile = Math.min(LOT_W - 1, Math.floor(p.x));
      if (s.slab[p.floor + 6]![tile] !== 1) errs.push(`person ${p.id} (${p.loc}) standing on no slab at ${p.floor}/${p.x.toFixed(2)}`);
    }
    if (p.home >= 0) {
      const h = rooms.get(p.home);
      if (!h) errs.push(`person ${p.id} has missing home ${p.home}`);
      else if (!h.members.includes(p.id)) errs.push(`person ${p.id} not in members of home ${p.home}`);
    }
    if (p.mood < 0 || p.mood > 100) errs.push(`person ${p.id} mood ${p.mood}`);
  }
  for (const r of s.rooms) {
    if (r.kind === 'parking') { if (r.occupants > 3 || r.occupants < 0) errs.push(`parking ${r.id} occupants ${r.occupants}`); continue; }
    const n = occ.get(r.id) ?? 0;
    if (r.occupants !== n) errs.push(`room ${r.id} (${r.kind}) occupants ${r.occupants} != ${n}`);
    for (const id of r.members) if (!s.people.some((p) => p.id === id)) errs.push(`room ${r.id} member ${id} missing`);
    if (ROOM_DEFS[r.kind].commercial && r.occupants > ROOM_DEFS[r.kind].capacity) errs.push(`room ${r.id} over capacity`);
  }
  return errs;
}
