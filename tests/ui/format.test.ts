import { describe, expect, it } from 'vitest';
import { ago, compact, floorLabel, money, moneyK, num, plural, signedMoney, tickLabel, waitText } from '../../src/ui/format';

describe('formatters', () => {
  it('adds thousands separators', () => {
    expect(num(1234567)).toBe('1,234,567');
    expect(num(-1500)).toBe('-1,500');
    expect(num(Number.NaN)).toBe('0');
    expect(money(800000)).toBe('$800,000');
    expect(money(-42)).toBe('-$42');
  });
  it('compacts to k and M', () => {
    expect(compact(950)).toBe('950');
    expect(compact(1500)).toBe('1.5k');
    expect(compact(12_300)).toBe('12.3k');
    expect(compact(800_000)).toBe('800k');
    expect(compact(4_560_000)).toBe('4.56M');
    expect(compact(48_000_000)).toBe('48M');
    expect(compact(-2500)).toBe('-2.5k');
    expect(moneyK(205_000)).toBe('$205k');
    expect(signedMoney(1990)).toBe('+$1.99k');
    expect(signedMoney(-960)).toBe('-$960');
  });
  it('writes lift waits in friendly units (1 tick = 15 s)', () => {
    expect(waitText(0)).toBe('0 s');
    expect(waitText(2)).toBe('30 s');
    expect(waitText(4)).toBe('1 min');
    expect(waitText(36)).toBe('9 min');
    expect(waitText(100)).toBe('25 min');
  });
  it('labels floors, ticks and plurals', () => {
    expect(floorLabel(-2)).toBe('B2');
    expect(floorLabel(0)).toBe('Ground');
    expect(floorLabel(12)).toBe('F12');
    expect(tickLabel(6 * 240)).toBe('W1 Mon 06:00');
    expect(tickLabel(5760 * 8 + 240 * 13 + 60)).toBe('W2 Tue 13:15');
    expect(plural(1, 'room')).toBe('1 room');
    expect(plural(1500, 'person', 'people')).toBe('1,500 people');
  });
  it('says how long ago', () => {
    const now = 1_000_000_000_000;
    expect(ago(now - 10_000, now)).toBe('just now');
    expect(ago(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(ago(now - 3 * 3600_000, now)).toBe('3 h ago');
    expect(ago(now - 2 * 86400_000, now)).toBe('2 days ago');
  });
});
