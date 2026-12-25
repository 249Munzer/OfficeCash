import React from 'react';
import type { FinancialEntry, OfficeSettings } from '../../types';
import { formatCurrency, formatTimeArabic, getPaymentMethodLabel } from '../../lib/formatters';

/** صف معاملة: الخدمة وتفاصيلها، والمبلغ في عمود ثابت. */
export const EntryRow: React.FC<{ entry: FinancialEntry; settings: OfficeSettings }> = ({ entry, settings }) => {
  const lang = settings.language ?? 'ar';
  return (
    <li className="py-2.5 flex items-baseline justify-between gap-3">
      <div className="min-w-0">
        <div className="text-sm font-bold text-slate-900 truncate" title={entry.serviceName}>{entry.serviceName}</div>
        <div className="text-xs text-slate-500 break-words">
          {formatTimeArabic(entry.time, lang)} · {getPaymentMethodLabel(entry.paymentMethod, lang)}
          {entry.statement ? ` · ${entry.statement}` : ''}
        </div>
      </div>
      <span className="text-sm font-bold text-slate-900 tabular-nums shrink-0">
        {formatCurrency(entry.amount, settings.currency, lang)}
      </span>
    </li>
  );
};
