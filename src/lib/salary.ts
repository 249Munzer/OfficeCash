/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * رواتب الموظفين (دوال نقية): الفترات المستحقة، اعتمادها كسند، وحماية تغيير العقد.
 * - الشهري والأسبوعي مبلغ ثابت، والفترة الناقصة تُحسب بنسبة أيامها. الغياب لا يُخصم تلقائياً بل يظهر للمدير.
 * - اليومي = الأجر × أيام الحضور.
 * - كل فترة تبدأ من اليوم التالي لآخر سند راتب، فلا تتداخل فترتان ولا تسقط أيام بينهما.
 * التواريخ نصوص `YYYY-MM-DD`.
 */
import { AttendanceRecord, CompensationMode, Employee, EmployeeContract, PayCycle, Settlement, SettlementType } from '../types';
import { isMissingClockOut } from './attendance';
import { totalWorkedMinutes } from './employeeRecords';
import { getDateStringFrom } from './formatters';
import { nextVoucherNo, round2, unusedSettlementId } from './settlement';
import { DEFAULT_SETTLEMENT_FILTER, periodBounds } from './settlementFilters';

/** نفس حد المبلغ في قاعدة البيانات */
const MAX_AMOUNT = 1_000_000;

export interface SalaryDue {
  employeeId: string;
  employeeName: string;
  cycle: PayCycle;
  periodStart: string;
  periodEnd: string;
  /** false = فترة جارية لم تنتهِ بعد */
  complete: boolean;
  /** راتب الدورة كاملاً، أو أجر اليوم */
  fullSalary: number;
  amount: number;
  attendedDays: number;
  workedMinutes: number;
  missingClockOuts: number;
}

