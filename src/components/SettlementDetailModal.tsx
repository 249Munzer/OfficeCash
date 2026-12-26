/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** تفاصيل سند مستحقات: المبلغ وطريقة حسابه، مراحل التأكيد والصرف، ومعاملات فترته. */
import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { AttendanceRecord, Employee, FinancialEntry, OfficeSettings, Settlement } from '../types';
import {
  formatCurrency,
  formatPeriod,
  formatShortDate,
  formatTimeArabic,
  getDateStringFrom,
  getPaymentMethodLabel,
} from '../lib/formatters';
import { makeT } from '../lib/i18n';
import { entryServiceName } from '../lib/adHoc';
import { formatWorkedDuration, isMissingClockOut, workedMinutes } from '../lib/attendance';
import { isSalarySettlement } from '../lib/salary';
import { getTodayDateString } from '../lib/formatters';
import { SettlementStatusBadge } from './SettlementStatusBadge';

interface SettlementDetailModalProps {
  settlement: Settlement;
  /** معاملات الموظف ضمن فترة السند */
  entries: FinancialEntry[];
  /** حضور الموظف ضمن الفترة، يظهر في سند الراتب */
  attendance: AttendanceRecord[];
  /** سندات أخرى لنفس الموظف ونفس اليوم */
  siblings: Settlement[];
  employees: Employee[];
  settings: OfficeSettings;
  onClose: () => void;
  onPay?: () => void;
}

export const SettlementDetailModal: React.FC<SettlementDetailModalProps> = ({
  settlement: s,
  entries,
  attendance,
  siblings,
  employees,
  settings,
  onClose,
  onPay,
}) => {
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const money = (n: number) => formatCurrency(n, settings.currency, lang);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name;

  const stamp = (iso?: string) => {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '—';
    return `${formatShortDate(getDateStringFrom(d), lang)}، ${formatTimeArabic(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`, lang)}`;
  };

  const creator =
    s.createdBy === 'system'
      ? t('createdBySystem')
      : s.createdBy === 'admin'
      ? t('createdByAdmin')
      : nameOf(s.createdBy) ?? s.employeeName;

  const isSalary = isSalarySettlement(s);
  const today = getTodayDateString();

  const facts: [string, string][] = [
    [t('detailPeriod'), formatPeriod(s.periodStart, s.periodEnd, lang)],
    ...(isSalary
      ? ([[t('salaryComputed'), money(s.grossRevenue)]] as [string, string][])
      : ([
          [t('detailGross'), money(s.grossRevenue)],
          [t('detailRate'), `${Math.round(s.commissionRate * 10000) / 100}%`],
        ] as [string, string][])),
    [t('detailCreatedBy'), creator],
    [t('detailCreated'), stamp(s.createdAt)],
    [t('detailEmployeeConfirmed'), stamp(s.employeeConfirmedAt)],
    [t('detailAdminPaid'), stamp(s.adminConfirmedAt)],
  ];

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/60 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settlement-detail-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-w-2xl max-h-[90dvh] rounded-2xl shadow-2xl flex flex-col"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
          <div className="min-w-0">
            <h3 id="settlement-detail-title" className="text-sm font-bold text-slate-900">{t('detailTitle')}</h3>
            <div className="text-xs text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
              <span>{nameOf(s.employeeId) ?? s.employeeName}</span>
              <span className="font-mono" dir="ltr">{s.voucherNo}</span>
              <SettlementStatusBadge status={s.status} language={lang} />
            </div>
          </div>
          <button autoFocus onClick={onClose} aria-label={t('close')} className="text-slate-500 hover:text-slate-900 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          <div>
            <span className="block text-xs text-slate-500">{t('dueAmountColon')}</span>
            <span className="text-3xl font-black text-slate-900 tabular-nums">{money(s.amount)}</span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 py-2 border-b border-slate-100">
                <dt className="text-slate-500">{label}</dt>
                <dd className="font-bold text-slate-900 text-end">{value}</dd>
              </div>
            ))}
          </dl>

          {isSalary ? (
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {t('tabAttendance')} <span className="text-slate-500 font-medium">({attendance.length})</span>
            </h4>
            {attendance.length === 0 ? (
              <p className="text-xs text-slate-500 mt-2">{t('attendanceEmpty')}</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 border-y border-slate-200">
                {attendance.map((r) => {
                  const missing = isMissingClockOut(r, today);
                  return (
                    <li key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <span>
                        <span className="font-bold text-slate-900">{formatShortDate(r.date, lang)}</span>{' '}
                        <span className="text-xs text-slate-500">
                          {formatTimeArabic(r.clockIn, lang)} –{' '}
                          {r.clockOut ? formatTimeArabic(r.clockOut, lang) : missing ? t('clockOutMissing') : t('statusWorking')}
                        </span>
                      </span>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        {missing ? '—' : formatWorkedDuration(workedMinutes(r), lang)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          ) : (
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {t('detailEntries')} <span className="text-slate-500 font-medium">({entries.length})</span>
            </h4>
            {siblings.length > 0 && <p className="text-xs text-amber-700 mt-1">{t('detailSharedDayNote')}</p>}
            {entries.length === 0 ? (
              <p className="text-xs text-slate-500 mt-2">{t('detailNoEntries')}</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 border-y border-slate-200">
                {entries.map((e) => (
                  <li key={e.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate" title={entryServiceName(e, lang)}>{entryServiceName(e, lang)}</div>
                      <div className="text-xs text-slate-500">
                        {formatTimeArabic(e.time, lang)} · {getPaymentMethodLabel(e.paymentMethod, lang)}
                      </div>
                    </div>
                    <span className="font-bold text-slate-900 tabular-nums shrink-0">{money(e.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          )}
        </div>

        {onPay && s.status !== 'paid' && (
          <div className="border-t border-slate-200 p-4">
            <button
              onClick={onPay}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 rounded-xl text-sm font-bold cursor-pointer"
            >
              {t('confirmDisbursementBtn')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
