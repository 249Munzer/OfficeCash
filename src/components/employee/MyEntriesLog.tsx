/**
 * سجل معاملات الموظف الحالي لليوم مع بحث محلي (الخدمة، البيان، المبلغ).
 */
import React, { useState } from 'react';
import { Clock, Receipt, Search } from 'lucide-react';
import type { FinancialEntry, OfficeSettings } from '../../types';
import { formatCurrency, formatTimeArabic, getPaymentMethodLabel } from '../../lib/formatters';
import type { makeT } from '../../lib/i18n';

interface MyEntriesLogProps {
  t: ReturnType<typeof makeT>;
  entries: FinancialEntry[];
  settings: OfficeSettings;
}

export const MyEntriesLog: React.FC<MyEntriesLogProps> = ({ t, entries, settings }) => {
  const [search, setSearch] = useState<string>('');
  const lang = settings.language ?? 'ar';
  const q = search.toLowerCase();
  const filtered = entries.filter(
    (e) =>
      e.serviceName.toLowerCase().includes(q) ||
      (e.statement && e.statement.toLowerCase().includes(q)) ||
      e.amount.toString().includes(search)
  );

  return (
    <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">{t('myEntriesTitle')}</h3>
          <p className="text-xs text-slate-400">{t('myEntriesSubtitle')}</p>
        </div>
        <span className="bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-200 text-xs font-bold px-2.5 py-1 rounded-full border border-transparent dark:border-blue-900">
          {t('entriesCountBadge', { count: entries.length })}
        </span>
      </div>

      {/* Search Bar for personal entries */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-3" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('searchMyEntries')}
          className="w-full pl-3 pr-8 py-2 bg-slate-100 dark:bg-blue-950/80 border border-slate-200 dark:border-blue-900 rounded-xl text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* Table / List of Personal Entries */}
      {filtered.length === 0 ? (
        <div className="text-center py-10 text-slate-400 space-y-2 border border-dashed border-slate-200 dark:border-blue-900/60 rounded-2xl">
          <Receipt className="w-8 h-8 mx-auto text-slate-300 dark:text-blue-300" />
          <p className="text-xs font-medium">{t('noEntriesYet')}</p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
          {filtered.map((entry) => (
            <div
              key={entry.id}
              className="p-3.5 bg-blue-950/50 dark:bg-blue-950/70 hover:bg-blue-900/60 rounded-2xl border border-blue-900/60 flex items-center justify-between gap-3 transition-all"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-xs text-white truncate" title={entry.serviceName}>{entry.serviceName}</span>
                  <span className="text-xs bg-blue-900/80 border border-blue-700/60 text-blue-100 px-2 py-0.5 rounded-full font-medium">
                    {getPaymentMethodLabel(entry.paymentMethod, lang)}
                  </span>
                </div>
                {entry.statement && (
                  <p className="text-xs text-blue-200/80 line-clamp-1">{entry.statement}</p>
                )}
                <span className="text-xs text-blue-300 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {formatTimeArabic(entry.time, lang)}
                </span>
              </div>

              <div className="text-left shrink-0">
                <span className="text-sm font-extrabold text-white dir-ltr block">
                  {formatCurrency(entry.amount, settings.currency, lang)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
