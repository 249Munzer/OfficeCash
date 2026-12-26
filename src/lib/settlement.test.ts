import { describe, it, expect } from 'vitest';
import {
  computeCommission,
  voucherNoFor,
  nextVoucherNo,
  isEligibleForDailyCommission,
  commissionRateForEmployee,
  buildDailySettlement,
  buildRemainingDailySettlement,
  hasPendingDailySettlement,
  employeeWallet,
  buildDayCloseSettlements,
  commissionTotalForEntries,
  round2,
  computeNetIncome,
  findUnsettledDays,
  approveUnsettledDays,
  commissionStart,
} from './settlement';
import { Employee, FinancialEntry, Settlement } from '../types';

const emp = (over: Partial<Employee> = {}): Employee => ({
  id: 'emp-1',
  name: 'أحمد',
  username: 'ahmed',
  passwordPin: 'x',
  color: '#2563eb',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const entry = (amount: number): FinancialEntry => ({
  id: `e-${amount}`,
  date: '2026-08-06',
  time: '10:00:00',
  employeeId: 'emp-1',
  employeeName: 'أحمد',
  serviceId: 's1',
  serviceName: 'خدمة',
  amount,
  paymentMethod: 'cash',
  createdAt: '2026-08-06T10:00:00.000Z',
});

const settlement = (over: Partial<Settlement> = {}): Settlement => ({
  id: 's1',
  employeeId: 'emp-1',
  employeeName: 'أحمد',
  type: 'daily_commission',
  periodStart: '2026-08-06',
  periodEnd: '2026-08-06',
  grossRevenue: 1000,
  amount: 250,
  commissionRate: 0.25,
  status: 'pending',
  voucherNo: 'SF-20260806-001',
  createdAt: '2026-08-06T17:00:00.000Z',
  createdBy: 'emp-1',
  ...over,
});

describe('computeCommission', () => {
  it('يحسب 25% من إجمالي المعاملات', () => {
    expect(computeCommission([entry(1000), entry(500)], 0.25)).toBe(375);
  });
  it('يحسب 40% و50%', () => {
    expect(computeCommission([entry(1000)], 0.4)).toBe(400);
    expect(computeCommission([entry(1000)], 0.5)).toBe(500);
  });
  it('يحسب نسبة مخصصة (custom)', () => {
    expect(computeCommission([entry(900)], 0.15)).toBe(135);
  });
  it('يعيد صفراً عند غياب المعاملات أو نسبة صفرية', () => {
    expect(computeCommission([], 0.25)).toBe(0);
    expect(computeCommission([entry(100)], 0)).toBe(0);
  });
  it('يدوّر إلى خانتين عشريتين', () => {
    expect(round2(10.005)).toBe(10.01);
  });
});

describe('voucherNoFor / nextVoucherNo', () => {
  it('يولّد رقماً بصيغة SF-YYYYMMDD-NNN', () => {
    expect(voucherNoFor('2026-08-06', 0)).toBe('SF-20260806-001');
    expect(voucherNoFor('2026-08-06', 4)).toBe('SF-20260806-005');
  });
  it('يستمر التسلسل من عدد تصفيات اليوم الموجودة', () => {
    const list = [settlement(), settlement({ id: 's2', voucherNo: 'SF-20260806-002' })];
    expect(nextVoucherNo('2026-08-06', list)).toBe('SF-20260806-003');
  });
});

describe('isEligibleForDailyCommission / commissionRateForEmployee', () => {
  it('يؤهل النسبة فقط والنسبة+راتب، ولا يؤهل الراتب فقط', () => {
    expect(isEligibleForDailyCommission(emp({ contract: { mode: 'percentage' } }))).toBe(true);
    expect(isEligibleForDailyCommission(emp({ contract: { mode: 'percentage_and_salary' } }))).toBe(true);
    expect(isEligibleForDailyCommission(emp({ contract: { mode: 'salary' } }))).toBe(false);
    expect(isEligibleForDailyCommission(emp({}))).toBe(true); // افتراضياً نسبة
  });
  it('يقرأ النسبة من العقد مع حد أقصى/أدنى', () => {
    expect(commissionRateForEmployee(emp({ contract: { mode: 'percentage', commissionRate: 0.5 } }))).toBe(0.5);
    expect(commissionRateForEmployee(emp({}))).toBe(0.25);
    expect(commissionRateForEmployee(emp({ contract: { mode: 'percentage', commissionRate: 2 } }))).toBe(1);
    expect(commissionRateForEmployee(emp({ contract: { mode: 'percentage', commissionRate: -1 } }))).toBe(0);
  });
});

describe('buildDailySettlement', () => {
  it('يبني تصفية pending بالقيم الصحيحة', () => {
    const s = buildDailySettlement({
      employee: emp({ contract: { mode: 'percentage', commissionRate: 0.4 } }),
      entries: [entry(500), entry(250)],
      date: '2026-08-06',
      voucherNo: 'SF-20260806-001',
      createdAt: '2026-08-06T17:00:00.000Z',
    });
    expect(s.status).toBe('pending');
    expect(s.type).toBe('daily_commission');
    expect(s.grossRevenue).toBe(750);
    expect(s.amount).toBe(300);
    expect(s.commissionRate).toBe(0.4);
    expect(s.voucherNo).toBe('SF-20260806-001');
    expect(s.periodStart).toBe('2026-08-06');
    expect(s.periodEnd).toBe('2026-08-06');
  });
});

describe('hasPendingDailySettlement', () => {
  it('يكتشف تصفية قائمة غير مدفوعة', () => {
    const list = [settlement()];
    expect(hasPendingDailySettlement(list, 'emp-1', '2026-08-06')).toBe(true);
    expect(hasPendingDailySettlement([settlement({ status: 'paid' })], 'emp-1', '2026-08-06')).toBe(false);
    expect(hasPendingDailySettlement([], 'emp-1', '2026-08-06')).toBe(false);
  });
});

describe('commissionTotalForEntries', () => {
  const ahmed = emp({ id: 'emp-1', name: 'أحمد' });
  const sara = emp({
    id: 'emp-2',
    name: 'سارة',
    contract: { mode: 'percentage', commissionRate: 0.5 },
  });
  const salaried = emp({ id: 'emp-3', name: 'خالد', contract: { mode: 'salary' } });
  const inactive = emp({ id: 'emp-4', name: 'غير نشط', isActive: false });

  const entryFor = (employeeId: string, amount: number): FinancialEntry => ({
    ...entry(amount),
    id: `e-${employeeId}-${amount}`,
    employeeId,
    employeeName: employeeId,
  });

  it('يجمع عمولات الموظفين المؤهلين فقط (نسبة افتراضية 25%، و50% مخصصة)', () => {
    const total = commissionTotalForEntries(
      [entryFor('emp-1', 1000), entryFor('emp-2', 800)],
      [ahmed, sara, salaried, inactive],
      []
    );
    expect(total).toBe(250 + 400); // 1000×25% + 800×50%
  });

  it('يتجاهل الراتب فقط والمعاملات بدون موظف مؤهل', () => {
    expect(commissionTotalForEntries([entryFor('emp-3', 1000)], [salaried], [])).toBe(0);
    expect(commissionTotalForEntries([entryFor('ghost', 1000)], [ahmed], [])).toBe(0);
  });

  it('مستحق الموظف الموقوف غير المصفّى يبقى محسوباً، ومع السند لا يتكرر', () => {
    const entries = [entryFor('emp-4', 1000)];
    expect(commissionTotalForEntries(entries, [inactive], [])).toBe(250);
    expect(commissionTotalForEntries(entries, [inactive], [settlement({ employeeId: 'emp-4' })])).toBe(250);
  });

  it('لا يحسب نسبة على معاملات سبقت التحويل من الراتب', () => {
    const joined = emp({ contract: { mode: 'percentage', commissionRate: 0.25, commissionFrom: '2026-12-21' } });
    const on = (date: string, amount: number) => ({ ...entryFor('emp-1', amount), date });
    const entries = [on('2026-12-20', 1000), on('2026-12-21', 100), on('2026-12-22', 200)];
    expect(commissionTotalForEntries(entries, [joined], [])).toBe(75);
  });

  it('يعيد صفراً عند غياب المعاملات', () => {
    expect(commissionTotalForEntries([], [ahmed], [settlement()])).toBe(0);
  });

  it('يخصم المستحقات فقط للموظف الذي له معاملات فعلية', () => {
    const total = commissionTotalForEntries([entryFor('emp-1', 200)], [ahmed, sara], []);
    expect(total).toBe(50); // 200×25% فقط لأحمد
  });

  describe('من السندات الفعلية', () => {
    const entries = [entryFor('emp-1', 1000)];
    const net = (employees: Employee[], settlements: Settlement[]) =>
      computeNetIncome(1000, 0, commissionTotalForEntries(entries, employees, settlements));

    it.each(['pending', 'confirmed', 'paid'] as const)('نسبة ← راتب: سند %s يبقى مخصوماً', (status) => {
      expect(net([emp({ contract: { mode: 'salary', salaryAmount: 3000 } })], [settlement({ status })])).toBe(750);
    });

    it('نسبة ← راتب ← نسبة: الصافي 750 يبقى 750', () => {
      const back = emp({ contract: { mode: 'percentage', commissionRate: 0.25, commissionFrom: '2026-08-09' } });
      expect(net([back], [settlement({ status: 'paid' })])).toBe(750);
    });

    it('تغيير النسبة بعد التصفية يبقي مبلغ السند', () => {
      expect(net([emp({ contract: { mode: 'percentage', commissionRate: 0.5 } })], [settlement()])).toBe(750);
      expect(net([emp({ contract: { mode: 'percentage', commissionRate: 0.1 } })], [settlement()])).toBe(750);
    });

    it('موظف محذوف له سند يبقى سنده مخصوماً', () => {
      expect(net([], [settlement()])).toBe(750);
    });

    it('يوم صُفّي جزئياً: السند زائد نسبة الباقي بالعقد الحالي', () => {
      const raised = emp({ contract: { mode: 'percentage', commissionRate: 0.5 } });
      const more = [...entries, entryFor('emp-1', 400)];
      expect(commissionTotalForEntries(more, [raised], [settlement()])).toBe(450);
      const salariedNow = emp({ contract: { mode: 'salary', salaryAmount: 3000 } });
      expect(commissionTotalForEntries(more, [salariedNow], [settlement()])).toBe(250);
    });

    it('لا يعدّ مرتين: عدة معاملات وعدة سندات لنفس اليوم', () => {
      const more = [entryFor('emp-1', 600), entryFor('emp-1', 400), entryFor('emp-1', 200)];
      const two = [settlement(), settlement({ id: 's2', grossRevenue: 200, amount: 50 })];
      expect(commissionTotalForEntries(more, [ahmed], two)).toBe(300);
    });

    it('إيراد نقص بعد السند (حذف معاملة) لا يُنقص مبلغ السند', () => {
      expect(commissionTotalForEntries([entryFor('emp-1', 300)], [ahmed], [settlement()])).toBe(250);
    });

    it('يتجاهل سندات الراتب، وسندات أيام أو موظفين خارج المعاملات الممررة', () => {
      const others = [
        settlement({ id: 'm', type: 'monthly', amount: 3000 }),
        settlement({ id: 'd', type: 'daily_salary', amount: 100 }),
        settlement({ id: 'o', periodStart: '2026-08-05', periodEnd: '2026-08-05' }),
        settlement({ id: 'x', employeeId: 'emp-2' }),
      ];
      expect(commissionTotalForEntries(entries, [ahmed, sara], others)).toBe(250);
    });
  });

  describe('يطابق سندات اليوم بعد الإقفال', () => {
    const cases: [string, Employee, number[], Settlement[]][] = [
      ['بلا سند سابق', ahmed, [1000], []],
      ['رُفعت النسبة بعد سند يغطي اليوم', emp({ contract: { mode: 'percentage', commissionRate: 0.5 } }), [1000], [settlement()]],
      ['رُفعت النسبة ثم معاملة جديدة', emp({ contract: { mode: 'percentage', commissionRate: 0.5 } }), [1000, 400], [settlement()]],
      ['خُفضت النسبة ثم معاملة جديدة', emp({ contract: { mode: 'percentage', commissionRate: 0.1 } }), [1000, 400], [settlement()]],
      ['كسور التقريب', ahmed, [10.02, 10.03], [settlement({ grossRevenue: 10.02, amount: 2.51 })]],
      ['أُوقف الموظف أثناء اليوم', emp({ isActive: false }), [1000], []],
      ['حُوّل إلى راتب بعد السند', emp({ contract: { mode: 'salary', salaryAmount: 3000 } }), [1000], [settlement()]],
    ];
    it.each(cases)('%s', (_name, employee, amounts, before) => {
      const day = amounts.map((a) => entryFor('emp-1', a));
      const saved = commissionTotalForEntries(day, [employee], before);
      const created = buildDayCloseSettlements({ entries: day, employees: [employee], settlements: before, date: '2026-08-06', now: 'NOW' });
      const all = [...before, ...created];
      expect(round2(all.reduce((sum, s) => sum + s.amount, 0))).toBe(saved);
      expect(commissionTotalForEntries(day, [employee], all)).toBe(saved);
    });
  });
});

describe('employeeWallet', () => {
  it('يجمع المحفظة (مستحق/معلق/مؤكد/مدفوع)', () => {
    const list = [
      settlement({ id: 'a', amount: 100, status: 'pending' }),
      settlement({ id: 'b', amount: 200, status: 'confirmed' }),
      settlement({ id: 'c', amount: 300, status: 'paid' }),
      settlement({ id: 'd', employeeId: 'emp-2', amount: 500 }),
    ];
    const w = employeeWallet(list, 'emp-1');
    expect(w.earnedTotal).toBe(600);
    expect(w.pendingTotal).toBe(100);
    expect(w.confirmedTotal).toBe(200);
    expect(w.paidTotal).toBe(300);
    expect(w.pendingCount).toBe(1);
  });
});

describe('buildDayCloseSettlements', () => {
  const ahmed = emp({ id: 'emp-1', name: 'أحمد' });
  const sara = emp({
    id: 'emp-2',
    name: 'سارة',
    contract: { mode: 'percentage', commissionRate: 0.5 },
  });
  const salaried = emp({ id: 'emp-3', name: 'خالد', contract: { mode: 'salary' } });
  const inactive = emp({ id: 'emp-4', name: 'غير نشط', isActive: false });

  const entryFor = (employeeId: string, amount: number): FinancialEntry => ({
    ...entry(amount),
    id: `e-${employeeId}-${amount}`,
    employeeId,
    employeeName: employeeId,
  });

  it('ينشئ تصفية pending لكل موظف مؤهَّل لديه معاملات اليوم', () => {
    const result = buildDayCloseSettlements({
      entries: [entryFor('emp-1', 1000), entryFor('emp-2', 800)],
      employees: [ahmed, sara, salaried, inactive],
      settlements: [],
      date: '2026-08-06',
      now: '2026-08-06T17:00:00.000Z',
    });

    expect(result.length).toBe(2);
    const s1 = result.find((s) => s.employeeId === 'emp-1');
    const s2 = result.find((s) => s.employeeId === 'emp-2');
    expect(s1?.grossRevenue).toBe(1000);
    expect(s1?.amount).toBe(250); // 25% افتراضية
    expect(s1?.status).toBe('pending');
    expect(s2?.amount).toBe(400); // 50%
    expect(result.some((s) => s.employeeId === 'emp-3')).toBe(false); // راتب فقط
    expect(result.some((s) => s.employeeId === 'emp-4')).toBe(false); // غير نشط
  });

  it('يتخطى من لديه تصفية يومية قائمة لنفس اليوم (يمنع التكرار)', () => {
    const result = buildDayCloseSettlements({
      entries: [entryFor('emp-1', 1000)],
      employees: [ahmed],
      settlements: [settlement({ employeeId: 'emp-1' })],
      date: '2026-08-06',
      now: '2026-08-06T17:00:00.000Z',
    });
    expect(result.length).toBe(0);
  });

  it('لا ينشئ شيئاً بلا معاملات أو بمستحقات صفرية', () => {
    expect(
      buildDayCloseSettlements({
        entries: [],
        employees: [ahmed, sara],
        settlements: [],
        date: '2026-08-06',
        now: '2026-08-06T17:00:00.000Z',
      }).length
    ).toBe(0);
  });

  it('يستمر تسلسل أرقام التوثيق بعد تصفيات اليوم الموجودة', () => {
    const result = buildDayCloseSettlements({
      entries: [entryFor('emp-1', 1000)],
      employees: [ahmed, sara],
      settlements: [settlement({ employeeId: 'emp-2', voucherNo: 'SF-20260806-001' })],
      date: '2026-08-06',
      now: '2026-08-06T17:00:00.000Z',
    });
    // emp-1 فقط يُنشأ له تصفية جديدة برقم توثيق تالٍ، وemp-2 لا يتكرر
    expect(result.length).toBe(1);
    expect(result[0].employeeId).toBe('emp-1');
    expect(result[0].voucherNo).toBe('SF-20260806-002');
  });
});


// ==== computeNetIncome ====
describe('computeNetIncome', () => {
  it('calculates net income by subtracting expenses and commission from revenue', () => {
    expect(computeNetIncome(1000, 200, 100)).toBe(700);
  });

  it('handles zero expenses and commission', () => {
    expect(computeNetIncome(500, 0, 0)).toBe(500);
  });

  it('handles all costs exceeding revenue (negative net)', () => {
    expect(computeNetIncome(300, 200, 200)).toBe(-100);
  });

  it('rounds to 2 decimal places', () => {
    expect(computeNetIncome(100.555, 10.001, 5.002)).toBe(85.55);
    // عملة بثلاث خانات: الصافي يطابق الإجمالي المعروض
    expect(computeNetIncome(1.234 + 2.345 + 0.005 + 10.125, 0, 0, 3)).toBe(13.709);
  });
});

describe('منع الصرف المزدوج (تدقيق 2026-12)', () => {
  const ahmed = emp({ id: 'emp-1', contract: { mode: 'percentage', commissionRate: 0.25 } });
  const e = (id: string, amount: number): FinancialEntry => ({ ...entry(amount), id });

  it('لا يُنشئ إقفال اليوم تصفية ثانية بكامل المبلغ بعد صرف تصفية الموظف', () => {
    const result = buildDayCloseSettlements({
      entries: [e('a', 1000)],
      employees: [ahmed],
      settlements: [settlement({ status: 'paid', amount: 250, grossRevenue: 1000 })],
      date: '2026-08-06',
      now: '2026-08-06T20:00:00.000Z',
    });
    expect(result).toEqual([]);
  });

  it('يُنشئ تصفية تكميلية بالفرق فقط لمعاملات أُضيفت بعد التصفية الأولى', () => {
    const result = buildDayCloseSettlements({
      entries: [e('a', 1000), e('b', 400)],
      employees: [ahmed],
      settlements: [settlement({ status: 'pending', amount: 250, grossRevenue: 1000 })],
      date: '2026-08-06',
      now: '2026-08-06T20:00:00.000Z',
    });
    expect(result.length).toBe(1);
    expect(result[0].amount).toBe(100);
    expect(result[0].grossRevenue).toBe(400);
  });

  it('معرّف ثابت لأول تصفية في اليوم حتى تتحد التصفيات المتزامنة من جهازين', () => {
    const args = {
      employee: ahmed,
      entries: [e('a', 1000)],
      settlements: [] as Settlement[],
      date: '2026-08-06',
      voucherNo: 'SF-20260806-001',
      createdAt: '2026-08-06T20:00:00.000Z',
    };
    const a = buildRemainingDailySettlement(args);
    const b = buildRemainingDailySettlement({ ...args, createdAt: '2026-08-06T20:00:05.000Z' });
    expect(a?.id).toBe('set-emp-1-2026-08-06');
    expect(a?.id).toBe(b?.id);
  });

  it('لا يعيد معرّفاً مستعملاً حين يقل عدد السندات عن أعلى رقم', () => {
    const stored = settlement({ id: 'set-emp-1-2026-08-06-1', status: 'paid' });
    const args = { employees: [ahmed], settlements: [stored], date: '2026-08-06', now: '2026-08-06T20:00:00.000Z' };
    const entries = [e('a', 1000), e('b', 4)];
    const [closed] = buildDayCloseSettlements({ ...args, entries });
    expect(closed).toMatchObject({ id: 'set-emp-1-2026-08-06-2', grossRevenue: 4, amount: 1 });
    const days = findUnsettledDays(entries, [ahmed], [stored], '2026-08-07');
    expect(approveUnsettledDays({ ...args, days, entries })[0].id).toBe('set-emp-1-2026-08-06-2');
  });

  it('يعيد null حين لا يتبقى مستحق', () => {
    expect(
      buildRemainingDailySettlement({
        employee: ahmed,
        entries: [e('a', 1000)],
        settlements: [settlement({ amount: 250 })],
        date: '2026-08-06',
        voucherNo: 'x',
        createdAt: 'x',
      })
    ).toBeNull();
  });
});

const TODAY = '2026-12-25';
let entrySeq = 0;
const dayEntry = (date: string, amount: number, employeeId = 'emp-1'): FinancialEntry => ({
  ...entry(amount),
  id: `de-${++entrySeq}`,
  date,
  employeeId,
});

describe('findUnsettledDays', () => {
  it('returns nothing when no past entries', () => {
    expect(findUnsettledDays([dayEntry(TODAY, 100)], [emp()], [], TODAY)).toEqual([]);
  });

  it('detects a past day with no settlement', () => {
    const entries = [dayEntry('2026-12-20', 100), dayEntry('2026-12-20', 60)];
    expect(findUnsettledDays(entries, [emp()], [], TODAY)).toEqual([
      { employeeId: 'emp-1', employeeName: 'أحمد', date: '2026-12-20', entriesCount: 2, gross: 160, remainingAmount: 40 },
    ]);
  });

  it('partially settled day returns only the remainder', () => {
    const entries = [dayEntry('2026-12-20', 100), dayEntry('2026-12-20', 60)];
    const paid = settlement({ periodStart: '2026-12-20', periodEnd: '2026-12-20', amount: 25, grossRevenue: 100, status: 'paid' });
    expect(findUnsettledDays(entries, [emp()], [paid], TODAY)[0].remainingAmount).toBe(15);
  });

  it('fully settled day (any status) is excluded', () => {
    const entries = [dayEntry('2026-12-20', 160)];
    const confirmed = settlement({ periodStart: '2026-12-20', periodEnd: '2026-12-20', amount: 40, grossRevenue: 160, status: 'confirmed' });
    expect(findUnsettledDays(entries, [emp()], [confirmed], TODAY)).toEqual([]);
  });

  it('includes inactive employees', () => {
    expect(findUnsettledDays([dayEntry('2026-12-20', 100)], [emp({ isActive: false })], [], TODAY)).toHaveLength(1);
  });

  it('excludes salary-only employees', () => {
    const salaried = emp({ contract: { mode: 'salary', salaryAmount: 3000 } });
    expect(findUnsettledDays([dayEntry('2026-12-20', 100)], [salaried], [], TODAY)).toEqual([]);
  });

  it('ignores entries of unknown employees', () => {
    expect(findUnsettledDays([dayEntry('2026-12-20', 100, 'ghost')], [emp()], [], TODAY)).toEqual([]);
  });

  it('sorts by date then employee name', () => {
    const b = emp({ id: 'emp-2', name: 'بدر' });
    const entries = [dayEntry('2026-12-21', 100), dayEntry('2026-12-20', 100, 'emp-2'), dayEntry('2026-12-20', 100)];
    expect(findUnsettledDays(entries, [b, emp()], [], TODAY).map((d) => `${d.date}/${d.employeeId}`)).toEqual([
      '2026-12-20/emp-1',
      '2026-12-20/emp-2',
      '2026-12-21/emp-1',
    ]);
  });

  it('a later rate raise does not reopen a settled day', () => {
    const raised = emp({ contract: { mode: 'percentage', commissionRate: 0.5 } });
    const paid = settlement({ periodStart: '2026-12-20', periodEnd: '2026-12-20', amount: 40, grossRevenue: 160, status: 'paid' });
    expect(findUnsettledDays([dayEntry('2026-12-20', 160)], [raised], [paid], TODAY)).toEqual([]);
  });

  it('handles 5000 entries under 50ms', () => {
    const employees = Array.from({ length: 10 }, (_, i) => emp({ id: `emp-${i}`, name: `م${i}` }));
    const entries = Array.from({ length: 5000 }, (_, i) =>
      dayEntry(`2026-${i % 2 ? '10' : '11'}-${String((Math.floor(i / 20) % 30) + 1).padStart(2, '0')}`, 10, `emp-${i % 10}`)
    );
    const start = performance.now();
    const result = findUnsettledDays(entries, employees, [], TODAY);
    expect(performance.now() - start).toBeLessThan(50);
    expect(result.length).toBeGreaterThan(0);
  });
});

describe('approveUnsettledDays', () => {
  const NOW = '2026-12-25T09:00:00.000Z';
  const approve = (entries: FinancialEntry[], employees: Employee[], settlements: Settlement[] = []) => {
    const days = findUnsettledDays(entries, employees, settlements, TODAY);
    return { days, created: approveUnsettledDays({ days, entries, employees, settlements, now: NOW }) };
  };

  it('creates one pending settlement per day', () => {
    const { created } = approve([dayEntry('2026-12-20', 100), dayEntry('2026-12-21', 200)], [emp()]);
    expect(created).toHaveLength(2);
    expect(created[0]).toMatchObject({
      status: 'pending',
      createdBy: 'admin',
      createdAt: NOW,
      periodStart: '2026-12-20',
      periodEnd: '2026-12-20',
      grossRevenue: 100,
      amount: 25,
    });
  });

  it('remainingAmount equals the amount approveUnsettledDays creates, even after a rate change', () => {
    const lowered = emp({ contract: { mode: 'percentage', commissionRate: 0.1 } });
    const paid = settlement({ periodStart: '2026-12-20', periodEnd: '2026-12-20', amount: 50, grossRevenue: 100, status: 'paid' });
    const { days, created } = approve([dayEntry('2026-12-20', 160), dayEntry('2026-12-21', 33.33)], [lowered], [paid]);
    expect(days.map((d) => d.remainingAmount)).toEqual([6, 3.33]);
    expect(created.map((s) => s.amount)).toEqual([6, 3.33]);
    expect(created[0].grossRevenue).toBe(60);
  });

  it('approve-all produces unique ids and voucher numbers', () => {
    const entries = [
      dayEntry('2026-12-20', 100),
      dayEntry('2026-12-21', 100),
      dayEntry('2026-12-22', 100),
      dayEntry('2026-12-22', 100, 'emp-2'),
      dayEntry('2026-12-22', 100, 'emp-3'),
    ];
    const { created } = approve(entries, [emp(), emp({ id: 'emp-2', name: 'بدر' }), emp({ id: 'emp-3', name: 'جابر' })]);
    expect(new Set(created.map((s) => s.id)).size).toBe(5);
    expect(new Set(created.map((s) => s.voucherNo)).size).toBe(5);
  });

  it('approving again after merge creates nothing', () => {
    const entries = [dayEntry('2026-12-20', 100), dayEntry('2026-12-21', 200)];
    const { created } = approve(entries, [emp()]);
    expect(findUnsettledDays(entries, [emp()], created, TODAY)).toEqual([]);
  });

  it('uses the same id on two devices for the same day', () => {
    const entries = [dayEntry('2026-12-20', 100)];
    expect(approve(entries, [emp()]).created[0].id).toBe(approve(entries, [emp()]).created[0].id);
  });

  it('ignores a stale day that has been settled meanwhile', () => {
    const entries = [dayEntry('2026-12-20', 100)];
    const { days, created } = approve(entries, [emp()]);
    expect(approveUnsettledDays({ days, entries, employees: [emp()], settlements: created, now: NOW })).toEqual([]);
  });
});

describe('commission start date', () => {
  it('days before commissionFrom are neither listed nor approved', () => {
    const joined = emp({ contract: { mode: 'percentage_and_salary', commissionRate: 0.25, commissionFrom: '2026-12-21' } });
    const entries = [dayEntry('2026-12-20', 1000), dayEntry('2026-12-21', 100)];
    const days = findUnsettledDays(entries, [joined], [], TODAY);
    expect(days.map((d) => d.date)).toEqual(['2026-12-21']);
    const stale = [{ ...days[0], date: '2026-12-20' }];
    expect(approveUnsettledDays({ days: stale, entries, employees: [joined], settlements: [], now: 'x' })).toEqual([]);
  });

  it('commissionStart: set when leaving salary, kept between commission modes, cleared on salary', () => {
    const pct = { mode: 'percentage' as const, commissionRate: 0.25 };
    expect(commissionStart({ mode: 'salary' }, 'percentage', TODAY)).toBe(TODAY);
    expect(commissionStart({ ...pct, commissionFrom: '2026-12-01' }, 'percentage_and_salary', TODAY)).toBe('2026-12-01');
    expect(commissionStart(pct, 'percentage', TODAY)).toBeUndefined();
    expect(commissionStart(undefined, 'percentage', TODAY)).toBeUndefined();
    expect(commissionStart({ ...pct, commissionFrom: '2026-12-01' }, 'salary', TODAY)).toBeUndefined();
  });
});
