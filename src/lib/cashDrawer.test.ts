import { describe, it, expect } from 'vitest';
import { reconcileDrawer, cashExpensesOf } from './cashDrawer';
import type { Expense, FinancialEntry } from '../types';

const entry = (amount: number, paymentMethod: FinancialEntry['paymentMethod']): FinancialEntry => ({
  id: `e-${amount}-${paymentMethod}`,
  date: '2026-12-21',
  time: '10:00:00',
  employeeId: 'emp',
  employeeName: 'Emp',
  serviceId: 'srv',
  serviceName: 'Srv',
  amount,
  paymentMethod,
  createdAt: '2026-12-21T10:00:00.000Z',
});

const expense = (amount: number, paymentMethod?: Expense['paymentMethod']): Expense => ({
  id: `x-${amount}`,
  date: '2026-12-21',
  time: '11:00',
  category: 'other',
  statement: 'test',
  amount,
  paymentMethod,
  createdAt: '2026-12-21T11:00:00.000Z',
});

describe('cashDrawer', () => {
  it('subtracts cash expenses and adds the opening float', () => {
    const r = reconcileDrawer({
      openingCash: 200,
      entries: [entry(500, 'cash'), entry(300, 'card'), entry(100, 'transfer')],
      expenses: [expense(50, 'cash'), expense(40, 'card')],
      physicalCash: 650,
    });
    expect(r.cashRevenue).toBe(500);
    expect(r.cashExpenses).toBe(50);
    expect(r.expectedCash).toBe(650);
    expect(r.difference).toBe(0);
  });

  it('reports a real deficit and surplus', () => {
    const base = { openingCash: 0, entries: [entry(100, 'cash')], expenses: [] };
    expect(reconcileDrawer({ ...base, physicalCash: 90 }).difference).toBe(-10);
    expect(reconcileDrawer({ ...base, physicalCash: 105 }).difference).toBe(5);
  });

  it('treats legacy expenses without a payment method as cash', () => {
    expect(cashExpensesOf([expense(30), expense(20, 'transfer')])).toBe(30);
  });

  it('avoids floating point noise', () => {
    const r = reconcileDrawer({ openingCash: 0, entries: [entry(0.1, 'cash'), entry(0.2, 'cash')], expenses: [], physicalCash: 0.3 });
    expect(r.difference).toBe(0);
  });
});
