/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * بطاقة «رواتب مستحقة»: فترات كل موظف براتب مع حضوره فيها.
 * الغياب لا يُخصم تلقائياً؛ المدير يرى الحضور ويعدّل المبلغ قبل الاعتماد إن أراد.
 */
import React, { useEffect, useState } from 'react';
import { Employee, OfficeSettings } from '../types';
import { formatWorkedDuration } from '../lib/attendance';
import { formatCurrency, formatPeriod } from '../lib/formatters';
import { makeT } from '../lib/i18n';
import { SalaryDue } from '../lib/salary';
import { round2 } from '../lib/settlement';

interface SalaryDuesCardProps {
  dues: SalaryDue[];
  /** موظفون براتب بلا تاريخ بدء احتساب */
  undated: Employee[];
  settings: OfficeSettings;
  today: string;
  /** false = لم يُعتمد (تغيّرت البيانات أو المبلغ غير صالح) */
  onApprove: (due: SalaryDue, amount: number) => boolean;
  onSetStart: (employee: Employee, date: string) => void;
}

const outlineBtn =
  'border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 px-3.5 py-2 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const fieldCls = 'border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white text-slate-900';

export const SalaryDuesCard: React.FC<SalaryDuesCardProps> = ({ dues, undated, settings, today, onApprove, onSetStart }) => {
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const money = (n: number) => formatCurrency(n, settings.currency, lang);
  const [selected, setSelected] = useState<SalaryDue | null>(null);

  if (dues.length === 0 && undated.length === 0) return null;

  const total = round2(dues.filter((d) => d.complete).reduce((sum, d) => sum + d.amount, 0));
  const oldest = new Map<string, SalaryDue>();
  for (const d of dues) if (!oldest.has(d.employeeId)) oldest.set(d.employeeId, d);

  return (
    <section aria-labelledby="salary-dues-title" className="bg-white rounded-2xl border border-slate-200">
      <div className="p-4 sm:p-5 flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200">
        <div>
          <h3 id="salary-dues-title" className="text-sm font-bold text-slate-900">{t('salaryDuesTitle')}</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-prose">{t('salaryDuesHint')}</p>
        </div>
        <span data-testid="salary-total" className="text-xl font-black text-slate-900 tabular-nums">{money(total)}</span>
      </div>

      <ul className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
        {undated.map((e) => (
          <UndatedRow key={e.id} employee={e} t={t} today={today} onSave={(date) => onSetStart(e, date)} />
        ))}
        {dues.map((d) => {
          const isOldest = oldest.get(d.employeeId) === d;
          return (
            <li key={`${d.employeeId}|${d.periodStart}`} className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">
                  {d.employeeName}{' '}
                  {!d.complete && <span className="font-medium text-amber-700">({t('salaryRunning')})</span>}
                </div>
                <div className="text-xs text-slate-500 mt-1">{formatPeriod(d.periodStart, d.periodEnd, lang)}</div>
                <div className="text-xs text-slate-500">
                  {t('salaryAttendance', { days: d.attendedDays, hours: formatWorkedDuration(d.workedMinutes, lang) })}
                  {d.missingClockOuts > 0 && ` · ${t('missingClockOutsCount', { count: d.missingClockOuts })}`}
                </div>
              </div>
              <div className="flex items-center gap-3 ms-auto">
                <span className="text-sm font-bold text-slate-900 tabular-nums">{money(d.amount)}</span>
                <button
                  type="button"
                  disabled={!isOldest}
                  title={isOldest ? undefined : t('salaryOldestFirst')}
                  onClick={() => setSelected(d)}
                  className={outlineBtn}
                >
                  {d.complete ? t('approveUnsettled') : t('salarySettleEarly')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {selected && (
        <ApproveDialog
          due={selected}
          t={t}
          lang={lang}
          money={money}
          onClose={() => setSelected(null)}
          onApprove={(amount) => {
            const ok = onApprove(selected, amount);
            if (ok) setSelected(null);
            return ok;
          }}
        />
      )}
    </section>
  );
};

type T = ReturnType<typeof makeT>;

function UndatedRow({ employee, t, today, onSave }: { employee: Employee; t: T; today: string; onSave: (date: string) => void }) {
  const [date, setDate] = useState(`${today.slice(0, 7)}-01`);
  return (
    <li className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-sm font-bold text-slate-900">{employee.name}</div>
        <div className="text-xs text-amber-700">{t('salaryStartMissing')}</div>
      </div>
      <form
        className="flex items-center gap-2 ms-auto"
        onSubmit={(e) => {
          e.preventDefault();
          if (date) onSave(date);
        }}
      >
        <input
          type="date"
          required
          aria-label={`${t('salaryFromLabel')} — ${employee.name}`}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={fieldCls}
        />
        <button type="submit" className={outlineBtn}>{t('save')}</button>
      </form>
    </li>
  );
}

function ApproveDialog({
  due,
  t,
  lang,
  money,
  onApprove,
  onClose,
}: {
  due: SalaryDue;
  t: T;
  lang: 'ar' | 'en';
  money: (n: number) => string;
  onApprove: (amount: number) => boolean;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(String(due.amount));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="salary-approve-title"
        onSubmit={(e) => {
          e.preventDefault();
          setFailed(!onApprove(parseFloat(amount)));
        }}
        className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-6 space-y-4"
      >
        <div>
          <h3 id="salary-approve-title" className="text-lg font-black text-slate-900">{t('salaryApproveTitle')}</h3>
          <p className="text-sm text-slate-500 mt-1">
            {due.employeeName} · {formatPeriod(due.periodStart, due.periodEnd, lang)}
          </p>
        </div>
        <dl className="text-sm border-y border-slate-200 divide-y divide-slate-100">
          {[
            [due.cycle === 'daily' ? t('salaryPerDay') : t('salaryFull'), money(due.fullSalary)],
            [t('salaryComputed'), money(due.amount)],
            [t('thAttendanceDays'), String(due.attendedDays)],
            [t('workedHoursLabel'), formatWorkedDuration(due.workedMinutes, lang)],
            [t('thMissingClockOut'), String(due.missingClockOuts)],
          ].map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-2">
              <dt className="text-slate-500">{label}</dt>
              <dd className="font-bold text-slate-900 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div>
          <label htmlFor="salary-amount" className="block text-sm font-bold text-slate-900 mb-1.5">{t('salaryApprovedAmount')}</label>
          <input
            id="salary-amount"
            autoFocus
            type="number"
            step="any"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setFailed(false);
            }}
            className={`${fieldCls} w-full text-lg font-bold tabular-nums`}
          />
          <p className="text-xs text-slate-500 mt-1.5">{t('salaryAmountHint')}</p>
        </div>
        {failed && <p role="alert" className="text-sm font-bold text-rose-600">{t('salaryApproveFailed')}</p>}
        <div className="flex gap-2">
          <button type="submit" className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold cursor-pointer">
            {t('approveUnsettledConfirmBtn')}
          </button>
          <button type="button" onClick={onClose} className={outlineBtn}>{t('cancel')}</button>
        </div>
      </form>
    </div>
  );
}
