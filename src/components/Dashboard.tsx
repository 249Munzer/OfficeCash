/**
 * لوحة التحكم الرئيسية — تعرض ملخصات اليوم: الإيرادات (نقد/بطاقة/تحويل)،
 * المصروفات، عمولات الموظفين، وصافي الدخل، مع تفصيل أداء كل موظف.
 * تدعم التنقل للشاشات الأخرى، فتح نافذة الإدخال السريع، وحذف معاملة بعد تأكيد.
 * @component
 * @param {Object} props
 * @param {FinancialEntry[]} props.entries - سجل المعاملات
 * @param {Expense[]} props.expenses - سجل المصروفات
 * @param {Employee[]} props.employees - قائمة الموظفين لحساب العمولات
 * @param {OfficeSettings} props.settings - اللغة والعملة
 * @param {boolean} props.isTodayClosed - هل أُغلق اليوم الحالي
 * @param {boolean} props.isTodayLocked - هل معاملات اليوم مقفلة (إغلاق + قفل تلقائي) فتُعرض للقراءة فقط
 * @param {Service[]} props.services - الخدمات (لخطوات البداية في أول يوم)
 * @param {Function} props.onNavigate - التنقل إلى شاشة أخرى
 * @param {Function} props.onOpenFastEntry - فتح نافذة الإدخال السريع
 * @param {Function} props.onDeleteEntry - حذف معاملة
 */
import React, { useState } from 'react';
import {
  Receipt,
  Wallet,
  PlusCircle,
  Lock,
  Printer,
  ChevronLeft,
  CheckCircle2,
  Circle,
} from 'lucide-react';
import {
  FinancialEntry,
  Expense,
  Employee,
  Settlement,
  Service,
  OfficeSettings,
  ViewMode,
} from '../types';
import {
  formatCurrency,
  formatCompactCurrency,
  formatDateArabic,
  getTodayDateString,
  getPaymentMethodLabel,
  formatTimeArabic,
  shortName,
} from '../lib/formatters';
import { makeT } from '../lib/i18n';
import { entryServiceName } from '../lib/adHoc';
import { commissionTotalForEntries } from '../lib/settlement';
import { ConfirmModal } from './ConfirmModal';
import { Money } from './Money';

