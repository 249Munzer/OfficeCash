import { describe, it, expect } from 'vitest';
import { AttendanceRecord, Employee, EmployeeContract, Settlement } from '../types';
import {
  approveSalaryDue,
  findSalaryDues,
  isSalarySettlement,
  missingSalaryStart,
  payableSalaryCount,
  salaryChangeBlock,
  salaryLostByStart,
  salaryStartOnSave,
  toggleEmployeeActive,
} from './salary';

const TODAY = '2026-12-25'; // جمعة
const emp = (contract: Partial<EmployeeContract>, over: Partial<Employee> = {}): Employee => ({
  id: 'e1', name: 'خالد', username: 'k', passwordPin: 'x', color: '#000', isActive: true, createdAt: '2026-01-01',
  contract: { mode: 'salary', salaryAmount: 3100, salaryCycle: 'monthly', salaryFrom: '2026-12-01', ...contract },
  ...over,
});
const att = (date: string, over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  id: `a-${date}`, employeeId: 'e1', date, clockIn: '08:00:00', clockOut: '16:00:00', breaks: [], status: 'done', createdAt: date, ...over,
});
const sal = (periodStart: string, periodEnd: string): Settlement => ({
  id: `sal-e1-${periodStart}`, employeeId: 'e1', employeeName: 'خالد', type: 'monthly', periodStart, periodEnd, grossRevenue: 1, amount: 1,
  commissionRate: 0, status: 'pending', voucherNo: 'V', createdAt: `${periodEnd}T10:00:00.000Z`, createdBy: 'admin',
});
const dues = (e: Employee, s: Settlement[] = [], a: AttendanceRecord[] = [], today = TODAY) => findSalaryDues([e], s, a, today);

describe('findSalaryDues', () => {
  it('lists each finished month in full and the running month prorated through yesterday', () => {
    const r = dues(emp({ salaryFrom: '2026-10-01' }));
    expect(r.map((d) => [d.periodStart, d.periodEnd, d.amount, d.complete])).toEqual([
      ['2026-10-01', '2026-10-31', 3100, true],
      ['2026-11-01', '2026-11-30', 3100, true],
      ['2026-12-01', '2026-12-24', 2400, false],
    ]);
  });

  it('prorates the first month for someone hired mid-month', () => {
    const [first] = dues(emp({ salaryFrom: '2026-10-22' }));
    expect(first).toMatchObject({ periodStart: '2026-10-22', periodEnd: '2026-10-31', amount: 1000, fullSalary: 3100, complete: true });
  });

  it('uses Saturday-to-Friday weeks', () => {
    const r = dues(emp({ salaryCycle: 'weekly', salaryAmount: 700, salaryFrom: '2026-12-12' }));
    expect(r.map((d) => [d.periodStart, d.periodEnd, d.amount, d.complete])).toEqual([
      ['2026-12-12', '2026-12-18', 700, true],
      ['2026-12-19', '2026-12-24', 600, false],
    ]);
  });

  it('pays a daily wage per attended day, counting today only after clock-out', () => {
    const e = emp({ salaryCycle: 'daily', salaryAmount: 100, salaryFrom: '2026-12-20' });
    const days = [att('2026-12-19'), att('2026-12-21'), att('2026-12-22', { clockOut: undefined, status: 'working' })];
    expect(dues(e, [], [...days, att(TODAY, { clockOut: undefined, status: 'working' })])).toMatchObject([
      { periodStart: '2026-12-20', periodEnd: '2026-12-24', attendedDays: 2, amount: 200, complete: true, missingClockOuts: 1 },
    ]);
    expect(dues(e, [], [...days, att(TODAY)])[0]).toMatchObject({ periodEnd: TODAY, attendedDays: 3, amount: 300 });
  });

  it('continues from the day after the last salary voucher, without a gap or an overlap', () => {
    const r = dues(emp({ salaryFrom: '2026-10-01' }), [sal('2026-10-01', '2026-11-10')]);
    expect(r[0]).toMatchObject({ periodStart: '2026-11-11', periodEnd: '2026-11-30', amount: 2066.67 });
  });

  it('ignores commission vouchers when finding where salary stopped', () => {
    const r = dues(emp({ mode: 'percentage_and_salary', salaryFrom: '2026-11-01' }), [{ ...sal('2026-12-20', '2026-12-20'), type: 'daily_commission' }]);
    expect(r[0].periodStart).toBe('2026-11-01');
  });

  it('reports attendance next to the pay without deducting absences', () => {
    const [d] = dues(emp({ salaryFrom: '2026-11-01' }), [], [att('2026-11-02'), att('2026-11-03', { breaks: [{ start: '12:00:00', end: '13:00:00' }] })]);
    expect(d).toMatchObject({ attendedDays: 2, workedMinutes: 900, amount: 3100 });
  });

  it('returns nothing without a start date, for commission-only staff, or on the first day', () => {
    expect(dues(emp({ salaryFrom: undefined }))).toEqual([]);
    expect(dues(emp({ mode: 'percentage' }))).toEqual([]);
    expect(dues(emp({ salaryFrom: TODAY }))).toEqual([]);
  });

  it('stops at the day the employee was disabled and treats that period as finished', () => {
    const r = dues(emp({ salaryFrom: '2026-12-01', salaryTo: '2026-12-10' }, { isActive: false }));
    expect(r).toMatchObject([{ periodStart: '2026-12-01', periodEnd: '2026-12-10', amount: 1000, complete: true }]);
    expect(dues(emp({}, { isActive: false }))).toEqual([]);
  });
});

