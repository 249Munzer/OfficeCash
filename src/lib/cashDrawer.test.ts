import { describe, it, expect } from 'vitest';
import { closingState, reconcileDrawer, cashExpensesOf } from './cashDrawer';
import type { DayClosing, Expense, FinancialEntry } from '../types';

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

describe('three-decimal currencies (dinar)', () => {
  const at = (e: FinancialEntry, time: string) => ({ ...e, time });
  const three = [at(entry(4.645, 'cash'), '19:38'), at(entry(7.108, 'cash'), '11:43'), at(entry(5.922, 'cash'), '18:47')];
  const check = (args: Omit<Parameters<typeof reconcileDrawer>[0], 'decimals'>) => reconcileDrawer({ ...args, decimals: 3 }).difference;

  it('keeps the fils: matched, deficit and surplus', () => {
    expect(check({ openingCash: 0, entries: three, expenses: [], physicalCash: 17.675 })).toBe(0);
    expect(check({ openingCash: 0, entries: three, expenses: [], physicalCash: 16.675 })).toBe(-1);
    expect(check({ openingCash: 6.196, entries: [entry(1.065, 'cash')], expenses: [expense(0.514)], physicalCash: 6.763 })).toBe(0.016);
    expect(check({ openingCash: 1.005, entries: [entry(1.005, 'cash'), entry(2, 'cash')], expenses: [], physicalCash: 4.01 })).toBe(0);
  });

  it('gives the same result in any order', () => {
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map((o) => o.map((i) => three[i]));
    for (const entries of orders) expect(reconcileDrawer({ openingCash: 0, entries, expenses: [], physicalCash: 17.675, decimals: 3 })).toMatchObject({ expectedCash: 17.675, difference: 0 });
  });

  const day = (over: Partial<DayClosing>) =>
    ({ totalRevenue: 17.675, totalCash: 17.675, totalExpenses: 0, openingCash: 0, cashExpenses: 0, expectedCash: 17.675, physicalCashDrawer: 17.675, cashDifference: 0, ...over }) as DayClosing;

  it('reads a closing back with the same precision', () => {
    expect(closingState(day({}), three, [], 3)).toBe('matched');
    expect(closingState(day({ physicalCashDrawer: 16.675, cashDifference: -1 }), three, [], 3)).toBe('difference');
  });

  it('gives no verdict on an old closing that was rounded to two decimals', () => {
    const old = (physicalCash: number) => {
      const d = reconcileDrawer({ openingCash: 0, entries: three, expenses: [], physicalCash });
      return day({ expectedCash: d.expectedCash, physicalCashDrawer: physicalCash, cashDifference: d.difference });
    };
    for (const counted of [17.675, 17.68, 17.67, 16.675]) expect(closingState(old(counted), three, [], 3)).toBe('open');
  });
});

describe('closingState', () => {
  const entries = [entry(100, 'cash'), entry(30, 'card')];
  const spent = [expense(10, 'cash')];
  /** إقفال كما تحفظه الشاشة */
  const close = (physicalCash: number, openingCash = 0, expenses = spent) => {
    const drawer = reconcileDrawer({ openingCash, entries, expenses, physicalCash });
    return {
      totalRevenue: 130, totalCash: 100, totalExpenses: expenses.reduce((sum, e) => sum + e.amount, 0),
      openingCash: drawer.openingCash, cashExpenses: drawer.cashExpenses, expectedCash: drawer.expectedCash, physicalCashDrawer: physicalCash, cashDifference: drawer.difference,
    } as DayClosing;
  };
  /** إقفال من إصدار قديم: فرقه = العدّ − إيراد النقد، بلا المصروفات */
  const legacy = (physicalCash: number, totalExpenses: number) =>
    ({ totalRevenue: 130, totalCash: 100, totalExpenses, openingCash: null, cashExpenses: null, expectedCash: null, physicalCashDrawer: physicalCash, cashDifference: physicalCash - 100 }) as unknown as DayClosing;

  it('tells a matched drawer from a difference', () => {
    expect(closingState(close(90), entries, spent)).toBe('matched');
    expect(closingState(close(85), entries, spent)).toBe('difference');
    expect(closingState(close(95), entries, spent)).toBe('difference');
  });

  it('is open once a cash expense became a bank one of the same amount', () => {
    for (const counted of [90, 85, 95]) expect(closingState(close(counted), entries, [expense(10, 'transfer')])).toBe('open');
  });

  it('counts the opening cash', () => {
    expect(closingState(close(290, 200), entries, spent)).toBe('matched');
    expect(closingState(close(280, 200), entries, spent)).toBe('difference');
    expect(closingState({ ...close(290, 200), openingCash: 150 }, entries, spent)).toBe('open');
  });

  it('is open without a count, or when the saved expected cash is not today\'s', () => {
    expect(closingState(undefined, entries, spent)).toBe('open');
    expect(closingState({ ...close(90), physicalCashDrawer: undefined }, entries, spent)).toBe('open');
    expect(closingState({ ...close(90), cashDifference: undefined }, entries, spent)).toBe('open');
    expect(closingState({ ...close(90), expectedCash: 80 }, entries, spent)).toBe('open');
  });

  it('trusts an old closing only when the day had no expenses', () => {
    expect(closingState(legacy(100, 0), entries, [])).toBe('matched');
    expect(closingState(legacy(95, 0), entries, [])).toBe('difference');
    for (const counted of [100, 90, 95]) {
      expect(closingState(legacy(counted, 10), entries, spent)).toBe('open');
      expect(closingState(legacy(counted, 10), entries, [expense(10)])).toBe('open');
      // لا يُعرف هل كان المصروف نقداً وقت الإقفال
      expect(closingState(legacy(counted, 10), entries, [expense(10, 'transfer')])).toBe('open');
    }
  });
});
