// Number, money and time formatting for the interface.
import { TICKS_PER_MINUTE } from '../sim';

const sep = (n: number): string => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 1,234 */
export const num = (n: number): string => (Number.isFinite(n) ? (n < 0 ? '-' : '') + sep(Math.abs(n)) : '0');

/** Compact: 950, 12.3k, 4.56M */
export function compact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a < 1000) return sign + Math.round(a);
  if (a < 100_000) return sign + trim((a / 1000).toFixed(a < 10_000 ? 2 : 1)) + 'k';
  if (a < 1_000_000) return sign + Math.round(a / 1000) + 'k';
  if (a < 100_000_000) return sign + trim((a / 1e6).toFixed(a < 10_000_000 ? 2 : 1)) + 'M';
  return sign + Math.round(a / 1e6) + 'M';
}
const trim = (s: string): string => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);

/** $12,345 (full) */
export const money = (n: number): string => (n < 0 ? '-$' : '$') + sep(Math.abs(n));
/** $12.3k (compact) */
export const moneyK = (n: number): string => (n < 0 ? '-$' : '$') + compact(Math.abs(n));
/** +$1.2k / -$300 */
export const signedMoney = (n: number): string => (n > 0 ? '+' : n < 0 ? '-' : '') + '$' + compact(Math.abs(n));

/** Wait time in sim ticks as friendly minutes ("9 min", "45 s"). 1 tick = 15 game seconds. */
export function waitText(ticks: number): string {
  const mins = ticks / TICKS_PER_MINUTE;
  if (mins < 1) return `${Math.max(0, Math.round(mins * 60 / 5) * 5)} s`;
  if (mins < 10) return `${(Math.round(mins * 10) / 10).toString()} min`;
  return `${Math.round(mins)} min`;
}

export const pct = (n: number): string => `${Math.round(n)}%`;

/** "just now", "5 min ago", "2 h ago", "3 days ago", or a date */
export function ago(ms: number, now = Date.now()): string {
  const d = Math.max(0, now - ms) / 1000;
  if (d < 45) return 'just now';
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 14) return `${Math.round(d / 86400)} days ago`;
  return new Date(ms).toLocaleDateString();
}

export function floorLabel(f: number): string {
  return f < 0 ? `B${-f}` : f === 0 ? 'Ground' : `F${f}`;
}
export function floorShort(f: number): string {
  return f < 0 ? `B${-f}` : f === 0 ? 'G' : String(f);
}

export const plural = (n: number, one: string, many = one + 's'): string => `${num(n)} ${n === 1 ? one : many}`;

export const sizeText = (w: number, h: number): string => `${w} wide${h > 1 ? `, ${h} floors tall` : ''}`;

/** "Mon 08:15" from a sim tick; used on logs. */
export function tickLabel(tick: number): string {
  const day = Math.floor(tick / 5760);
  const tod = tick - day * 5760;
  const hh = Math.floor(tod / 240);
  const mm = Math.floor((tod - hh * 240) / 4);
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][day % 7]!;
  return `W${Math.floor(day / 7) + 1} ${wd} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export const RENT_LABEL: Record<string, string> = { budget: 'Budget', fair: 'Fair', premium: 'Premium', luxe: 'Luxe' };
export const PERIOD_LABEL: Record<string, string> = { night: 'Night', morning: 'Morning', midday: 'Midday', afternoon: 'Afternoon', evening: 'Evening' };
export const PERIOD_HOURS: Record<string, string> = { night: '22:00–06:00', morning: '06:00–10:00', midday: '10:00–14:00', afternoon: '14:00–18:00', evening: '18:00–22:00' };
export const MODE_LABEL: Record<string, string> = { balanced: 'Balanced', upPeak: 'Up-peak', downPeak: 'Down-peak', lunch: 'Lunch shuttle', off: 'Off' };
export const MODE_HELP: Record<string, string> = {
  balanced: 'Cars spread out and answer whoever calls. A good default.',
  upPeak: 'Idle cars wait near the bottom, ready for a rush of people heading up (mornings).',
  downPeak: 'Idle cars wait near the top, ready for a rush of people heading down (evenings).',
  lunch: 'Idle cars wait at the floors with food, so lunch trips are quick.',
  off: 'Cars park and nobody is picked up. Use it to rest a shaft or to save wear.',
};

/** Game time left, in friendly words: "2 days 3 h", "5 h 20 min", "40 min". 240 ticks = 1 game hour. */
export function countdownText(ticks: number): string {
  const t = Math.max(0, Math.round(ticks));
  const days = Math.floor(t / 5760);
  const hours = Math.floor((t - days * 5760) / 240);
  const mins = Math.floor((t - days * 5760 - hours * 240) / 4);
  if (days > 0) return `${days} ${days === 1 ? 'day' : 'days'}${hours ? ` ${hours} h` : ''}`;
  if (hours > 0) return `${hours} h${mins ? ` ${mins} min` : ''}`;
  return `${Math.max(1, mins)} min`;
}

/** "Saturday, week 5, 18:00" from a sim tick. */
export function dateLabel(tick: number): string {
  const day = Math.floor(tick / 5760);
  const tod = tick - day * 5760;
  const hh = Math.floor(tod / 240);
  const mm = Math.floor((tod - hh * 240) / 4);
  const wd = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day % 7]!;
  return `${wd}, week ${Math.floor(day / 7) + 1}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export const TIER_NAME = ['Original fit-out', 'Refreshed', 'Refitted', 'Signature fit-out'] as const;
export const GRADE_LABEL: Record<string, string> = { none: 'No medal', bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };

/** Lower case without accents, for searches: "cafe" finds the Café. */
export const foldText = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * The demolish confirm's line about the floor: where the room or lift holds up something, its floor stays behind as
 * bare floor. Empty when nothing would stay. Starts with a space, to append after a sentence.
 */
export function keptFloorNote(k: { tiles: number; above: boolean; below: boolean }): string {
  if (!k.tiles) return '';
  if (k.below && !k.above) return ' The floor stays to hold up the basement below; it clears away by itself once nothing hangs from it.';
  return ' The floor stays to hold up what is above; it clears away by itself once nothing rests on it.';
}
