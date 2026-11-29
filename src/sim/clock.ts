// Calendar helpers. Tick 0 = Monday 00:00 of week 1.
import { TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_MINUTE } from './constants';
import type { Clock, Period, Weekday } from './types';

export const WEEKDAYS: readonly Weekday[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const dayOf = (tick: number): number => Math.floor(tick / TICKS_PER_DAY);
export const weekdayIndex = (tick: number): number => dayOf(tick) % 7;
export const weekOf = (tick: number): number => Math.floor(dayOf(tick) / 7) + 1;
export const tickOfDay = (tick: number): number => tick - dayOf(tick) * TICKS_PER_DAY;
export const hourOf = (tick: number): number => Math.floor(tickOfDay(tick) / TICKS_PER_HOUR);
/** fractional hour of day, e.g. 13.5 */
export const hourF = (tick: number): number => tickOfDay(tick) / TICKS_PER_HOUR;
export const isWeekend = (tick: number): boolean => weekdayIndex(tick) >= 5;

export function periodOfHour(h: number): Period {
  if (h < 6 || h >= 22) return 'night';
  if (h < 10) return 'morning';
  if (h < 14) return 'midday';
  if (h < 18) return 'afternoon';
  return 'evening';
}

export const periodOf = (tick: number): Period => periodOfHour(hourOf(tick));

/** tick at `hour` (fractional allowed) of the day containing `tick` */
export const atHour = (tick: number, hour: number): number => dayOf(tick) * TICKS_PER_DAY + Math.round(hour * TICKS_PER_HOUR);

export function clockOf(tick: number): Clock {
  const day = dayOf(tick);
  const tod = tick - day * TICKS_PER_DAY;
  const hour = Math.floor(tod / TICKS_PER_HOUR);
  const minute = Math.floor((tod - hour * TICKS_PER_HOUR) / TICKS_PER_MINUTE);
  const wd = WEEKDAYS[day % 7]!;
  const week = Math.floor(day / 7) + 1;
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    tick, day, week, weekday: wd, weekend: day % 7 >= 5, hour, minute, period: periodOfHour(hour),
    label: `Week ${week} · ${wd} ${hh}:${mm}`,
  };
}

export function formatTicks(ticks: number): string {
  const mins = Math.round(ticks / TICKS_PER_MINUTE);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
