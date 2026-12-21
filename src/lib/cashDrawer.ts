/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * مطابقة درج النقد عند إقفال اليوم — دوال نقية قابلة للاختبار.
 *
 * النقد المتوقع في الدرج = الرصيد الافتتاحي + الإيرادات النقدية − المصروفات المدفوعة نقداً.
 * (كانت المطابقة تقارن العدّ الفعلي بالإيرادات النقدية فقط، فيظهر عجز وهمي بقدر المصروفات.)
 * المصروفات القديمة بلا طريقة دفع تُعامل كنقد، لأنها الحالة الغالبة في المكاتب.
 * @module lib/cashDrawer
 */
import { Expense, FinancialEntry } from '../types';
import { round2 } from './settlement';

export function cashRevenueOf(entries: FinancialEntry[]): number {
  return round2(entries.filter((e) => e.paymentMethod === 'cash').reduce((sum, e) => sum + e.amount, 0));
}

export function cashExpensesOf(expenses: Expense[]): number {
  return round2(
    expenses.filter((e) => (e.paymentMethod ?? 'cash') === 'cash').reduce((sum, e) => sum + e.amount, 0)
  );
}

export interface DrawerReconciliation {
  openingCash: number;
  cashRevenue: number;
  cashExpenses: number;
  expectedCash: number;
  /** موجب = فائض، سالب = عجز */
  difference: number;
}

export function reconcileDrawer(args: {
  openingCash: number;
  entries: FinancialEntry[];
  expenses: Expense[];
  physicalCash: number;
}): DrawerReconciliation {
  const openingCash = round2(Number.isFinite(args.openingCash) ? args.openingCash : 0);
  const cashRevenue = cashRevenueOf(args.entries);
  const cashExpenses = cashExpensesOf(args.expenses);
  const expectedCash = round2(openingCash + cashRevenue - cashExpenses);
  const physical = Number.isFinite(args.physicalCash) ? args.physicalCash : 0;
  return { openingCash, cashRevenue, cashExpenses, expectedCash, difference: round2(physical - expectedCash) };
}
