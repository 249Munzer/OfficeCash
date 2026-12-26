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
import { DayClosing, Expense, FinancialEntry } from '../types';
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

export type ClosingState = 'open' | 'matched' | 'difference';

/**
 * حالة الصندوق كما يقولها الخط تحت الإجمالي. اليوم «مفتوح» أيضاً إن لم يُسجَّل عدّ للنقد عند إقفاله،
 * أو تغيّرت أرقامه بعده: الإقفال عندها لا يخص الإجمالي المعروض. لذلك تُعاد المطابقة على الصفوف الحالية
 * بالعدّ والرصيد المحفوظين، ولا تُصدَّق نتيجة الإقفال إلا إن خرجت نفسها.
 */
export function closingState(closing: DayClosing | undefined, entries: FinancialEntry[], expenses: Expense[]): ClosingState {
  if (!closing || closing.cashDifference == null || closing.physicalCashDrawer == null) return 'open';
  // إقفال قديم حُسب فرقه بلا طرح المصروفات، وكانت كلها نقدية
  if (closing.cashExpenses == null && closing.totalExpenses > 0) return 'open';
  const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);
  const same = (a: number, b: number) => Math.abs(a - b) < 0.0005;
  const drawer = reconcileDrawer({ openingCash: closing.openingCash ?? 0, entries, expenses, physicalCash: closing.physicalCashDrawer });
  const unchanged =
    same(closing.cashDifference, drawer.difference) &&
    (closing.expectedCash == null || same(closing.expectedCash, drawer.expectedCash)) &&
    same(closing.totalRevenue, sum(entries)) &&
    same(closing.totalCash, sum(entries.filter((e) => e.paymentMethod === 'cash'))) &&
    same(closing.totalExpenses, sum(expenses));
  if (!unchanged) return 'open';
  return same(closing.cashDifference, 0) ? 'matched' : 'difference';
}
