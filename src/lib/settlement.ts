/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * محرك الاستحقاقات والتصفية — دوال نقية قابلة للاختبار:
 * حساب عمولة الموظف من معاملاته، إنشار تصفية يومية، توليد رقم توثيقي،
 * ومحفظة الموظف (مستحق / معلّق / مدفوع).
 * @module lib/settlement
 */
import { CompensationMode, Employee, EmployeeContract, FinancialEntry, Settlement } from '../types';

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * حساب الصافي الصحيح بعد الخصم:
 * الصافي = إجمالي الإيرادات - إجمالي المصروفات - مستحقات الموظفين
 * تُستخدم هذه الدالة في جميع المكونات (Dashboard, DayClosingManager, ReportsScreen, PrintableReport)
 * لضمان توحيد حساب الصافي ومنع الارتباك المالي.
 * @param revenue - إجمالي الإيرادات
 * @param expenses - إجمالي المصروفات
 * @param commission - إجمالي مستحقات الموظفين
 * @returns الصافي بعد جميع الخصومات (مُدوّر إلى رقمين عشريين)
 */
export function computeNetIncome(revenue: number, expenses: number, commission: number, decimals = 2): number {
  const scale = 10 ** decimals;
  return Math.round((revenue - expenses - commission + Number.EPSILON) * scale) / scale;
}

/**
 * حساب استحقاق النسبة: إجمالي معاملات الموظف × نسبة العمولة (عدد عشري).
 */
export function computeCommission(entries: FinancialEntry[], rate: number): number {
  if (!entries || entries.length === 0) return 0;
  if (!rate || rate <= 0) return 0;
  const total = entries.reduce((sum, e) => sum + e.amount, 0);
  return round2(total * rate);
}

/**
 * توليد رقم توثيقي تسلسلي لتصفية بتاريخ محدد: `SF-YYYYMMDD-NNN`.
 */
export function voucherNoFor(date: string, seq: number): string {
  const clean = date.replace(/-/g, '');
  return `SF-${clean}-${String(seq + 1).padStart(3, '0')}`;
}

/**
 * رقم توثيقي تالٍ بحسب عدد تصفيات اليوم الموجود بالفعل (يمنع التكرار).
 */
export function nextVoucherNo(date: string, settlements: Settlement[]): string {
  const todaySettlements = settlements.filter(
    (s) => s.periodEnd === date || (s.createdAt && s.createdAt.slice(0, 10) === date)
  );
  return voucherNoFor(date, todaySettlements.length);
}

/** هل الموظف مؤهل لاستحقاق نسبة من المعاملات؟ */
export function isEligibleForDailyCommission(employee: Employee): boolean {
  const mode = employee.contract?.mode ?? 'percentage';
  return mode === 'percentage' || mode === 'percentage_and_salary';
}

/** نسبة العمولة الفعلية للموظف (افتراضية 25%، ضمن [0,1]). */
export function commissionRateForEmployee(employee: Employee): number {
  const rate = employee.contract?.commissionRate ?? 0.25;
  if (typeof rate !== 'number' || !isFinite(rate)) return 0.25;
  return Math.min(1, Math.max(0, rate));
}

export interface BuildDailySettlementArgs {
  employee: Employee;
  entries: FinancialEntry[];
  date: string;
  voucherNo: string;
  createdAt: string;
}

/**
 * بناء تصفية يومية للنسبة: يُحسب المستحق تلقائياً من معاملات الموظف،
 * وتُعاد بحالة `pending` (لا تُخصم حتى يؤكد الموظف الاستلام).
 */
