/**
 * يومية الموظف: رقم واحد يقود (مبيعات اليوم)، وتحته تفصيله بعمود مبالغ ثابت.
 */
import React from 'react';
import type { FinancialEntry, OfficeSettings, PaymentMethod } from '../../types';
import type { makeT } from '../../lib/i18n';
import { formatCurrency, getPaymentMethodLabel } from '../../lib/formatters';

interface DayLedgerProps {
  t: ReturnType<typeof makeT>;
  entries: FinancialEntry[];
  settings: OfficeSettings;
  /** null لمن لا يستحق نسبة */
  commission: { rate: number; amount: number } | null;
}

export const DayLedger: React.FC<DayLedgerProps> = ({ t, entries, settings, commission }) => {
  const lang = settings.language ?? 'ar';
  const money = (n: number) => formatCurrency(n, settings.currency, lang);
  const sum = (method?: PaymentMethod) =>
    entries.reduce((total, e) => (!method || e.paymentMethod === method ? total + e.amount : total), 0);

  const rows: [string, number][] = [
    [t('cashWithMe'), sum('cash')],
    [getPaymentMethodLabel('card', lang), sum('card')],
    [getPaymentMethodLabel('transfer', lang), sum('transfer')],
  ];

  return (
    <section aria-label={t('mySalesToday')} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6">
      <div data-ledger-row>
        <span className="block text-sm text-slate-500">{t('mySalesToday')}</span>
        <span data-amount className="block mt-1 text-4xl font-black text-slate-900 tabular-nums">{money(sum())}</span>
        <span className="block mt-1 text-xs text-slate-500">{t('totalEntriesToday', { count: entries.length })}</span>
      </div>

      <dl className="mt-4 border-t border-slate-200">
        {rows.map(([label, amount]) => (
          <div key={label} data-ledger-row className="flex items-baseline justify-between gap-3 py-2.5 border-b border-slate-100 text-sm">
            <dt className="text-slate-500">{label}</dt>
            <dd data-amount className="font-bold text-slate-900 tabular-nums">{money(amount)}</dd>
          </div>
        ))}
        {commission && (
          <div data-ledger-row className="flex items-baseline justify-between gap-3 pt-3 text-sm">
            <dt className="text-slate-900 font-bold">
              {t('myTodayEarned')} <span className="font-medium text-slate-500">({Math.round(commission.rate * 10000) / 100}%)</span>
            </dt>
            <dd data-amount className="font-bold text-slate-900 tabular-nums">{money(commission.amount)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
};
