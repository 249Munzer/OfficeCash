/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * شاشة المستحقات — لإدارة المكتب:
 * - أيام سابقة غير مُصفّاة يعتمدها المدير.
 * - سجل كامل بفلاتر (موظف/فترة/حالة) ومجموع لكل موظف، وتفاصيل لكل سند.
 * التصفية غير المصروفة لا تُخصم من الحسابات حتى «تأكيد الصرف».
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AttendanceRecord, Settlement, Employee, FinancialEntry, OfficeSettings } from '../types';
import { formatCurrency, formatPeriod, getTodayDateString } from '../lib/formatters';
import { SalaryDue, approveSalaryDue, findSalaryDues, isSalarySettlement, missingSalaryStart } from '../lib/salary';
import { UnsettledDay, approveUnsettledDays, findUnsettledDays, round2 } from '../lib/settlement';
import {
  DEFAULT_SETTLEMENT_FILTER,
  SettlementFilter,
  SettlementPeriod,
  filterSettlements,
  totalsByEmployee,
} from '../lib/settlementFilters';
import { makeT } from '../lib/i18n';
import { useToast } from './Toast';
import { ConfirmModal } from './ConfirmModal';
import { SalaryDuesCard } from './SalaryDuesCard';
import { SettlementDetailModal } from './SettlementDetailModal';
import { SettlementStatusBadge } from './SettlementStatusBadge';
import { UnsettledDaysCard } from './UnsettledDaysCard';

interface SettlementsScreenProps {
  settlements: Settlement[];
  entries: FinancialEntry[];
  employees: Employee[];
  attendance: AttendanceRecord[];
  settings: OfficeSettings;
  /** false = رُفض الحفظ، والرسالة تظهر من App */
  onUpdateSettlement: (settlement: Settlement) => void | Promise<boolean>;
  onAddSettlement: (settlement: Settlement) => void;
  onUpdateEmployee: (employee: Employee) => void;
}

const PAGE_SIZE = 100;
const sumAmount = (list: Settlement[]) => round2(list.reduce((sum, s) => sum + s.amount, 0));
const fieldCls = 'border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white text-slate-900';