export function isSalarySettlement(s: Pick<Settlement, 'type'>): boolean {
  return s.type !== 'daily_commission';
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return getDateStringFrom(d);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const minDate = (a: string, b: string) => (a < b ? a : b);
const maxDate = (a: string, b: string) => (a > b ? a : b);

function hasSalary(contract?: EmployeeContract): contract is EmployeeContract {
  return !!contract && contract.mode !== 'percentage' && (contract.salaryAmount ?? 0) > 0;
}

/** أول يوم لم يدخل في سند راتب. */
function nextUnpaidDay(employee: Employee, settlements: Settlement[]): string | null {
  const from = employee.contract?.salaryFrom;
  if (!from) return null;
  return settlements.reduce(
    (start, s) =>
      s.employeeId === employee.id && isSalarySettlement(s) ? maxDate(start, addDays(s.periodEnd, 1)) : start,
    from
  );
}

function duesOf(employee: Employee, settlements: Settlement[], attendance: AttendanceRecord[], today: string): SalaryDue[] {
  const contract = employee.contract;
  if (!hasSalary(contract)) return [];
  // موقوف منذ إصدار سابق: لا يُعرف آخر يوم عمل له
  if (!employee.isActive && !contract.salaryTo) return [];
  let start = nextUnpaidDay(employee, settlements);
  if (!start) return [];

  const mine = attendance.filter((r) => r.employeeId === employee.id);
  const cycle = contract.salaryCycle ?? 'monthly';
  const salary = contract.salaryAmount ?? 0;
  const lastDay = contract.salaryTo;
  const yesterday = addDays(today, -1);

  const build = (periodStart: string, periodEnd: string, complete: boolean, amountFor: (attended: number) => number): SalaryDue => {
    const records = mine.filter((r) => r.date >= periodStart && r.date <= periodEnd);
    const attendedDays = new Set(records.map((r) => r.date)).size;
    return {
      employeeId: employee.id,
      employeeName: employee.name,
      cycle,
      periodStart,
      periodEnd,
      complete,
      fullSalary: salary,
      amount: round2(amountFor(attendedDays)),
      attendedDays,
      workedMinutes: totalWorkedMinutes(records, today),
      missingClockOuts: records.filter((r) => isMissingClockOut(r, today)).length,
    };
  };

  if (cycle === 'daily') {
    const finishedToday = mine.some((r) => r.date === today && r.status === 'done');
    const through = finishedToday ? today : yesterday;
    const end = lastDay ? minDate(lastDay, through) : through;
    return start <= end ? [build(start, end, true, (attended) => attended * salary)] : [];
  }

  const limit = lastDay ? minDate(lastDay, yesterday) : yesterday;
  const result: SalaryDue[] = [];
  while (start <= limit) {
    const bounds = periodBounds({ ...DEFAULT_SETTLEMENT_FILTER, period: cycle === 'weekly' ? 'week' : 'month' }, start);
    const from = start;
    const end = minDate(bounds.to!, limit);
    const share = daysBetween(from, end) / daysBetween(bounds.from!, bounds.to!);
    const complete = end === bounds.to || (!!lastDay && lastDay < today && end === lastDay);
    result.push(build(from, end, complete, () => salary * share));
    start = addDays(end, 1);
  }
  return result;
}

/** الفترات غير المصفّاة لكل موظف براتب، الأقدم أولاً. */
export function findSalaryDues(
  employees: Employee[],
  settlements: Settlement[],
  attendance: AttendanceRecord[],
  today: string
): SalaryDue[] {
  return employees.flatMap((e) => duesOf(e, settlements, attendance, today));
}

/** ما ينتظر قرار المدير: فترات انتهت ولها مبلغ. */
export function payableSalaryCount(dues: SalaryDue[]): number {
  return dues.filter((d) => d.complete && d.amount > 0).length;
}

/** موظفون براتب من إصدار سابق لم يُحدَّد لهم تاريخ بدء الاحتساب. */
export function missingSalaryStart(employees: Employee[]): Employee[] {
  return employees.filter((e) => e.isActive && hasSalary(e.contract) && !e.contract.salaryFrom);
}

const TYPE_BY_CYCLE: Record<PayCycle, SettlementType> = { daily: 'daily_salary', weekly: 'weekly', monthly: 'monthly' };

/**
 * اعتماد فترة راتب كسند معلّق. يُعاد الحساب من البيانات الحالية، وتُعتمد أقدم فترة فقط
 * لأن الفترة التالية تبدأ من نهاية آخر سند. المعرّف ثابت فلا يتكرر السند من جهازين.
 * @returns null إن تغيّرت الفترة أو كان المبلغ غير صالح
 */
export function approveSalaryDue(args: {
  due: SalaryDue;
  amount: number;
  employees: Employee[];
  settlements: Settlement[];
  attendance: AttendanceRecord[];
  today: string;
  now: string;
}): Settlement | null {
  const { due, settlements, today } = args;
  const amount = round2(args.amount);
  if (!(amount > 0) || amount > MAX_AMOUNT) return null;
  const employee = args.employees.find((e) => e.id === due.employeeId);
  const current = employee && duesOf(employee, settlements, args.attendance, today)[0];
  if (!current || current.periodStart !== due.periodStart || current.periodEnd !== due.periodEnd) return null;
  return {
    id: unusedSettlementId(`sal-${due.employeeId}-${due.periodStart}`, 0, settlements),
    employeeId: due.employeeId,
    employeeName: current.employeeName,
    type: TYPE_BY_CYCLE[current.cycle],
    periodStart: current.periodStart,
    periodEnd: current.periodEnd,
    // في سند الراتب: المبلغ المحسوب قبل تعديل المدير
    grossRevenue: current.amount,
    amount,
    commissionRate: 0,
    status: 'pending',
    voucherNo: nextVoucherNo(current.periodEnd, settlements),
    createdAt: args.now,
    createdBy: 'admin',
  };
}

/** راتب مستحق سيضيع أو يُحسب بالقيمة الجديدة لو حُفظ العقد الآن. */
export function salaryChangeBlock(
  original: Employee | undefined,
  next: EmployeeContract,
  settlements: Settlement[],
  attendance: AttendanceRecord[],
  today: string
): { amount: number } | null {
  if (!original || !hasSalary(original.contract)) return null;
  const before = original.contract;
  const dropped = next.mode === 'percentage' || (next.salaryCycle ?? 'monthly') !== (before.salaryCycle ?? 'monthly');
  if (!dropped && next.salaryAmount === before.salaryAmount) return null;
  const open = findSalaryDues([original], settlements, attendance, today).filter((d) => d.amount > 0 && (dropped || d.complete));
  return open.length > 0 ? { amount: round2(open.reduce((sum, d) => sum + d.amount, 0)) } : null;
}

/**
 * مجموع الراتب غير المصفّى الذي يسقط من المستحقات لو صار هذا تاريخ البداية (بلا تاريخ: يسقط كله).
 * يُقاس كما سيكون غداً، حتى يدخل أجر اليوم الجاري الذي لم ينتهِ بعد.
 */
export function salaryLostByStart(
  original: Employee | undefined,
  nextStart: string | undefined,
  settlements: Settlement[],
  attendance: AttendanceRecord[],
  today: string
): number {
  if (!original?.contract) return 0;
  const tomorrow = addDays(today, 1);
  const owed = (salaryFrom: string | undefined) =>
    duesOf({ ...original, contract: { ...original.contract!, salaryFrom } }, settlements, attendance, tomorrow).reduce((sum, d) => sum + d.amount, 0);
  return Math.max(0, round2(owed(original.contract.salaryFrom) - owed(nextStart)));
}

/** تاريخ بدء الراتب عند حفظ العقد. العقد القديم بلا تاريخ يبقى كذلك حتى يحدده المدير. */
export function salaryStartOnSave(
  previous: EmployeeContract | undefined,
  nextMode: CompensationMode,
  chosen: string | undefined,
  today: string
): string | undefined {
  if (nextMode === 'percentage') return undefined;
  if (chosen) return chosen;
  return previous && previous.mode !== 'percentage' ? undefined : today;
}

/**
 * إيقاف الموظف يثبّت آخر يوم راتب، وتفعيله يبدأ احتساباً جديداً من اليوم.
 * @returns null إن بقي راتب غير مصفّى عن المدة السابقة (تفعيله الآن يُسقطه)
 */
export function toggleEmployeeActive(
  employee: Employee,
  settlements: Settlement[],
  attendance: AttendanceRecord[],
  today: string
): Employee | null {
  const { contract } = employee;
  if (!hasSalary(contract)) return { ...employee, isActive: !employee.isActive };
  if (employee.isActive) return { ...employee, isActive: false, contract: { ...contract, salaryTo: today } };

  const { salaryTo, ...rest } = contract;
  if (!salaryTo || salaryTo === today) return { ...employee, isActive: true, contract: rest };
  if (findSalaryDues([employee], settlements, attendance, today).some((d) => d.amount > 0)) return null;
  return { ...employee, isActive: true, contract: { ...rest, salaryFrom: today } };
}
