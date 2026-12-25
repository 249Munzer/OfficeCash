/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * بطاقة «أيام سابقة غير مُصفّاة»: أيام انتهت دون إنهاء دوام أو إقفال يوم.
 * يعتمدها المدير يوماً يوماً أو دفعة واحدة، ولا تظهر إن لم يوجد شيء.
 */
import React, { useState } from 'react';
import { OfficeSettings } from '../types';
import { UnsettledDay, round2 } from '../lib/settlement';
import { formatCurrency, formatShortDate } from '../lib/formatters';
import { makeT } from '../lib/i18n';
import { ConfirmModal } from './ConfirmModal';

interface UnsettledDaysCardProps {
  days: UnsettledDay[];
  settings: OfficeSettings;
  onApprove: (days: UnsettledDay[]) => void;
}

export const UnsettledDaysCard: React.FC<UnsettledDaysCardProps> = ({ days, settings, onApprove }) => {
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const [confirmAll, setConfirmAll] = useState(false);

  if (days.length === 0) return null;

  const total = round2(days.reduce((sum, d) => sum + d.remainingAmount, 0));
  const money = (n: number) => formatCurrency(n, settings.currency, lang);

  return (
    <section aria-labelledby="unsettled-days-title" className="bg-white rounded-2xl border border-amber-300">
      <div className="p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200">
        <div className="min-w-0">
          <h3 id="unsettled-days-title" className="text-sm font-bold text-slate-900">
            {t('unsettledDaysTitle')}
          </h3>
          <p className="text-3xl font-black text-slate-900 mt-1 tabular-nums">{money(total)}</p>
          <p className="text-xs text-slate-500 mt-1 max-w-prose">
            {t('unsettledDaysCount', { count: days.length })} · {t('unsettledDaysHint')}
          </p>
        </div>
        <button
          onClick={() => setConfirmAll(true)}
          className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl text-sm font-bold shrink-0 cursor-pointer"
        >
          {t('approveAllUnsettled')}
        </button>
      </div>

      <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
        {days.map((d) => (
          <li key={`${d.employeeId}|${d.date}`} className="px-5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate" title={d.employeeName}>{d.employeeName}</div>
              <div className="text-xs text-slate-500">
                {formatShortDate(d.date, lang)} · {t('unsettledEntriesCount', { count: d.entriesCount })}
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="text-sm font-bold text-slate-900 tabular-nums">{money(d.remainingAmount)}</span>
              <button
                onClick={() => onApprove([d])}
                className="border border-slate-300 hover:bg-slate-100 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
              >
                {t('approveUnsettled')}
              </button>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmModal
        isOpen={confirmAll}
        title={t('approveAllUnsettled')}
        message={t('approveAllUnsettledConfirm', { count: days.length, total: money(total) })}
        language={lang}
        confirmText={t('approveUnsettledConfirmBtn')}
        isDanger={false}
        onConfirm={() => onApprove(days)}
        onClose={() => setConfirmAll(false)}
      />
    </section>
  );
};
