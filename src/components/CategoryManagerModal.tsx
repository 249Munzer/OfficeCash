/**
 * نافذة «إدارة الأقسام»: تعرض الأقسام الافتراضية مجمّعة حسب الوزارة، وتتيح للمدير إضافة
 * أقسام خاصة بالمكتب (تحت وزارة موجودة أو جهة جديدة) وحذف ما لا تستخدمه أي خدمة.
 * الأقسام المضافة تُحفظ في الإعدادات (customCategories) فتُزامن مع أجهزة المكتب.
 */
import React, { useMemo, useState } from 'react';
import { X, Plus, Trash2, FolderTree } from 'lucide-react';
import { Service } from '../types';
import { makeT } from '../lib/i18n';
import {
  CustomCategory,
  CATEGORY_NAME_MAX,
  DEFAULT_CATEGORY_GROUPS,
  buildCategoryGroups,
} from '../lib/categories';
import { useToast } from './Toast';

const NEW_GROUP = '__new__';

interface CategoryManagerModalProps {
  custom: CustomCategory[];
  services: Service[];
  language?: 'ar' | 'en';
  onSave: (next: CustomCategory[]) => Promise<void> | void;
  onClose: () => void;
}

export const CategoryManagerModal: React.FC<CategoryManagerModalProps> = ({
  custom,
  services,
  language = 'ar',
  onSave,
  onClose,
}) => {
  const t = makeT(language);
  const { showError, showSuccess } = useToast();
  const groups = useMemo(() => buildCategoryGroups(custom, []), [custom]);
  const [group, setGroup] = useState<string>(DEFAULT_CATEGORY_GROUPS[0].group);
  const [newGroup, setNewGroup] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  const usage = (cat: string) => services.filter((s) => s.category === cat).length;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const g = (group === NEW_GROUP ? newGroup : group).trim().replace(/\s+/g, ' ');
    const n = name.trim().replace(/\s+/g, ' ');
    if (!g || !n) {
      showError(t('catMgrErrRequired'));
      return;
    }
    if (groups.some((x) => x.items.includes(n))) {
      showError(t('catMgrErrDuplicate'));
      return;
    }
    setSaving(true);
    try {
      await onSave([...custom, { group: g, name: n }]);
      showSuccess(t('catMgrAdded', { name: n }));
      setName('');
      setNewGroup('');
      setGroup(g);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (cat: string) => {
    if (usage(cat) > 0) return;
    setSaving(true);
    try {
      await onSave(custom.filter((c) => c.name !== cat));
    } finally {
      setSaving(false);
    }
  };

  const customNames = new Set(custom.map((c) => c.name));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cat-mgr-title"
        className="bg-white w-full max-w-2xl max-h-[90dvh] rounded-2xl shadow-2xl flex flex-col"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-6 pb-4">
          <div>
            <h3 id="cat-mgr-title" className="font-bold text-slate-900 flex items-center gap-2">
              <FolderTree className="w-5 h-5 text-blue-600" />
              <span>{t('catMgrTitle')}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">{t('catMgrSubtitle')}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer" aria-label={t('cancel')}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleAdd} className="p-6 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-b border-slate-100">
          <div>
            <label htmlFor="cat-mgr-group" className="block font-bold text-slate-700 mb-1">{t('catMgrGroupLabel')}</label>
            <select
              id="cat-mgr-group"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              className="w-full border border-slate-200 rounded-xl p-2.5 font-bold bg-white"
            >
              {groups.map((g) => (
                <option key={g.group} value={g.group}>{g.group}</option>
              ))}
              <option value={NEW_GROUP}>{t('catMgrNewGroupOption')}</option>
            </select>
            {group === NEW_GROUP && (
              <input
                type="text"
                value={newGroup}
                maxLength={CATEGORY_NAME_MAX}
                onChange={(e) => setNewGroup(e.target.value)}
                placeholder={t('catMgrNewGroupPlaceholder')}
                aria-label={t('catMgrNewGroupPlaceholder')}
                className="mt-2 w-full border border-slate-200 rounded-xl p-2.5 font-bold"
                autoFocus
              />
            )}
          </div>
          <div>
            <label htmlFor="cat-mgr-name" className="block font-bold text-slate-700 mb-1">{t('catMgrNameLabel')}</label>
            <input
              id="cat-mgr-name"
              type="text"
              value={name}
              maxLength={CATEGORY_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('catMgrNamePlaceholder')}
              className="w-full border border-slate-200 rounded-xl p-2.5 font-bold"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white px-5 py-2.5 rounded-full font-bold flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t('catMgrAdd')}</span>
            </button>
          </div>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto p-6 pt-4 space-y-4">
          {groups.map((g) => (
            <section key={g.group}>
              <h4 className="text-sm font-bold text-slate-900 mb-2">{g.group}</h4>
              <ul className="flex flex-wrap gap-2">
                {g.items.map((cat) => {
                  const isCustom = customNames.has(cat);
                  const used = usage(cat);
                  return (
                    <li
                      key={cat}
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                        isCustom ? 'bg-blue-50 border-blue-200 text-slate-900' : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span>{cat}</span>
                      {used > 0 && <span className="text-slate-500 font-medium">({used})</span>}
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() => handleRemove(cat)}
                          disabled={saving || used > 0}
                          title={used > 0 ? t('catMgrInUse', { count: String(used) }) : t('catMgrDelete')}
                          aria-label={`${t('catMgrDelete')}: ${cat}`}
                          className="text-rose-600 hover:text-rose-700 disabled:text-slate-300 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <p className="text-xs text-slate-500">{t('catMgrLegend')}</p>
        </div>
      </div>
    </div>
  );
};
