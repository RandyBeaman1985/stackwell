// Balance matrix: every bot profile over many seeds and difficulties, summarised one line per run.
//
// Runs are independent and slow (a competent game to charter 6 is a few minutes), so the long balance
// test fans them out to child vitest processes (`matrix.test.ts` with MATRIX_JOB set) and collects one
// JSON line from each. `runJob` is also usable in-process for a single run.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { runCompetent, runNaive } from './bot';
import type { BotResult } from './bot';
import type { Difficulty } from '../../../src/sim';

/**
 * competent: the full CompetentBot. hoarder: the same bot but it never buys late-game improvements (shows how
 * fast idle cash piles up). careless: CompetentBot.careless. naive: NaiveBot (offices on one one-car lift).
 */
export type Profile = 'competent' | 'hoarder' | 'careless' | 'naive';

export interface Job {
  profile: Profile;
  difficulty: Difficulty;
  seed: number;
  days: number;
}

export interface RunSummary extends Job {
  /** highest charter reached */
  charter: number;
  charterDays: Record<number, number>;
  /** day the city took the tower over, or null */
  bankruptDay: number | null;
  /** days actually simulated */
  daysRun: number;
  minCash: number;
  peakCash: number;
  endCash: number;
  maxDaysInRed: number;
  cashAtCharter: Record<number, number>;
  /** mean weekly operating profit (rent + customer income − upkeep − damage) over the last two full weeks */
  opProfit: number;
  /** late-game improvements bought (competent only) */
  spent: number;
  population: number;
  mood: number;
  floors: number;
  moveOuts: number;
}

export function opProfitOf(r: BotResult): number {
  const wks = r.sim.state.ledger.weeks.slice(-2);
  if (!wks.length) return 0;
  return Math.round(wks.reduce((n, w) => n + w.byCategory.rent + w.byCategory.hotel + w.byCategory.sales + w.byCategory.gym + w.byCategory.tickets + w.byCategory.parking + w.byCategory.clinic + w.byCategory.upkeep + w.byCategory.damage, 0) / wks.length);
}

export function summarize(job: Job, r: BotResult): RunSummary {
  const last = r.samples[r.samples.length - 1];
  const s = r.sim.state;
  const daysRun = Math.round(((s.tick - 6 * 240) / 5760) * 10) / 10;
  return {
    ...job,
    charter: s.charter.level,
    charterDays: r.charterDays,
    bankruptDay: r.gameOver ? daysRun : null,
    daysRun,
    minCash: r.minCash,
    peakCash: r.peakCash,
    endCash: s.cash,
    maxDaysInRed: r.maxDaysInRed,
    cashAtCharter: r.cashAtCharter,
    opProfit: opProfitOf(r),
    spent: r.spent ? r.spent.refit + r.spent.lifts + r.spent.commissions : 0,
    population: s.stats.population,
    mood: Math.round(s.stats.avgMood),
    floors: last?.floors ?? 0,
    moveOuts: last?.moveOuts ?? 0,
  };
}

export function runJob(job: Job): RunSummary {
  const r = job.profile === 'naive'
    ? runNaive(job.seed, job.difficulty, job.days)
    : runCompetent(job.seed, job.difficulty, job.days, 7, null, { careless: job.profile === 'careless', improvements: job.profile !== 'hoarder' });
  return summarize(job, r);
}

export const RESULT_TAG = 'MATRIX_RESULT ';

/** Run jobs in parallel child processes (one vitest per job). Results come back in job order. */
export async function runMatrix(jobs: Job[], parallel = Math.max(1, Math.min(jobs.length, cpus().length - 2))): Promise<RunSummary[]> {
  const out: (RunSummary | null)[] = jobs.map(() => null);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await runChild(jobs[i]!);
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  return out as RunSummary[];
}

function runChild(job: Job): Promise<RunSummary> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/sim/bot/matrix.test.ts', '--silent=false', '--reporter=dot'], {
      env: { ...process.env, MATRIX_JOB: JSON.stringify(job), BALANCE: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let buf = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => { buf += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      const line = buf.split('\n').find((l) => l.startsWith(RESULT_TAG));
      if (!line) { reject(new Error(`matrix job ${JSON.stringify(job)} failed (exit ${code}): ${err.slice(-2000)}${buf.slice(-2000)}`)); return; }
      resolve(JSON.parse(line.slice(RESULT_TAG.length)) as RunSummary);
    });
  });
}

const money = (n: number): string => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(a / 1e3)}k` : `${Math.round(a)}`;
  return (n < 0 ? '-' : '') + s;
};

/** One markdown row per run. */
export function table(rows: RunSummary[]): string {
  const head = '| profile | diff | seed | charter | ch2 | ch3 | ch4 | ch5 | ch6 | bankrupt | min cash | red days | peak cash | cash @ch5 | end cash | op profit/wk | improvements | pop | mood | days |';
  const sep = '|' + head.split('|').slice(1, -1).map(() => '---').join('|') + '|';
  const d = (r: RunSummary, n: number): string => (r.charterDays[n] !== undefined ? String(r.charterDays[n]) : '-');
  const lines = rows.map((r) => `| ${r.profile} | ${r.difficulty} | ${r.seed} | ${r.charter} | ${d(r, 2)} | ${d(r, 3)} | ${d(r, 4)} | ${d(r, 5)} | ${d(r, 6)} | ${r.bankruptDay ?? '-'} | ${money(r.minCash)} | ${r.maxDaysInRed} | ${money(r.peakCash)} | ${r.cashAtCharter[5] !== undefined ? money(r.cashAtCharter[5]) : '-'} | ${money(r.endCash)} | ${money(r.opProfit)} | ${money(r.spent)} | ${r.population} | ${r.mood} | ${r.daysRun} |`);
  return [head, sep, ...lines].join('\n');
}

/** Per profile and difficulty: how many runs went bankrupt, reached charter 3 / 4, and the median numbers. */
export function rollup(rows: RunSummary[]): string {
  const groups = new Map<string, RunSummary[]>();
  for (const r of rows) {
    const k = `${r.profile} ${r.difficulty}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const med = (xs: number[]): number => { const a = [...xs].sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)]! : NaN; };
  const head = '| profile | diff | runs | bankrupt | reached ch3 | reached ch4 | reached ch5 | reached ch6 | median ch4 day | median peak cash | median end cash | worst red days |';
  const sep = '|' + head.split('|').slice(1, -1).map(() => '---').join('|') + '|';
  const lines = [...groups.entries()].map(([k, g]) => {
    const [p, diff] = k.split(' ');
    const at = (n: number): number => g.filter((r) => r.charter >= n).length;
    const ch4 = g.map((r) => r.charterDays[4]).filter((x): x is number => x !== undefined);
    return `| ${p} | ${diff} | ${g.length} | ${g.filter((r) => r.bankruptDay !== null).length} | ${at(3)} | ${at(4)} | ${at(5)} | ${at(6)} | ${ch4.length ? med(ch4) : '-'} | ${money(med(g.map((r) => r.peakCash)))} | ${money(med(g.map((r) => r.endCash)))} | ${Math.max(...g.map((r) => r.maxDaysInRed))} |`;
  });
  return [head, sep, ...lines].join('\n');
}
