import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTLEMENT_FILTER, filterSettlements, periodBounds, totalsByEmployee } from './settlementFilters';
import { Settlement } from '../types';

const TODAY = '2026-12-25';
const s = (id: string, over: Partial<Settlement> = {}): Settlement => ({
  id,
  employeeId: 'emp-1',
  employeeName: 'أحمد',
  type: 'daily_commission',
  periodStart: '2026-12-20',
  periodEnd: '2026-12-20',
  grossRevenue: 100,
  amount: 25,
  commissionRate: 0.25,
  status: 'pending',
  voucherNo: id,
  createdAt: '2026-12-20T17:00:00.000Z',
  createdBy: 'emp-1',
  ...over,
});
const ids = (list: Settlement[]) => list.map((x) => x.id);

describe('filterSettlements', () => {
  it("month period keeps settlements whose periodEnd is in today's month", () => {
    const list = [s('in', { periodEnd: '2026-12-01' }), s('out', { periodEnd: '2026-11-30' })];
    expect(ids(filterSettlements(list, DEFAULT_SETTLEMENT_FILTER, TODAY))).toEqual(['in']);
  });

  it('week period starts Saturday', () => {
    const week = { ...DEFAULT_SETTLEMENT_FILTER, period: 'week' as const };
    expect(periodBounds(week, TODAY)).toEqual({ from: '2026-12-19', to: '2026-12-25' });
    expect(periodBounds(week, '2026-12-19').from).toBe('2026-12-19');
    expect(periodBounds(week, '2027-01-01').from).toBe('2026-12-26');
  });

  it('status and employee filters combine', () => {
    const list = [
      s('a', { status: 'paid' }),
      s('b', { status: 'paid', employeeId: 'emp-2' }),
      s('c', { employeeId: 'emp-2' }),
    ];
    const f = { ...DEFAULT_SETTLEMENT_FILTER, employeeId: 'emp-2', status: 'paid' as const };
    expect(ids(filterSettlements(list, f, TODAY))).toEqual(['b']);
  });

  it('unpaid status covers pending and confirmed', () => {
    const list = [s('a', { status: 'paid' }), s('b'), s('c', { status: 'confirmed' })];
    const f = { ...DEFAULT_SETTLEMENT_FILTER, status: 'unpaid' as const };
    expect(ids(filterSettlements(list, f, TODAY)).sort()).toEqual(['b', 'c']);
  });

  it('unpaid sorted first, then newest createdAt', () => {
    const list = [
      s('paid-new', { status: 'paid', createdAt: '2026-12-24T00:00:00Z' }),
      s('old', { createdAt: '2026-12-10T00:00:00Z' }),
      s('new', { status: 'confirmed', createdAt: '2026-12-20T00:00:00Z' }),
    ];
    expect(ids(filterSettlements(list, DEFAULT_SETTLEMENT_FILTER, TODAY))).toEqual(['new', 'old', 'paid-new']);
    expect(ids(list)).toEqual(['paid-new', 'old', 'new']);
  });

  it('sorts old records without createdAt last instead of crashing', () => {
    const list = [s('none', { createdAt: null as unknown as string }), s('dated')];
    expect(ids(filterSettlements(list, DEFAULT_SETTLEMENT_FILTER, TODAY))).toEqual(['dated', 'none']);
  });

  it('custom range tolerates inverted and empty bounds', () => {
    const list = [s('d10', { periodEnd: '2026-12-10' }), s('d20'), s('d01', { periodEnd: '2026-12-01' })];
    const custom = (from?: string, to?: string) =>
      ids(filterSettlements(list, { ...DEFAULT_SETTLEMENT_FILTER, period: 'custom', from, to }, TODAY)).sort();
    expect(custom('2026-12-20', '2026-12-10')).toEqual(['d10', 'd20']);
    expect(custom('2026-12-10', '')).toEqual(['d10', 'd20']);
    expect(custom('', '')).toEqual(['d01', 'd10', 'd20']);
  });
});

describe('totalsByEmployee', () => {
  it('sums total/unpaid/paid and sorts by unpaid', () => {
    const list = [
      s('x', { employeeId: 'emp-2', employeeName: 'بدر', amount: 1 }),
      s('a', { amount: 10 }),
      s('b', { amount: 5, status: 'confirmed' }),
      s('c', { amount: 20, status: 'paid' }),
    ];
    const totals = totalsByEmployee(list);
    expect(totals[0]).toEqual({ employeeId: 'emp-1', employeeName: 'أحمد', total: 35, unpaid: 15, paid: 20, count: 3 });
    expect(totals[1].employeeId).toBe('emp-2');
  });
});