export function buildDailySettlement(args: BuildDailySettlementArgs): Settlement {
  const rate = commissionRateForEmployee(args.employee);
  const grossRevenue = args.entries.reduce((sum, e) => sum + e.amount, 0);
  const amount = round2(grossRevenue * rate);
  return {
    id: `set-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    employeeId: args.employee.id,
    employeeName: args.employee.name,
    type: 'daily_commission',
    periodStart: args.date,
    periodEnd: args.date,
    grossRevenue,
    amount,
    commissionRate: rate,
    status: 'pending',
    voucherNo: args.voucherNo,
    createdAt: args.createdAt,
    createdBy: args.employee.id,
  };
}

/** مجموع ما سبقت تصفيته لموظف في يوم معيّن (بأي حالة: معلّقة/مؤكَّدة/مدفوعة). */
export function settledForDay(
  settlements: Settlement[],
  employeeId: string,
  date: string
): { amount: number; gross: number; count: number } {
  let amount = 0;
  let gross = 0;
  let count = 0;
  for (const s of settlements) {
    if (s.employeeId !== employeeId || s.type !== 'daily_commission' || s.periodEnd !== date) continue;
    amount += s.amount || 0;
    gross += s.grossRevenue || 0;
    count += 1;
  }
  return { amount: round2(amount), gross: round2(gross), count };
}

/**
 * معرّف غير مستعمل: `base` ثم `base-1` ثم `base-2`… يبدأ من `count` أو مما بعد أعلى رقم محفوظ، أيهما أكبر.
 * الحفظ يستبدل الصف ذا المعرّف نفسه، فإعادة معرّف مستعمل تمحو سنداً قائماً (قد يكون مدفوعاً).
 * العملية الرئيسية تطبّق القاعدة نفسها (electron/permissions.js)، وأي تغيير هنا يلزم هناك.
 */
export function unusedSettlementId(base: string, count: number, settlements: Pick<Settlement, 'id'>[]): string {
  // نسخة مستوردة قد تحمل سنداً بلا معرّف: لا يُقارن به، ولا يوقف إصدار السندات
  const used = new Set(settlements.map((s) => s.id).filter((id) => typeof id === 'string'));
  let seq = count;
  for (const id of used) {
    if (id === base) seq = Math.max(seq, 1);
    // ستة أرقام تكفي أي يوم؛ الأطول معرّف غريب لا يُعتمد عليه في العدّ
    else if (id.startsWith(`${base}-`) && /^\d{1,6}$/.test(id.slice(base.length + 1))) seq = Math.max(seq, Number(id.slice(base.length + 1)) + 1);
  }
  const idFor = (n: number) => (n === 0 ? base : `${base}-${n}`);
  while (used.has(idFor(seq))) seq += 1;
  return idFor(seq);
}

/**
 * معرّف ثابت لتصفية يوم موظف: جهازان يُنشئان نفس التصفية وهما غير متصلين يحصلان على نفس المعرّف،
 * فتتحد عند المزامنة بدل أن تظهر تصفيتان (صرف مزدوج).
 */
export function nextDailySettlementId(employeeId: string, date: string, settlements: Settlement[]): string {
  return unusedSettlementId(`set-${employeeId}-${date}`, settledForDay(settlements, employeeId, date).count, settlements);
}

/**
 * التصفية المتبقية لموظف عن يوم: النسبة من إيراده الذي لم يدخل في أي تصفية (بأي حالة).
 * المقارنة بالإيراد لا بالمبلغ كما في findUnsettledDays: تغيير النسبة لا يعيد فتح ما صُفّي بالنسبة القديمة.
 * سابقاً: تصفية "مدفوعة" لم تكن تُحتسب، فيُنشئ إقفال اليوم تصفية ثانية بكامل المبلغ (صرف مزدوج)،
 * وتصفية "معلّقة" كانت تمنع احتساب معاملات أُضيفت بعدها (نقص في المستحق).
 * @returns null إن لم يتبقَّ شيء
 */
export function buildRemainingDailySettlement(
  args: BuildDailySettlementArgs & { settlements: Settlement[]; createdBy?: string }
): Settlement | null {
  const rate = commissionRateForEmployee(args.employee);
  const gross = round2(args.entries.reduce((sum, e) => sum + e.amount, 0));
  const settled = settledForDay(args.settlements, args.employee.id, args.date);
  const grossRevenue = round2(Math.max(0, gross - settled.gross));
  const amount = round2(grossRevenue * rate);
  if (amount <= 0) return null;
  return {
    id: nextDailySettlementId(args.employee.id, args.date, args.settlements),
    employeeId: args.employee.id,
    employeeName: args.employee.name,
    type: 'daily_commission',
    periodStart: args.date,
    periodEnd: args.date,
    grossRevenue,
    amount,
    commissionRate: rate,
    status: 'pending',
    voucherNo: args.voucherNo,
    createdAt: args.createdAt,
    createdBy: args.createdBy ?? args.employee.id,
  };
}

/** هل توجد تصفية يومية قائمة (غير مدفوعة) لنفس الموظف في نفس اليوم؟ */
export function hasPendingDailySettlement(settlements: Settlement[], employeeId: string, date: string): boolean {
  return settlements.some(
    (s) => s.employeeId === employeeId && s.type === 'daily_commission' && s.periodEnd === date && s.status !== 'paid'
  );
}

/**
 * إجمالي مستحقات النسبة عن معاملات (فترة/يوم) معيّنة، لكل موظف ويوم له معاملات فيها:
 * مبالغ سندات النسبة كما صدرت (فلا يغيّرها تعديل العقد أو إيقاف الموظف أو حذفه)،
 * زائد نسبة العقد الحالي على الإيراد الذي لم يدخل في سند.
 * تطابق مجموع سندات اليوم بعد إقفاله.
 */
export function commissionTotalForEntries(
  entries: FinancialEntry[],
  employees: Employee[],
  settlements: Settlement[]
): number {
  const days = new Set(entries.map((e) => `${e.employeeId}|${e.date}`));
  const settled = settlements
    .filter((s) => s.type === 'daily_commission' && days.has(`${s.employeeId}|${s.periodEnd}`))
    .reduce((sum, s) => sum + (s.amount || 0), 0);
  // تاريخ بعيد حتى يدخل اليوم الجاري
  const unsettled = findUnsettledDays(entries, employees, settlements, '9999-12-31').reduce((sum, d) => sum + d.remainingAmount, 0);
  return round2(settled + unsettled);
}

export interface BuildDayCloseSettlementsArgs {
  entries: FinancialEntry[];
  employees: Employee[];
  settlements: Settlement[];
  date: string;
  now: string;
}

/**
 * إنشار تصفيات اليوم تلقائياً عند إقفال اليوم من الإدارة:
 * لكل موظف مؤهَّل للنسبة (ولو أُوقف أثناء اليوم)، لديه معاملات اليوم وبمستحقات أكبر من صفر،
 * وليس لديه تصفية يومية قائمة لنفس اليوم — تُنشأ تصفية بحالة `pending`.
 * لا تُنشأ تصفية لمن أنهى دوامه يدوياً مسبقاً (تُمنع التكرار).
 */
export function buildDayCloseSettlements(args: BuildDayCloseSettlementsArgs): Settlement[] {
  const { entries, employees, settlements, date, now } = args;

  const byEmployee = new Map<string, FinancialEntry[]>();
  for (const e of entries) {
    if (e.date !== date) continue;
    const arr = byEmployee.get(e.employeeId) ?? [];
    arr.push(e);
    byEmployee.set(e.employeeId, arr);
  }

  const todaySettlementsCount = settlements.filter(
    (s) => s.periodEnd === date || (s.createdAt && s.createdAt.slice(0, 10) === date)
  ).length;
  let seq = todaySettlementsCount;

  const result: Settlement[] = [];
  for (const emp of employees) {
    if (!isEligibleForDailyCommission(emp)) continue;

    const empEntries = byEmployee.get(emp.id) ?? [];
    if (empEntries.length === 0) continue;

    // المتبقي فقط بعد خصم كل ما سبقت تصفيته لنفس اليوم (يمنع التكرار والصرف المزدوج)
    const remaining = buildRemainingDailySettlement({
      employee: emp,
      entries: empEntries,
      settlements,
      date,
      voucherNo: voucherNoFor(date, seq),
      createdAt: now,
      createdBy: 'system',
    });
    if (!remaining) continue;
    result.push(remaining);
    seq += 1;
  }
  return result;
}

/** تاريخ بداية النسبة عند حفظ عقد: يُسجَّل عند ترك الراتب، ويبقى بين أنواع النسبة، ويُلغى مع الراتب. */
export function commissionStart(
  previous: EmployeeContract | undefined,
  nextMode: CompensationMode,
  today: string
): string | undefined {
  if (nextMode === 'salary') return undefined;
  return previous?.mode === 'salary' ? today : previous?.commissionFrom;
}

/** يوم سابق لبداية استحقاق النسبة (غطّاه الراتب). */
function beforeCommission(employee: Employee, date: string): boolean {
  const from = employee.contract?.commissionFrom;
  return !!from && date < from;
}

export interface UnsettledDay {
  employeeId: string;
  employeeName: string;
  date: string;
  entriesCount: number;
  /** إيراد اليوم كاملاً */
  gross: number;
  /** المستحق عن الإيراد الذي لم يدخل في أي تصفية */
  remainingAmount: number;
}

/**
 * أيام سابقة انتهت دون تصفية (لا إنهاء دوام ولا إقفال يوم)، كلياً أو جزئياً.
 * المقارنة بالإيراد المُصفّى لا بالمبلغ: رفع نسبة الموظف لاحقاً لا يعيد فتح أيام صُفّيت بالنسبة القديمة.
 * تشمل الموظف الموقوف لأن مستحقه عن عمل سابق يبقى قائماً.
 */
export function findUnsettledDays(
  entries: FinancialEntry[],
  employees: Employee[],
  settlements: Settlement[],
  today: string
): UnsettledDay[] {
  const eligible = new Map(employees.filter(isEligibleForDailyCommission).map((e) => [e.id, e]));

  const settledGross = new Map<string, number>();
  for (const s of settlements) {
    if (s.type !== 'daily_commission') continue;
    const key = `${s.employeeId}|${s.periodEnd}`;
    settledGross.set(key, (settledGross.get(key) ?? 0) + (s.grossRevenue || 0));
  }

  const days = new Map<string, UnsettledDay>();
  for (const e of entries) {
    if (e.date >= today) continue;
    const employee = eligible.get(e.employeeId);
    if (!employee || beforeCommission(employee, e.date)) continue;
    const key = `${e.employeeId}|${e.date}`;
    const day = days.get(key) ?? {
      employeeId: employee.id,
      employeeName: employee.name,
      date: e.date,
      entriesCount: 0,
      gross: 0,
      remainingAmount: 0,
    };
    day.entriesCount += 1;
    day.gross += e.amount;
    days.set(key, day);
  }

  const result: UnsettledDay[] = [];
  for (const [key, day] of days) {
    const gross = round2(day.gross);
    const remainingGross = round2(gross - (settledGross.get(key) ?? 0));
    const rate = commissionRateForEmployee(eligible.get(day.employeeId)!);
    const remainingAmount = round2(remainingGross * rate);
    if (remainingAmount > 0) result.push({ ...day, gross, remainingAmount });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, 'ar'));
}

/**
 * اعتماد أيام سابقة غير مُصفّاة: تصفية `pending` لكل يوم عن الإيراد غير المُصفّى فقط.
 * يُعاد الحساب من المعاملات والتصفيات الحالية، فاليوم الذي صُفّي في الأثناء (جهاز آخر) يُتجاهل.
 */
export function approveUnsettledDays(args: {
  days: UnsettledDay[];
  entries: FinancialEntry[];
  employees: Employee[];
  settlements: Settlement[];
  now: string;
}): Settlement[] {
  const wanted = new Set(args.days.map((d) => `${d.employeeId}|${d.date}`));
  const byDay = new Map<string, FinancialEntry[]>();
  for (const e of args.entries) {
    const key = `${e.employeeId}|${e.date}`;
    if (!wanted.has(key)) continue;
    const list = byDay.get(key) ?? [];
    list.push(e);
    byDay.set(key, list);
  }

  const working = [...args.settlements];
  const created: Settlement[] = [];
  for (const day of args.days) {
    const employee = args.employees.find((e) => e.id === day.employeeId);
    const dayEntries = byDay.get(`${day.employeeId}|${day.date}`);
    if (!employee || !dayEntries || beforeCommission(employee, day.date)) continue;

    const settled = settledForDay(working, day.employeeId, day.date);
    const base = buildDailySettlement({
      employee,
      entries: dayEntries,
      date: day.date,
      voucherNo: nextVoucherNo(day.date, working),
      createdAt: args.now,
    });
    const grossRevenue = round2(base.grossRevenue - settled.gross);
    const amount = round2(grossRevenue * base.commissionRate);
    if (amount <= 0) continue;

    const settlement: Settlement = {
      ...base,
      id: nextDailySettlementId(day.employeeId, day.date, working),
      grossRevenue,
      amount,
      createdBy: 'admin',
    };
    working.push(settlement);
    created.push(settlement);
  }
  return created;
}

export interface EmployeeWallet {
  earnedTotal: number;
  pendingTotal: number;
  confirmedTotal: number;
  paidTotal: number;
  pendingCount: number;
}

/**
 * محفظة الاستحقاق: إجمالي مستحق، قيد الانتظار (غير مؤكَّد)، مؤكَّد، ومدفوع.
 */
export function employeeWallet(settlements: Settlement[], employeeId: string): EmployeeWallet {
  const mine = settlements.filter((s) => s.employeeId === employeeId);
  const pendingTotal = mine.filter((s) => s.status === 'pending').reduce((sum, s) => sum + s.amount, 0);
  const confirmedTotal = mine.filter((s) => s.status === 'confirmed').reduce((sum, s) => sum + s.amount, 0);
  const paidTotal = mine.filter((s) => s.status === 'paid').reduce((sum, s) => sum + s.amount, 0);
  return {
    earnedTotal: round2(mine.reduce((sum, s) => sum + s.amount, 0)),
    pendingTotal: round2(pendingTotal),
    confirmedTotal: round2(confirmedTotal),
    paidTotal: round2(paidTotal),
    pendingCount: mine.filter((s) => s.status === 'pending').length,
  };
}