describe('approveSalaryDue', () => {
  const args = { employees: [emp({ salaryFrom: '2026-10-01' })], settlements: [] as Settlement[], attendance: [], today: TODAY, now: 'NOW' };

  it('creates a pending voucher that keeps the calculated salary beside the approved amount', () => {
    const due = dues(args.employees[0])[0];
    const s = approveSalaryDue({ ...args, due, amount: 2900 })!;
    expect(s).toMatchObject({ id: 'sal-e1-2026-10-01', type: 'monthly', status: 'pending', grossRevenue: 3100, amount: 2900, commissionRate: 0, createdBy: 'admin' });
    expect(isSalarySettlement(s)).toBe(true);
  });

  it('does not reuse an id that another voucher already holds', () => {
    const taken = { ...sal('2026-10-01', '2026-10-31'), type: 'daily_commission' as const };
    const s = approveSalaryDue({ ...args, settlements: [taken], due: dues(args.employees[0])[0], amount: 100 })!;
    expect(s.id).toBe('sal-e1-2026-10-01-1');
  });

  it('refuses a later period while an older one is open, a repeated approval, and a bad amount', () => {
    const [first, second] = dues(args.employees[0]);
    expect(approveSalaryDue({ ...args, due: second, amount: 100 })).toBeNull();
    const s = approveSalaryDue({ ...args, due: first, amount: first.amount })!;
    expect(approveSalaryDue({ ...args, settlements: [s], due: first, amount: 100 })).toBeNull();
    for (const amount of [0, -5, NaN, 1000001]) expect(approveSalaryDue({ ...args, due: first, amount })).toBeNull();
  });
});

