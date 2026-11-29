// Diagnostics for tuning: DIAG=1 DAYS=n npx vitest run tests/sim/bot/diag.test.ts --silent=false
import { describe, it } from 'vitest';
import { runCompetent } from './bot';
import { ROOM_DEFS } from '../../../src/sim';

describe.skipIf(!process.env['DIAG'])('diagnostics', () => {
  it('state of a competent game at a given day', () => {
    const r = runCompetent(Number(process.env['SEED'] ?? 1), 'standard', Number(process.env['DAYS'] ?? 90));
    const s = r.sim.state;
    console.log('charter progress:', JSON.stringify(r.sim.query.charterProgress().next));
    const causes: Record<string, [number, number]> = {};
    for (const p of s.people) for (const m of p.moods) { const c = causes[m.cause] ?? [0, 0]; c[0] += m.delta; c[1]++; causes[m.cause] = c; }
    console.log('mood causes (sum, count):', JSON.stringify(Object.entries(causes).sort((a, b) => a[1][0] - b[1][0]).map(([k, v]) => [k, Math.round(v[0]), v[1]])));
    const roles: Record<string, [number, number]> = {};
    for (const p of s.people) { const x = roles[p.role] ?? [0, 0]; x[0] += p.mood; x[1]++; roles[p.role] = x; }
    console.log('mood by role:', JSON.stringify(Object.entries(roles).map(([k, v]) => [k, Math.round(v[0] / v[1]), v[1]])));
    const kinds: Record<string, number> = {};
    for (const rm of s.rooms) kinds[rm.kind] = (kinds[rm.kind] ?? 0) + 1;
    console.log('rooms:', JSON.stringify(kinds));
    const parts: Record<string, number> = {};
    let n = 0;
    for (const rm of s.rooms) if (ROOM_DEFS[rm.kind].rentable) { n++; for (const [k, v] of Object.entries(rm.satParts)) parts[k] = (parts[k] ?? 0) + v; }
    console.log('rentable parts avg:', JSON.stringify(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / n)]))));
    console.log('stats:', JSON.stringify(s.stats));
    console.log('ledger last week:', JSON.stringify(s.ledger.weeks[s.ledger.weeks.length - 1]));
    console.log('log:', r.log.slice(-12).join(' | '));
  }, 3_600_000);
});