interface DashboardProps {
  entries: FinancialEntry[];
  expenses: Expense[];
  employees: Employee[];
  settlements: Settlement[];
  services?: Service[];
  settings: OfficeSettings;
  isTodayClosed: boolean;
  isTodayLocked?: boolean;
  onNavigate: (view: ViewMode) => void;
  onOpenFastEntry: () => void;
  onDeleteEntry: (id: string) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  entries,
  expenses,
  employees,
  settlements,
  services = [],
  settings,
  isTodayClosed,
  isTodayLocked = isTodayClosed,
  onNavigate,
  onOpenFastEntry,
  onDeleteEntry,
}) => {
  const [deletingEntry, setDeletingEntry] = useState<{ id: string; name: string } | null>(null);
  const today = getTodayDateString();
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const cur = settings.currency;

  // Filter today entries & expenses
  const todayEntries = entries.filter((e) => e.date === today);
  const todayExpenses = expenses.filter((ex) => ex.date === today);

  // Totals calculations
  const totalRevenue = todayEntries.reduce((sum, e) => sum + e.amount, 0);
  const totalCash = todayEntries
    .filter((e) => e.paymentMethod === 'cash')
    .reduce((sum, e) => sum + e.amount, 0);
  const totalNonCash = totalRevenue - totalCash;

  const totalExpenseAmount = todayExpenses.reduce((sum, ex) => sum + ex.amount, 0);
  const employeeCommission = commissionTotalForEntries(todayEntries, employees, settlements);
  const netIncome = totalRevenue - totalExpenseAmount - employeeCommission;
  const pct = (part: number) => (totalRevenue > 0 ? Math.round((part / totalRevenue) * 100) : 0);

  // آخر معاملة اليوم (حسب الوقت)
  const lastEntryTime = todayEntries.reduce<string>((latest, e) => (e.time > latest ? e.time : latest), '');

  const activeEmployees = employees.filter((emp) => emp.isActive);
  // أول يوم: لا معاملات إطلاقاً — نعرض خطوات البداية بدل بطاقات الأصفار
  const isFirstRun = entries.length === 0;
  const onboardingSteps = [
    { key: 'services', done: services.length > 0, label: t('onboardStepServices'), go: () => onNavigate('services') },
    { key: 'employees', done: activeEmployees.length > 0, label: t('onboardStepEmployees'), go: () => onNavigate('employees') },
    { key: 'entry', done: false, label: t('onboardStepFirstEntry'), go: onOpenFastEntry },
  ];

  // Employee breakdown calculation
  const employeeStats = activeEmployees
    .map((emp) => {
      const empEntries = todayEntries.filter((e) => e.employeeId === emp.id);
      const amount = empEntries.reduce((sum, e) => sum + e.amount, 0);
      return { ...emp, amount, count: empEntries.length, percentage: pct(amount) };
    })
    .sort((a, b) => b.amount - a.amount);

  return (
    <div className="space-y-6">
      {/* Top bar: the period + facts + actions */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
            {t('todayRevenueTitle')} — {formatDateArabic(today, lang)}
          </h2>
          <p className="text-sm text-slate-500 font-medium">
            {todayEntries.length > 0
              ? t('dashFactLine', { count: todayEntries.length, time: formatTimeArabic(lastEntryTime, lang) })
              : t('dashFactLineEmpty')}
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {isTodayLocked ? (
            <span className="bg-slate-100 text-slate-700 px-4 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 border border-slate-200">
              <Lock className="w-4 h-4 text-slate-500" />
              <span>{t('dayLockedViewOnly')}</span>
            </span>
          ) : (
            <>
              <button
                onClick={onOpenFastEntry}
                className="bg-blue-600 hover:bg-blue-500 text-white px-5 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer active:scale-95"
              >
                <PlusCircle className="w-4 h-4" />
                <span>{t('newEntryF2')}</span>
              </button>

              <button
                onClick={() => onNavigate('expenses')}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Wallet className="w-4 h-4 text-rose-500" />
                <span>{t('addExpenseBtn')}</span>
              </button>

              {!isTodayClosed && !isFirstRun && (
                <button
                  onClick={() => onNavigate('day_closing')}
                  className="bg-slate-800 hover:bg-slate-900 text-white px-4 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Lock className="w-4 h-4 text-emerald-400" />
                  <span>{t('closeDailyBtn')}</span>
                </button>
              )}
            </>
          )}

          {!isFirstRun && (
            <button
              onClick={() => onNavigate('reports')}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-full text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Printer className="w-4 h-4 text-blue-600" />
              <span>{t('printReport')}</span>
            </button>
          )}
        </div>
      </div>

      {isFirstRun ? (
        /* First day: the next step, not a wall of zeros */
        <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4" data-testid="dashboard-onboarding">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">{t('onboardTitle')}</h3>
            <p className="text-sm text-slate-500">{t('onboardHint')}</p>
          </div>
          <ol className="space-y-2">
            {onboardingSteps.map((step, i) => {
              const isNext = !step.done && onboardingSteps.slice(0, i).every((s) => s.done);
              return (
                <li key={step.key}>
                  <button
                    onClick={step.go}
                    className={`w-full flex items-center gap-3 p-3 rounded-lg border text-start cursor-pointer transition-colors ${
                      isNext ? 'border-blue-300 bg-blue-50 hover:bg-blue-100' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {step.done ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    ) : (
                      <Circle className={`w-5 h-5 shrink-0 ${isNext ? 'text-blue-600' : 'text-slate-300'}`} />
                    )}
                    <span className="text-xs font-bold text-slate-400 tabular-nums">{i + 1}</span>
                    <span className={`flex-1 text-sm font-bold ${step.done ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                      {step.label}
                    </span>
                    {isNext && <span className="text-xs font-bold text-blue-700">{t('onboardGo')}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        /* One primary number + three secondary */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 min-w-0">
            <p className="text-sm text-slate-500 font-bold">{t('totalTodayIncome')}</p>
            <p
              className="text-4xl font-extrabold text-slate-900 tracking-tight mt-1 truncate"
              title={formatCurrency(totalRevenue, cur, lang)}
              data-testid="hero-revenue"
            >
              <Money text={formatCompactCurrency(totalRevenue, cur, lang)} currency={cur} />
            </p>
            <p className="text-sm text-slate-500 mt-1">{t('txCount', { count: todayEntries.length })}</p>
            {/* كل حقيقة في سطر مستقل: العنوان يميناً والمبلغ يساراً، والمبلغ معزول (bdi) حتى لا تلتصق "ر.س" بما بعدها */}
            <dl className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600 font-bold">{t('netLine')}</dt>
                <dd
                  className={`font-extrabold whitespace-nowrap ${netIncome < 0 ? 'text-rose-600' : 'text-emerald-700'}`}
                  data-testid="net-line"
                  title={`${formatCurrency(netIncome, cur, lang)} ${t('netFormulaHint')}`}
                >
                  <bdi>{formatCompactCurrency(netIncome, cur, lang)}</bdi>
                </dd>
              </div>
              {employeeCommission > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-slate-500">{t('commissionDeducted')}</dt>
                  <dd
                    className="text-slate-700 font-bold whitespace-nowrap"
                    title={formatCurrency(employeeCommission, cur, lang)}
                    data-testid="commission-line"
                  >
                    <bdi>{formatCompactCurrency(employeeCommission, cur, lang)}</bdi>
                  </dd>
                </div>
              )}
            </dl>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 min-w-0">
            {[
              { key: 'cash', label: t('cashShort'), value: totalCash, note: t('percentageOfRevenue', { pct: pct(totalCash) }), tone: 'text-slate-900' },
              { key: 'noncash', label: t('cardAndTransfer'), value: totalNonCash, note: t('percentageOfRevenue', { pct: pct(totalNonCash) }), tone: 'text-slate-900' },
              { key: 'expenses', label: t('totalExpenses'), value: totalExpenseAmount, note: t('todayExpensesCount', { count: todayExpenses.length }), tone: 'text-rose-600' },
            ].map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-3 px-5 py-3.5" data-testid={`stat-${row.key}`}>
                <div className="min-w-0">
                  <p className="text-xs text-slate-500 font-bold">{row.label}</p>
                  <p className="text-xs text-slate-400">{row.note}</p>
                </div>
                <p className={`text-xl font-extrabold tracking-tight whitespace-nowrap ${row.tone}`} title={formatCurrency(row.value, cur, lang)}>
                  <Money text={formatCompactCurrency(row.value, cur, lang)} currency={cur} />
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Content Grid (Transactions Table + Productivity Widget) */}
      {!isFirstRun && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Transactions Table (2 Cols) */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 flex flex-col overflow-hidden min-h-[420px]">
          <div className="p-5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-bold text-slate-800 text-base">{t('latestTxToday')}</h3>
            <button
              onClick={() => onNavigate('transactions')}
              className="text-xs text-blue-600 font-bold hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>{t('viewFullTodayLog')}</span>
              <ChevronLeft className="w-3.5 h-3.5 ltr:rotate-180" />
            </button>
          </div>

          {todayEntries.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 space-y-3">
              <Receipt className="w-10 h-10 text-slate-300" />
              <p className="text-xs font-medium">{t('noEntriesToday')}</p>
              {!isTodayLocked && (
                <button
                  onClick={onOpenFastEntry}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 bg-blue-50 px-4 py-2 rounded-full cursor-pointer hover:bg-blue-100 transition-colors"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>{t('recordFirstEntry')}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-slate-50 text-xs text-slate-400">
                  <tr>
                    <th className="px-3 py-3 font-medium">{t('employee')}</th>
                    <th className="px-3 py-3 font-medium">{t('service')}</th>
                    <th className="px-3 py-3 font-medium whitespace-nowrap">{t('paymentMethod')}</th>
                    <th className="px-3 py-3 font-medium">{t('amount')}</th>
                    <th className="px-3 py-3 font-medium">{t('time')}</th>
                    {!isTodayLocked && <th className="px-2 py-3 font-medium text-center">{t('actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50 text-xs">
                  {todayEntries.slice(0, 7).map((entry) => (
                    <tr key={entry.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="px-3 py-3.5 font-bold text-slate-800">
                        <span className="flex items-center gap-2 max-w-[8rem]">
                          <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0"></span>
                          <span className="truncate" title={entry.employeeName}>{shortName(entry.employeeName)}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3.5 text-slate-700">
                        <span className="block truncate max-w-[6rem]" title={entryServiceName(entry, lang)}>{entryServiceName(entry, lang)}</span>
                      </td>
                      <td className="px-3 py-3.5 font-medium">
                        <span
                          className={`px-2.5 py-0.5 rounded-full inline-block text-xs font-bold whitespace-nowrap ${
                            entry.paymentMethod === 'cash'
                              ? 'bg-emerald-50 text-emerald-700'
                              : entry.paymentMethod === 'card'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {getPaymentMethodLabel(entry.paymentMethod, lang)}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 font-black text-slate-900 whitespace-nowrap">
                        <bdi>{formatCurrency(entry.amount, cur, lang)}</bdi>
                      </td>
                      <td className="px-3 py-3.5 text-slate-400 text-xs whitespace-nowrap">
                        {formatTimeArabic(entry.time, lang)}
                      </td>
                      {!isTodayLocked && (
                        <td className="px-2 py-3.5 text-center">
                          <button
                            onClick={() => setDeletingEntry({ id: entry.id, name: entryServiceName(entry, lang) })}
                            className="text-rose-500 hover:text-rose-700 font-bold px-2 py-1 rounded hover:bg-rose-50 cursor-pointer transition-colors"
                          >
                            {t('delete')}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Delete Confirmation Modal */}
          <ConfirmModal
            isOpen={!!deletingEntry}
            title={t('confirmDeleteEntryTitle')}
            message={t('confirmDeleteEntryMessage', { name: deletingEntry?.name ?? '' })}
            language={lang}
            onConfirm={() => {
              if (deletingEntry) {
                onDeleteEntry(deletingEntry.id);
              }
            }}
            onClose={() => setDeletingEntry(null)}
          />
        </div>

        {/* Employee Productivity Widget */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4 self-start">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="font-bold text-slate-700 text-sm">{t('employeePerfToday')}</h3>
            <button
              onClick={() => onNavigate('employees')}
              className="text-xs font-bold text-blue-600 hover:underline"
            >
              {t('details')}
            </button>
          </div>

          <div className="space-y-3.5">
            {employeeStats.map((emp) => (
              <div key={emp.id} className="space-y-1">
                <div className="flex justify-between gap-2 text-xs mb-1">
                  <span className="font-medium text-slate-700 flex items-center gap-1.5 min-w-0 flex-1">
                    <span
                      className="w-2 h-2 rounded-full inline-block shrink-0"
                      style={{ backgroundColor: emp.color }}
                    ></span>
                    <span className="truncate" title={emp.name}>{shortName(emp.name)}</span>
                  </span>
                  <span className="font-bold text-slate-900 whitespace-nowrap" title={formatCurrency(emp.amount, cur, lang)}>
                    <bdi>{formatCompactCurrency(emp.amount, cur, lang)}</bdi>
                    <span className="text-slate-400 font-medium"> · {emp.percentage}%</span>
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${emp.percentage}%`,
                      backgroundColor: emp.color || 'var(--oc-blue-600)',
                    }}
                  ></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