describe('salary contract changes', () => {
  it('blocks dropping the salary or changing its cycle while any day is unpaid', () => {
    const e = emp({});
    expect(salaryChangeBlock(e, { mode: 'percentage' }, [], [], TODAY)).toMatchObject({ amount: 2400 });
    expect(salaryChangeBlock(e, { ...e.contract!, salaryCycle: 'weekly' }, [], [], TODAY)).not.toBeNull();
    expect(salaryChangeBlock(e, { mode: 'percentage' }, [sal('2026-12-01', '2026-12-24')], [], TODAY)).toBeNull();
  });

  it('blocks a raise only while finished periods are unpaid', () => {
    const raise = (e: Employee) => salaryChangeBlock(e, { ...e.contract!, salaryAmount: 4000 }, [], [], TODAY);
    expect(raise(emp({}))).toBeNull();
    expect(raise(emp({ salaryFrom: '2026-11-01' }))).toMatchObject({ amount: 3100 });
  });

  it('reports the unpaid salary that a new start date would drop', () => {
    const e = emp({ salaryFrom: '2026-11-01' }); // 3100 + 2400
    expect(salaryLostByStart(e, '2026-12-01', [], [], TODAY)).toBe(3100);
    expect(salaryLostByStart(e, '2026-12-11', [], [], TODAY)).toBe(4100);
    expect(salaryLostByStart(e, undefined, [], [], TODAY)).toBe(5600); // يشمل أجر اليوم الجاري
    expect(salaryLostByStart(e, '2026-11-01', [], [], TODAY)).toBe(0);
    expect(salaryLostByStart(e, '2026-10-01', [], [], TODAY)).toBe(0);
  });

  it('counts the running day as lost when the start moves past it', () => {
    const working = att(TODAY, { clockOut: undefined, status: 'working' });
    const daily = emp({ salaryCycle: 'daily', salaryAmount: 100, salaryFrom: TODAY });
    expect(salaryLostByStart(daily, '2026-12-26', [], [working], TODAY)).toBe(100);
    expect(salaryLostByStart(daily, undefined, [], [working], TODAY)).toBe(100);
    expect(salaryLostByStart(daily, '2026-12-26', [], [att(TODAY)], TODAY)).toBe(100);
    expect(salaryLostByStart(daily, '2026-12-26', [], [], TODAY)).toBe(0); // لم يحضر
    expect(salaryLostByStart(emp({ salaryFrom: TODAY }), '2026-12-26', [], [], TODAY)).toBe(100);
    expect(salaryLostByStart(emp({ salaryCycle: 'weekly', salaryAmount: 700, salaryFrom: TODAY }), '2026-12-26', [], [], TODAY)).toBe(100);
  });

  it('keeps the running day when the start moves to today, and never asks for an earlier date', () => {
    const attendance = [att('2026-12-24'), att(TODAY, { clockOut: undefined, status: 'working' })];
    for (const [salaryCycle, salaryAmount] of [['daily', 100], ['weekly', 700], ['monthly', 3100]] as const) {
      const e = emp({ salaryCycle, salaryAmount, salaryFrom: '2026-12-24' });
      expect(salaryLostByStart(e, TODAY, [], attendance, TODAY)).toBe(100); // أمس فقط
      expect(salaryLostByStart(e, '2026-12-20', [], attendance, TODAY)).toBe(0);
    }
  });

  it('loses nothing when the skipped days are already in a voucher or never had a salary', () => {
    const e = emp({ salaryFrom: '2026-11-01' });
    expect(salaryLostByStart(e, '2026-12-01', [sal('2026-11-01', '2026-11-30')], [], TODAY)).toBe(0);
    expect(salaryLostByStart(emp({ salaryFrom: undefined }), '2026-12-01', [], [], TODAY)).toBe(0);
    expect(salaryLostByStart(emp({ mode: 'percentage' }), '2026-12-20', [], [], TODAY)).toBe(0);
    expect(salaryLostByStart(undefined, TODAY, [], [], TODAY)).toBe(0);
  });

  it('starts a new salary today unless a date is chosen, and leaves old contracts undated', () => {
    expect(salaryStartOnSave({ mode: 'percentage' }, 'salary', undefined, TODAY)).toBe(TODAY);
    expect(salaryStartOnSave({ mode: 'percentage' }, 'salary', '2026-12-10', TODAY)).toBe('2026-12-10');
    expect(salaryStartOnSave({ mode: 'salary' }, 'salary', undefined, TODAY)).toBeUndefined();
    expect(salaryStartOnSave({ mode: 'salary', salaryFrom: '2026-01-01' }, 'percentage', '2026-01-01', TODAY)).toBeUndefined();
  });

  it('records the last day when disabled, and refuses to re-enable while salary is unpaid', () => {
    const off = toggleEmployeeActive(emp({}), [], [], '2026-12-10')!;
    expect(off).toMatchObject({ isActive: false, contract: { salaryTo: '2026-12-10' } });
    expect(toggleEmployeeActive(off, [], [], TODAY)).toBeNull();
    const on = toggleEmployeeActive(off, [sal('2026-12-01', '2026-12-10')], [], TODAY)!;
    expect(on.contract).toMatchObject({ salaryFrom: TODAY });
    expect(on.contract!.salaryTo).toBeUndefined();
    const same = toggleEmployeeActive(off, [], [], '2026-12-10')!;
    expect(same.contract).toMatchObject({ salaryFrom: '2026-12-01' });
    expect(toggleEmployeeActive(emp({ mode: 'percentage', salaryFrom: undefined }), [], [], TODAY)!.contract!.salaryTo).toBeUndefined();
  });

  it('lists salaried staff without a start date, and counts only finished payable periods', () => {
    const undated = emp({ salaryFrom: undefined });
    expect(missingSalaryStart([undated, emp({}), emp({ mode: 'percentage', salaryFrom: undefined })])).toEqual([undated]);
    expect(payableSalaryCount(dues(emp({ salaryFrom: '2026-10-01' })))).toBe(2);
  });
});
