import { describe, it, expect } from 'vitest';
import { groupByDay, inPeriod, totalWorkedMinutes } from './employeeRecords';
import { breakMinutes, isMissingClockOut, formatWorkedDuration } from './attendance';
import { AttendanceRecord } from '../types';

const TODAY = '2026-12-25';
const rec = (over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: 'r', employeeId: 'a', date: '2026-12-20', clockIn: '08:00:00', clockOut: '16:00:00', breaks: [], status: 'done', createdAt: 'x', ...over,
});

describe('employee records', () => {
  it('keeps only own rows inside the period, newest first', () => {
    const rows = [
      { employeeId: 'a', date: '2026-12-01' },
      { employeeId: 'a', date: '2026-12-20' },
      { employeeId: 'b', date: '2026-12-20' },
      { employeeId: 'a', date: '2026-11-30' },
    ];
    expect(inPeriod(rows, 'a', { period: 'month' }, TODAY).map((r) => r.date)).toEqual(['2026-12-20', '2026-12-01']);
    expect(inPeriod(rows, 'a', { period: 'custom', from: '2026-11-30', to: '2026-12-01' }, TODAY)).toHaveLength(2);
  });

  it('groups by day with a rounded day total, latest time first', () => {
    const days = groupByDay([
      { date: '2026-12-20', time: '09:00:00', amount: 0.1 },
      { date: '2026-12-20', time: '11:00:00', amount: 0.2 },
      { date: '2026-12-21', time: '08:00:00', amount: 5 },
    ]);
    expect(days.map((d) => [d.date, d.total])).toEqual([['2026-12-21', 5], ['2026-12-20', 0.3]]);
    expect(days[1].rows[0].time).toBe('11:00:00');
  });

  it('sums breaks and leaves days without a clock-out out of the total', () => {
    const withBreak = rec({ breaks: [{ start: '12:00:00', end: '12:30:00' }, { start: '14:00:00', end: '14:15:00' }] });
    const forgotten = rec({ clockOut: undefined, status: 'working' });
    expect(breakMinutes(withBreak)).toBe(45);
    expect(isMissingClockOut(forgotten, TODAY)).toBe(true);
    expect(isMissingClockOut({ ...forgotten, date: TODAY }, TODAY)).toBe(false);
    expect(totalWorkedMinutes([withBreak, forgotten], TODAY)).toBe(435);
  });

  it('formats durations in English too', () => {
    expect(formatWorkedDuration(510, 'en')).toBe('8h 30m');
    expect(formatWorkedDuration(45, 'en')).toBe('45m');
  });
});