export const SettlementsScreen: React.FC<SettlementsScreenProps> = ({
  settlements,
  entries,
  employees,
  attendance,
  settings,
  onUpdateSettlement,
  onAddSettlement,
  onUpdateEmployee,
}) => {
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const money = (n: number) => formatCurrency(n, settings.currency, lang);
  const { showSuccess } = useToast();
  const today = getTodayDateString();

  const [filter, setFilter] = useState<SettlementFilter>(DEFAULT_SETTLEMENT_FILTER);
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [payingSettlement, setPayingSettlement] = useState<Settlement | null>(null);

  const patchFilter = (patch: Partial<SettlementFilter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setVisibleCount(PAGE_SIZE);
  };

  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);
  const empName = (s: { employeeId: string; employeeName: string }) => nameById.get(s.employeeId) ?? s.employeeName;

  const unsettled = useMemo(
    () => findUnsettledDays(entries, employees, settlements, today),
    [entries, employees, settlements, today]
  );
  const salaryDues = useMemo(
    () => findSalaryDues(employees, settlements, attendance, today),
    [employees, settlements, attendance, today]
  );
  const unpaid = useMemo(() => settlements.filter((s) => s.status !== 'paid'), [settlements]);

  const inFilter = useMemo(() => filterSettlements(settlements, filter, today), [settlements, filter, today]);
  const query = search.trim().toLowerCase();
  const shown = query
    ? inFilter.filter((s) => empName(s).toLowerCase().includes(query) || s.voucherNo.toLowerCase().includes(query))
    : inFilter;
  const totals = totalsByEmployee(shown);

  // مستحقات غير مصروفة تخفيها الفترة المختارة: يُنبَّه المدير لها كي لا تُنسى
  const hiddenUnpaid = useMemo(() => {
    if (filter.status === 'paid' || filter.period === 'all') return [];
    const visible = new Set(filterSettlements(settlements, filter, today).map((s) => s.id));
    return filterSettlements(settlements, { ...filter, period: 'all' }, today).filter(
      (s) => s.status !== 'paid' && !visible.has(s.id)
    );
  }, [settlements, filter, today]);

  const detail = detailId ? settlements.find((s) => s.id === detailId) ?? null : null;
  const closeDetail = useCallback(() => setDetailId(null), []);

  const handleApprove = (days: UnsettledDay[]) => {
    const created = approveUnsettledDays({ days, entries, employees, settlements, now: new Date().toISOString() });
    created.forEach(onAddSettlement);
    if (created.length > 0) showSuccess(t('unsettledApprovedToast', { count: created.length }));
  };

  const handleApproveSalary = (due: SalaryDue, amount: number): boolean => {
    const created = approveSalaryDue({ due, amount, employees, settlements, attendance, today, now: new Date().toISOString() });
    if (!created) return false;
    onAddSettlement(created);
    showSuccess(t('salaryApprovedToast', { name: created.employeeName }));
    return true;
  };

  const handleConfirmPay = async () => {
    if (!payingSettlement) return;
    setPayingSettlement(null);
    const saved = await onUpdateSettlement({
      ...payingSettlement,
      status: 'paid',
      adminConfirmedAt: new Date().toISOString(),
    });
    // لا تُعلن الصرف قبل أن تقبله قاعدة البيانات: قد يكون السند صُرف من جهاز آخر
    if (saved !== false) showSuccess(t('disbursementConfirmedToast', { voucher: payingSettlement.voucherNo }));
  };

  const periods: [SettlementPeriod, string][] = [
    ['week', t('periodWeek')],
    ['month', t('periodMonth')],
    ['all', t('periodAll')],
    ['custom', t('periodCustom')],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900">{t('settlements')}</h2>
          <p className="text-sm text-slate-500 mt-1">{t('settlementsSubtitle')}</p>
        </div>
        <div className="sm:text-end">
          <span className="block text-xs text-slate-500">{t('notificationPendingDues', { count: unpaid.length })}</span>
          <span className="text-3xl font-black text-slate-900 tabular-nums">{money(sumAmount(unpaid))}</span>
        </div>
      </div>

      <UnsettledDaysCard days={unsettled} settings={settings} onApprove={handleApprove} />

      <SalaryDuesCard
        dues={salaryDues}
        undated={missingSalaryStart(employees)}
        settings={settings}
        today={today}
        onApprove={handleApproveSalary}
        onSetStart={(e, date) => e.contract && onUpdateEmployee({ ...e, contract: { ...e.contract, salaryFrom: date } })}
      />

      <section className="bg-white rounded-2xl border border-slate-200">
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
          <div className="flex flex-wrap gap-1.5">
            {periods.map(([value, label]) => (
              <button
                key={value}
                aria-pressed={filter.period === value}
                onClick={() => patchFilter({ period: value })}
                className={`px-3.5 py-2 rounded-xl text-sm font-bold border cursor-pointer ${
                  filter.period === value
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filter.period === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label={t('fromDate')}
                value={filter.from ?? ''}
                onChange={(e) => patchFilter({ from: e.target.value })}
                className={fieldCls}
              />
              <span className="text-slate-500">–</span>
              <input
                type="date"
                aria-label={t('toDate')}
                value={filter.to ?? ''}
                onChange={(e) => patchFilter({ to: e.target.value })}
                className={fieldCls}
              />
            </div>
          )}

          <select
            aria-label={t('employee')}
            value={filter.employeeId}
            onChange={(e) => patchFilter({ employeeId: e.target.value })}
            className={`${fieldCls} min-w-0 max-w-full`}
          >
            <option value="all">{t('allEmployees')}</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>

          <select
            aria-label={t('status')}
            value={filter.status}
            onChange={(e) => patchFilter({ status: e.target.value as SettlementFilter['status'] })}
            className={fieldCls}
          >
            <option value="all">{t('filterStatusAll')}</option>
            <option value="unpaid">{t('totalsUnpaid')}</option>
            <option value="pending">{t('settlementStatusPending')}</option>
            <option value="confirmed">{t('settlementStatusConfirmed')}</option>
            <option value="paid">{t('settlementStatusPaid')}</option>
          </select>

          <div className="relative flex-1 min-w-48">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder={t('settlementSearchPlaceholder')}
              className={`${fieldCls} w-full ps-9`}
            />
          </div>
        </div>

        {hiddenUnpaid.length > 0 && (
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-amber-50 border-b border-amber-200 text-sm text-amber-700">
            <span>{t('hiddenUnpaidNotice', { count: hiddenUnpaid.length, total: money(sumAmount(hiddenUnpaid)) })}</span>
            <button
              onClick={() => {
                patchFilter({ period: 'all', status: 'unpaid' });
                setSearch('');
              }}
              className="font-bold underline cursor-pointer"
            >
              {t('showAllUnpaid')}
            </button>
          </div>
        )}

        {totals.length > 0 && (
          <ul aria-label={t('totalsTitle')} className="p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-8 gap-y-4 border-b border-slate-200">
            {totals.map((row) => (
              <li key={row.employeeId} className="min-w-0">
                <div className="text-sm text-slate-600 truncate" title={empName(row)}>{empName(row)}</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-black text-slate-900 tabular-nums">{money(row.unpaid)}</span>
                  <span className="text-xs text-slate-500">{t('totalsUnpaid')}</span>
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-x-3">
                  <span className="whitespace-nowrap">{t('totalsPaid')}: {money(row.paid)}</span>
                  <span className="whitespace-nowrap">{t('totalsAll')}: {money(row.total)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {shown.length === 0 ? (
          <p className="py-12 px-4 text-center text-sm text-slate-500">{t('noSettlementsInFilter')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.slice(0, visibleCount).map((s) => (
              <li key={s.id} className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 hover:bg-slate-50">
                <button onClick={() => setDetailId(s.id)} className="flex-1 min-w-0 flex items-center justify-between gap-3 text-start cursor-pointer">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 truncate">{empName(s)}</span>
                      <SettlementStatusBadge status={s.status} language={lang} />
                    </span>
                    <span className="mt-1 flex items-center gap-2 flex-wrap text-xs text-slate-500">
                      {isSalarySettlement(s) && <span className="font-bold text-slate-700">{t('salaryLabel')}</span>}
                      <span>{formatPeriod(s.periodStart, s.periodEnd, lang)}</span>
                      <span className="font-mono" dir="ltr">{s.voucherNo}</span>
                    </span>
                  </span>
                  <span className="text-lg font-black text-slate-900 tabular-nums shrink-0">{money(s.amount)}</span>
                </button>
                {s.status !== 'paid' && (
                  <button
                    onClick={() => setPayingSettlement(s)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-sm font-bold shrink-0 cursor-pointer"
                  >
                    {t('confirmDisbursementBtn')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {shown.length > visibleCount && (
          <button
            onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
            className="w-full py-3 text-sm font-bold text-slate-600 hover:bg-slate-100 border-t border-slate-200 rounded-b-2xl cursor-pointer"
          >
            {t('showMoreCount', { count: shown.length - visibleCount })}
          </button>
        )}
      </section>

      {detail && (
        <SettlementDetailModal
          settlement={detail}
          entries={entries
            .filter((e) => e.employeeId === detail.employeeId && e.date >= detail.periodStart && e.date <= detail.periodEnd)
            .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))}
          siblings={settlements.filter(
            (s) =>
              s.id !== detail.id &&
              s.type === 'daily_commission' &&
              detail.type === 'daily_commission' &&
              s.employeeId === detail.employeeId &&
              s.periodEnd === detail.periodEnd
          )}
          attendance={attendance
            .filter((r) => r.employeeId === detail.employeeId && r.date >= detail.periodStart && r.date <= detail.periodEnd)
            .sort((a, b) => a.date.localeCompare(b.date))}
          employees={employees}
          settings={settings}
          onClose={closeDetail}
          onPay={() => {
            setDetailId(null);
            setPayingSettlement(detail);
          }}
        />
      )}

      <ConfirmModal
        isOpen={!!payingSettlement}
        title={t('confirmDisbursementBtn')}
        message={payingSettlement ? `${empName(payingSettlement)} — ${payingSettlement.voucherNo} — ${money(payingSettlement.amount)}` : ''}
        language={lang}
        confirmText={t('markPaidBtn')}
        isDanger={false}
        onConfirm={handleConfirmPay}
        onClose={() => setPayingSettlement(null)}
      />
    </div>
  );
};
