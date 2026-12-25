/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** فلترة سجل المستحقات وتجميعه لكل موظف (دوال نقية). التواريخ نصوص `YYYY-MM-DD`. */
import { Settlement, SettlementStatus } from '../types';
import { getDateStringFrom } from './formatters';
import { round2 } from './settlement';

export type SettlementPeriod = 'week' | 'month' | 'all' | 'custom';

export interface SettlementFilter {
  employeeId: string | 'all';
  /** `unpaid` = معلّقة أو مؤكَّدة الاستلام */
  status: SettlementStatus | 'unpaid' | 'all';
  period: SettlementPeriod;
  from?: string;
  to?: string;
}

export interface EmployeeTotal {
  employeeId: string;
  employeeName: string;
  total: number;
  unpaid: number;
  paid: number;
  count: number;
}

export const DEFAULT_SETTLEMENT_FILTER: SettlementFilter = { employeeId: 'all', status: 'all', period: 'month' };

const SATURDAY = 6;

/** حدود الفترة؛ الحد الغائب يعني بلا حد. الأسبوع يبدأ السبت. */
export function periodBounds(f: SettlementFilter, today: string): { from?: string; to?: string } {
  if (f.period === 'all') return {};
  if (f.period === 'custom') {
    const from = f.from || undefined;
    const to = f.to || undefined;
    return from && to && from > to ? { from: to, to: from } : { from, to };
  }
  const start = new Date(`${today}T00:00:00`);
  if (f.period === 'month') {
    start.setDate(1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    return { from: getDateStringFrom(start), to: getDateStringFrom(end) };
  }
  start.setDate(start.getDate() - ((start.getDay() - SATURDAY + 7) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return { from: getDateStringFrom(start), to: getDateStringFrom(end) };
}

function matchesStatus(s: Settlement, status: SettlementFilter['status']): boolean {
  if (status === 'all') return true;
  if (status === 'unpaid') return s.status !== 'paid';
  return s.status === status;
}

/** غير المصروف أولاً ثم الأحدث إنشاءً. */
export function filterSettlements(list: Settlement[], f: SettlementFilter, today: string): Settlement[] {
  const { from, to } = periodBounds(f, today);
  return list
    .filter(
      (s) =>
        (f.employeeId === 'all' || s.employeeId === f.employeeId) &&
        matchesStatus(s, f.status) &&
        (!from || s.periodEnd >= from) &&
        (!to || s.periodEnd <= to)
    )
    .sort(
      (a, b) =>
        Number(a.status === 'paid') - Number(b.status === 'paid') || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
    );
}

export function totalsByEmployee(list: Settlement[]): EmployeeTotal[] {
  const totals = new Map<string, EmployeeTotal>();
  for (const s of list) {
    const t = totals.get(s.employeeId) ?? {
      employeeId: s.employeeId,
      employeeName: s.employeeName,
      total: 0,
      unpaid: 0,
      paid: 0,
      count: 0,
    };
    t.total = round2(t.total + s.amount);
    if (s.status === 'paid') t.paid = round2(t.paid + s.amount);
    else t.unpaid = round2(t.unpaid + s.amount);
    t.count += 1;
    totals.set(s.employeeId, t);
  }
  return [...totals.values()].sort((a, b) => b.unpaid - a.unpaid || b.total - a.total);
}
