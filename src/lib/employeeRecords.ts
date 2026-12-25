/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** سجلات الموظف القديمة: فلترة بالفترة، تجميع باليوم، ومجموع ساعات العمل (دوال نقية). */
import { AttendanceRecord } from '../types';
import { isMissingClockOut, workedMinutes } from './attendance';
import { round2 } from './settlement';
import { DEFAULT_SETTLEMENT_FILTER, SettlementPeriod, periodBounds } from './settlementFilters';

export interface PeriodFilter {
  period: SettlementPeriod;
  from?: string;
  to?: string;
}

/** صفوف الموظف ضمن الفترة، الأحدث أولاً. */
export function inPeriod<T extends { employeeId: string; date: string }>(
  rows: T[],
  employeeId: string,
  filter: PeriodFilter,
  today: string
): T[] {
  const { from, to } = periodBounds({ ...DEFAULT_SETTLEMENT_FILTER, ...filter }, today);
  return rows
    .filter((r) => r.employeeId === employeeId && (!from || r.date >= from) && (!to || r.date <= to))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface DayGroup<T> {
  date: string;
  total: number;
  rows: T[];
}

export function groupByDay<T extends { date: string; time: string; amount: number }>(rows: T[]): DayGroup<T>[] {
  const days = new Map<string, T[]>();
  for (const r of rows) {
    const list = days.get(r.date);
    if (list) list.push(r);
    else days.set(r.date, [r]);
  }
  return [...days.entries()]
    .map(([date, list]) => ({
      date,
      total: round2(list.reduce((sum, r) => sum + r.amount, 0)),
      rows: list.sort((a, b) => b.time.localeCompare(a.time)),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** يوم سابق بلا انصراف لا يدخل في المجموع: مدته غير معروفة. */
export function totalWorkedMinutes(records: AttendanceRecord[], today: string, now?: Date): number {
  return records.reduce((sum, r) => (isMissingClockOut(r, today) ? sum : sum + workedMinutes(r, now)), 0);
}
