/**
 * سجلات الموظف القديمة: معاملاته مجمّعة باليوم، ومستحقاته، وحضوره، ضمن فترة يختارها.
 */
import React, { useMemo, useState } from 'react';
import type { AttendanceRecord, Employee, FinancialEntry, OfficeSettings, Settlement } from '../../types';
import type { makeT } from '../../lib/i18n';
import { breakMinutes, formatWorkedDuration, isMissingClockOut, workedMinutes } from '../../lib/attendance';
import { PeriodFilter, groupByDay, inPeriod, totalWorkedMinutes } from '../../lib/employeeRecords';
import { formatCurrency, formatPeriod, formatShortDate, formatTimeArabic } from '../../lib/formatters';
import { isSalarySettlement } from '../../lib/salary';
import { round2 } from '../../lib/settlement';
import { SettlementPeriod, filterSettlements } from '../../lib/settlementFilters';
import { SettlementStatusBadge } from '../SettlementStatusBadge';
import { EntryRow } from './EntryRow';

export type RecordsSection = 'entries' | 'dues' | 'attendance';

interface MyRecordsProps {
  t: ReturnType<typeof makeT>;
  employee: Employee;
  entries: FinancialEntry[];
  settlements: Settlement[];
  attendance: AttendanceRecord[];
  settings: OfficeSettings;
  today: string;
  now: Date;
  section: RecordsSection;
  onSection: (section: RecordsSection) => void;
  onConfirmReceipt: (settlement: Settlement) => void;
}

const PAGE = 60;
const fieldCls = 'border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white text-slate-900';
const chipCls = (on: boolean) =>
  `px-3.5 py-2 rounded-xl text-sm font-bold border cursor-pointer ${
    on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
  }`;

