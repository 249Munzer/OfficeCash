/**
 * معاملات الموظف الحالي لليوم مع بحث محلي (الخدمة، البيان، المبلغ).
 */
import React, { useState } from 'react';
import { Search } from 'lucide-react';
import type { FinancialEntry, OfficeSettings } from '../../types';
import type { makeT } from '../../lib/i18n';
import { entryServiceName } from '../../lib/adHoc';
import { EntryRow } from './EntryRow';

interface MyEntriesLogProps {
  t: ReturnType<typeof makeT>;
  entries: FinancialEntry[];
  settings: OfficeSettings;
}

export const MyEntriesLog: React.FC<MyEntriesLogProps> = ({ t, entries, settings }) => {
  const [search, setSearch] = useState<string>('');
  const q = search.trim().toLowerCase();
  const filtered = entries.filter(
    (e) =>
      entryServiceName(e, settings.language).toLowerCase().includes(q) ||
      (e.statement && e.statement.toLowerCase().includes(q)) ||
      e.amount.toString().includes(q)
  );

  return (
    <section aria-label={t('myEntriesTitle')} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6">
      <h2 className="text-lg font-black text-slate-900">{t('myEntriesTitle')}</h2>
      {entries.length > 0 && (
        <div className="relative mt-3">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('searchMyEntries')}
            placeholder={t('searchMyEntries')}
            className="w-full ps-9 pe-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}
      {filtered.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">{entries.length === 0 ? t('noEntriesYet') : t('noSearchResults')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 max-h-96 overflow-y-auto">
          {filtered.map((entry) => (
            <EntryRow key={entry.id} entry={entry} settings={settings} />
          ))}
        </ul>
      )}
    </section>
  );
};
