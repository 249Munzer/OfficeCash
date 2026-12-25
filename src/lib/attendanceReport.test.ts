import { describe, it, expect } from 'vitest';
import { AttendanceRecord, Employee } from '../types';
import { buildAttendanceReport } from './attendanceReport';

const emp = (id: string, isActive = true) => ({ id, name: id, isActive }) as Employee;
const rec = (employeeId: string, date: string, over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: `${employeeId}${date}`, employeeId, date, clockIn: '08:00:00', clockOut: '16:00:00', breaks: [], status: 'done', createdAt: date, ...over,
});

describe('buildAttendanceReport', () => {
  const now = new Date('2026-12-25T10:00:00');
  const rows = buildAttendanceReport(
    [emp('a'), emp('b'), emp('gone', false)],
    [
      rec('a', '2026-12-23', { clockIn: '08:10:00', breaks: [{ start: '12:00:00', end: '12:30:00' }] }),
      rec('a', '2026-12-24', { clockIn: '08:30:00', clockOut: undefined, status: 'working' }),
      rec('a', '2026-12-25', { clockIn: '09:00:00', clockOut: undefined, status: 'working' }),
      rec('a', '2026-11-30'),
    ],
    { start: '2026-12-01', end: '2026-12-25' },
    '2026-12-25',
    now
  );

  it('sums days, hours and breaks in range, leaving unknown hours out', () => {
    expect(rows[0]).toMatchObject({ employeeId: 'a', days: 3, workedMinutes: 440 + 60, breakMinutes: 30, missingClockOuts: 1, averageClockIn: '08:33' });
    expect(rows[0].records.map((r) => r.date)).toEqual(['2026-12-25', '2026-12-24', '2026-12-23']);
  });

  it('keeps active staff with no attendance, and drops disabled staff without records', () => {
    expect(rows.map((r) => r.employeeId)).toEqual(['a', 'b']);
    expect(rows[1]).toMatchObject({ days: 0, averageClockIn: null });
  });
});
