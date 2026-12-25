/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * شريط الرأس العلوي — شعار/اسم المكتب، تنقل تبويبات، حالة اليوم (مفتوح/مغلق)،
 * إجمالي إيرادات اليوم، عدد المعاملات، زر "معاملة جديدة" (F2)،
 * بحث عام، زر تبديل لغة/مظهر، زر خروج/تبديل حساب.
 * @component
 * @param {Object} props
 * @param {OfficeSettings} props.settings - اسم المكتب، عملة، لغة، مظهر
 * @param {ViewMode} props.currentView - التبويب النشط
 * @param {Function} props.onNavigate - تغيير التبويب
 * @param {Function} props.onOpenFastEntry - فتح FastEntryModal
 * @param {number} props.todayRevenue - إيرادات اليوم للعرض
 * @param {number} props.todayEntriesCount - عدد الحركات اليوم
 * @param {boolean} props.isTodayClosed - حالة اليوم
 * @param {string} props.searchQuery - نص البحث
 * @param {Function} props.onSearchChange - تحديث البحث
 */
import React, { useState, useEffect } from 'react';
import {
  Clock,
  PlusCircle,
  Search,
  CheckCircle2,
  Bell,
  Menu,
} from 'lucide-react';
import { OfficeSettings, ViewMode } from '../types';
import { formatCurrency, uiLocale } from '../lib/formatters';
import { makeT } from '../lib/i18n';
import { AppLogo } from './AppLogo';

interface HeaderProps {
  settings: OfficeSettings;
  currentView: ViewMode;
  onNavigate: (view: ViewMode) => void;
  onOpenFastEntry: () => void;
  todayRevenue: number;
  todayEntriesCount: number;
  isTodayClosed: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  notificationCount?: number;
  onOpenNotifications?: () => void;
  /** يحاذي كتلة الشعار مع عرض الشريط الجانبي حين يكون ظاهراً */
  hasSidebar?: boolean;
  /** يفتح القائمة الجانبية المنزلقة على الشاشات الصغيرة */
  onOpenNav?: () => void;
  /** إجمالي مبيعات المكتب للمدير فقط */
  showOfficeTotals: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  settings,
  currentView,
  onNavigate,
  onOpenFastEntry,
  todayRevenue,
  todayEntriesCount,
  isTodayClosed,
  searchQuery,
  onSearchChange,
  notificationCount = 0,
  onOpenNotifications,
  hasSidebar = false,
  onOpenNav,
  showOfficeTotals,
}) => {
  const [timeStr, setTimeStr] = useState<string>('');
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeStr(
        new Intl.DateTimeFormat(uiLocale(lang), {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }).format(now)
      );
    };

    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, [lang]);

  const getViewTitle = (view: ViewMode): string => {
    switch (view) {
      case 'dashboard':
        return t('dashboard');
      case 'fast_entry':
        return t('fastEntry');
      case 'transactions':
        return t('transactions');
      case 'expenses':
        return t('expenses');
      case 'employees':
        return t('employees');
      case 'settlements':
        return t('settlements');
      case 'services':
        return t('services');
      case 'day_closing':
        return t('dayClosing');
      case 'reports':
        return t('reports');
      case 'settings':
        return t('settings');
      case 'employee_portal':
        return t('employeePortal');
      default:
        return '';
    }
  };

  return (
    <header className="no-print bg-white border-b border-slate-200 text-slate-800 sticky top-0 z-30">
      <div className="flex flex-col md:flex-row md:items-stretch">
        {/* Brand block: same width and charcoal surface as the sidebar rail */}
        <div
          className={`oc-rail flex items-center gap-3 min-w-0 px-5 py-3.5 ${
            hasSidebar
              ? 'md:w-16 md:shrink-0 md:px-0 md:justify-center xl:w-72 xl:px-5 xl:justify-start'
              : 'md:max-w-[34%]'
          }`}
        >
          {hasSidebar && onOpenNav && (
            <button
              type="button"
              onClick={onOpenNav}
              className="md:hidden w-9 h-9 -ms-1 flex items-center justify-center rounded-lg text-[#e4ddd0] hover:bg-white/10 cursor-pointer"
              aria-label={t('openMenu')}
              title={t('openMenu')}
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 overflow-hidden">
            <AppLogo size={36} className="text-[#c0a080]" />
          </div>
          <div className={`min-w-0 ${hasSidebar ? 'md:hidden xl:block' : ''}`}>
            <h1
              className="oc-rail-title text-lg font-extrabold tracking-tight truncate"
              title={settings.officeName}
            >
              {settings.officeName}
            </h1>
            <p className="oc-rail-muted text-xs font-medium truncate">
              {getViewTitle(currentView)}
            </p>
          </div>
        </div>

        <div className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3">
          {/* Center Section: Search Bar */}
          <div className="relative flex-1 min-w-[12rem] max-w-md">
            <div className="absolute inset-y-0 start-0 ps-3.5 flex items-center pointer-events-none text-slate-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                onSearchChange(e.target.value);
                if (currentView !== 'transactions' && e.target.value.trim() !== '') {
                  onNavigate('transactions');
                }
              }}
              placeholder={t('searchPlaceholder')}
              className="w-full pe-4 ps-10 py-2 bg-slate-100 border-none rounded-full text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute inset-y-0 end-0 pe-3 flex items-center text-slate-400 hover:text-slate-700 text-xs"
              >
                ✕
              </button>
            )}
          </div>

          {/* Left Section: Live Stats, Today Status & Fast Entry Button */}
          <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
            {/* Today Status Pill */}
            <div className="hidden lg:flex items-center gap-2 bg-slate-50 border border-slate-200/80 px-3 py-1.5 rounded-full text-xs">
              {isTodayClosed ? (
                <div className="flex items-center gap-1.5 text-amber-600 font-bold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('todayClosed')}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-emerald-600 font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>{t('todayOpen')}</span>
                </div>
              )}
              {showOfficeTotals && (
                <>
                  <div className="h-3 w-px bg-slate-200 mx-1"></div>
                  <div className="text-slate-800 font-extrabold dir-ltr">
                    {formatCurrency(todayRevenue, settings.currency, lang)}
                  </div>
                  <span className="text-slate-400">
                    {t('headerEntriesCount', { count: todayEntriesCount })}
                  </span>
                </>
              )}
            </div>

            {/* Notification Bell */}
            {onOpenNotifications && (
              <button
                onClick={onOpenNotifications}
                className="relative w-9 h-9 flex items-center justify-center rounded-full bg-slate-50 border border-slate-200/80 text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-all cursor-pointer"
                title={t('notifications')}
              >
                <Bell className="w-4 h-4" />
                {notificationCount > 0 && (
                  <span className="absolute -top-1 -end-1 min-w-4.5 h-4.5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white">
                    {notificationCount > 99 ? '99+' : notificationCount}
                  </span>
                )}
              </button>
            )}

            {/* Live Clock */}
            <div className="hidden sm:flex items-center gap-1.5 text-slate-500 text-xs font-mono bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200/80">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>{timeStr}</span>
            </div>

            {/* Primary Fast Entry Action */}
            <button
              onClick={onOpenFastEntry}
              className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
              title={t('fastEntryTooltip')}
            >
              <PlusCircle className="w-4 h-4" />
              <span>{t('newTransactionBtn')}</span>
              <kbd className="hidden sm:inline-block text-xs bg-blue-700 text-blue-100 px-1.5 py-0.5 rounded-full font-mono">
                F2
              </kbd>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
