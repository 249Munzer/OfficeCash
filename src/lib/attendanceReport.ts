/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** تقرير الدوام لكل موظف ضمن فترة (دوال نقية). */
import { AttendanceRecord, Employee } from '../types';
import { breakMinutes, isMissingClockOut } from './attendance';
import { totalWorkedMinutes } from './employeeRecords';

export interface AttendanceSummary {
  employeeId: string;
  employeeName: string;
  days: number;
  workedMinutes: number;
  breakMinutes: number;
  /** `HH:MM`، أو null بلا حضور */
  averageClockIn: string | null;
  missingClockOuts: number;
  /** الأحدث أولاً */
  records: AttendanceRecord[];
}

function averageTime(records: AttendanceRecord[]): string | null {
  if (records.length === 0) return null;
  const total = records.reduce((sum, r) => {
    const [h, m] = r.clockIn.split(':').map(Number);
    return sum + (h || 0) * 60 + (m || 0);
  }, 0);
  const avg = Math.round(total / records.length);
  return `${String(Math.floor(avg / 60)).padStart(2, '0')}:${String(avg % 60).padStart(2, '0')}`;
}

export function buildAttendanceReport(
  employees: Employee[],
  attendance: AttendanceRecord[],
  range: { start: string; end: string },
  today: string,
  now: Date
): AttendanceSummary[] {
  return employees
    .map((e) => {
      const records = attendance
        .filter((r) => r.employeeId === e.id && r.date >= range.start && r.date <= range.end)
        .sort((a, b) => b.date.localeCompare(a.date));
      const known = records.filter((r) => !isMissingClockOut(r, today));
      return {
        active: e.isActive,
        employeeId: e.id,
        employeeName: e.name,
        days: new Set(records.map((r) => r.date)).size,
        workedMinutes: totalWorkedMinutes(records, today, now),
        breakMinutes: known.reduce((sum, r) => sum + breakMinutes(r, now), 0),
        averageClockIn: averageTime(records),
        missingClockOuts: records.length - known.length,
        records,
      };
    })
    .filter((row) => row.active || row.records.length > 0)
    .map(({ active: _active, ...row }) => row)
    .sort((a, b) => b.workedMinutes - a.workedMinutes || b.days - a.days);
}