export const MyRecords: React.FC<MyRecordsProps> = ({
  t,
  employee,
  entries,
  settlements,
  attendance,
  settings,
  today,
  now,
  section,
  onSection,
  onConfirmReceipt,
}) => {
  const lang = settings.language ?? 'ar';
  const money = (n: number) => formatCurrency(n, settings.currency, lang);
  const [filter, setFilter] = useState<PeriodFilter>({ period: 'month' });
  const [visible, setVisible] = useState(PAGE);
  const patch = (next: Partial<PeriodFilter>) => {
    setFilter((f) => ({ ...f, ...next }));
    setVisible(PAGE);
  };

  const myEntries = useMemo(() => inPeriod(entries, employee.id, filter, today), [entries, employee.id, filter, today]);
  const days = useMemo(() => groupByDay(myEntries.slice(0, visible)), [myEntries, visible]);
  // مجموع اليوم من كل معاملاته، لا من المعروض منها فقط
  const dayTotals = useMemo(() => new Map(groupByDay([...myEntries]).map((d) => [d.date, d.total])), [myEntries]);
  const myDues = useMemo(
    // غير المصروف يظهر دائماً: راتب الشهر الماضي يُعتمد هذا الشهر فتخفيه الفترة
    () => [
      ...filterSettlements(settlements, { period: 'all', employeeId: employee.id, status: 'unpaid' }, today),
      ...filterSettlements(settlements, { ...filter, employeeId: employee.id, status: 'paid' }, today),
    ],
    [settlements, employee.id, filter, today]
  );
  const myAttendance = useMemo(() => inPeriod(attendance, employee.id, filter, today), [attendance, employee.id, filter, today]);

  const sum = (list: { amount: number }[]) => round2(list.reduce((s, x) => s + x.amount, 0));
  const paid = sum(myDues.filter((d) => d.status === 'paid'));

  const hero =
    section === 'entries'
      ? { value: money(sum(myEntries)), label: t('recordsSalesTotal'), note: t('totalsCount', { count: myEntries.length }) }
      : section === 'dues'
      ? { value: money(round2(sum(myDues) - paid)), label: t('totalsUnpaid'), note: `${t('totalsPaid')}: ${money(paid)}` }
      : {
          value: formatWorkedDuration(totalWorkedMinutes(myAttendance, today, now), lang),
          label: t('workedHoursLabel'),
          note: t('attendanceDaysCount', { count: myAttendance.length }),
        };

  const total = section === 'entries' ? myEntries.length : section === 'dues' ? myDues.length : myAttendance.length;

  const periods: [SettlementPeriod, string][] = [
    ['week', t('periodWeek')],
    ['month', t('periodMonth')],
    ['all', t('periodAll')],
    ['custom', t('periodCustom')],
  ];
  const sections: [RecordsSection, string][] = [
    ['entries', t('recordsEntries')],
    ['dues', t('recordsDues')],
    ['attendance', t('recordsAttendance')],
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl">
      <div className="p-4 sm:p-6 space-y-4 border-b border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label={t('tabRecords')} className="flex flex-wrap gap-1.5">
            {sections.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={section === value}
                onClick={() => {
                  onSection(value);
                  setVisible(PAGE);
                }}
                className={chipCls(section === value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('detailPeriod')}
              value={filter.period}
              onChange={(e) => patch({ period: e.target.value as SettlementPeriod })}
              className={fieldCls}
            >
              {periods.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {filter.period === 'custom' && (
              <>
                <input type="date" aria-label={t('fromDate')} value={filter.from ?? ''} onChange={(e) => patch({ from: e.target.value })} className={fieldCls} />
                <input type="date" aria-label={t('toDate')} value={filter.to ?? ''} onChange={(e) => patch({ to: e.target.value })} className={fieldCls} />
              </>
            )}
          </div>
        </div>
        <div>
          <span className="block text-sm text-slate-500">{hero.label}</span>
          <span data-testid="records-total" className="block text-4xl font-black text-slate-900 tabular-nums">{hero.value}</span>
          <span className="block mt-1 text-xs text-slate-500">{hero.note}</span>
        </div>
      </div>

      {total === 0 && <p className="p-8 text-center text-sm text-slate-500">{t('noRecordsInPeriod')}</p>}

      {section === 'entries' &&
        days.map((day) => (
          <section key={day.date} className="px-4 sm:px-6 py-4 border-b border-slate-200 last:border-b-0">
            <h3 className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-slate-500">{formatShortDate(day.date, lang)}</span>
              <span className="font-black text-slate-900 tabular-nums">{money(dayTotals.get(day.date) ?? day.total)}</span>
            </h3>
            <ul className="mt-1 divide-y divide-slate-100">
              {day.rows.map((e) => (
                <EntryRow key={e.id} entry={e} settings={settings} />
              ))}
            </ul>
          </section>
        ))}

      {section === 'dues' && (
        <ul className="divide-y divide-slate-100">
          {myDues.slice(0, visible).map((s) => (
            <li key={s.id} className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{formatPeriod(s.periodStart, s.periodEnd, lang)}</span>
                  <SettlementStatusBadge status={s.status} language={lang} />
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {isSalarySettlement(s) ? (
                    t('salaryLabel')
                  ) : (
                    <span dir="ltr">{money(s.grossRevenue)} × {Math.round(s.commissionRate * 10000) / 100}%</span>
                  )}{' '}
                  ·{' '}
                  <span className="font-mono" dir="ltr">{s.voucherNo}</span>
                </div>
              </div>
              <div className="flex items-center gap-3 ms-auto">
                {s.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => onConfirmReceipt(s)}
                    className="px-3.5 py-2 rounded-xl text-sm font-bold border border-slate-300 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    {t('confirmReceiptShort')}
                  </button>
                )}
                <span className="font-black text-slate-900 tabular-nums">{money(s.amount)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {section === 'attendance' && (
        <ul className="divide-y divide-slate-100">
          {myAttendance.slice(0, visible).map((r) => {
            const missing = isMissingClockOut(r, today);
            const pause = missing ? 0 : breakMinutes(r, now);
            return (
              <li key={r.id} className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900">{formatShortDate(r.date, lang)}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {formatTimeArabic(r.clockIn, lang)} –{' '}
                    {r.clockOut ? formatTimeArabic(r.clockOut, lang) : missing ? t('clockOutMissing') : t('statusWorking')}
                    {pause > 0 ? ` · ${t('breakLabel')} ${formatWorkedDuration(pause, lang)}` : ''}
                  </div>
                </div>
                <span className="font-black text-slate-900 tabular-nums shrink-0">
                  {missing ? '—' : formatWorkedDuration(workedMinutes(r, now), lang)}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {total > visible && (
        <button
          type="button"
          onClick={() => setVisible((n) => n + PAGE)}
          className="w-full py-3 text-sm font-bold text-slate-600 hover:bg-slate-100 border-t border-slate-200 rounded-b-2xl cursor-pointer"
        >
          {t('showMoreCount', { count: total - visible })}
        </button>
      )}
    </div>
  );
};
