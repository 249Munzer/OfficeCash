/**
 * شريط التنقل الجانبي — قائمة الشاشات (لوحة التحكم، إدخال سريع، معاملات، تقارير، إعدادات...)
 * مع شارات الإشعارات للعدد اليومي للمعاملات والمصروفات والتسويات المعلقة، ودعم اللغة.
 * @component
 * @param {Object} props
 * @param {ViewMode} props.currentView - الشاشة الحالية المحددة
 * @param {Function} props.onNavigate - التنقل إلى شاشة
 * @param {number} props.todayEntriesCount - عدد معاملات اليوم (شارة)
 * @param {number} props.todayExpensesCount - عدد مصروفات اليوم (شارة)
 * @param {number} props.settlementsPendingCount - عدد التسويات المعلقة (شارة)
 * @param {string} props.language - اللغة: عربي أو إنجليزي (اختياري)
 */
import React from 'react';
import {
  LayoutDashboard,
  PlusCircle,
  Receipt,
  Wallet,
  Users,
  Briefcase,
  Lock,
  BarChart3,
  Settings,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  HandCoins,
} from 'lucide-react';
import { ViewMode } from '../types';
import { makeT } from '../lib/i18n';

interface SidebarProps {
  currentView: ViewMode;
  onNavigate: (view: ViewMode) => void;
  todayEntriesCount: number;
  todayExpensesCount: number;
  settlementsPendingCount: number;
  language?: 'ar' | 'en';
  /** على الشاشات الصغيرة: هل اللوحة المنزلقة مفتوحة */
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  onNavigate,
  todayEntriesCount,
  todayExpensesCount,
  settlementsPendingCount,
  language = 'ar',
  mobileOpen = false,
  onCloseMobile,
}) => {
  const t = makeT(language);
  const isEn = language === 'en';

  const menuItems: {
    id: ViewMode;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    hotkey?: string;
  }[] = [
    {
      id: 'dashboard',
      label: t('navDashboard'),
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'fast_entry',
      label: t('navFastEntry'),
      icon: <PlusCircle className="w-4 h-4" />,
      hotkey: 'F2',
    },
    {
      id: 'employee_portal',
      label: t('navEmployeePortal'),
      icon: <UserCheck className="w-4 h-4" />,
    },
    {
      id: 'settlements',
      label: t('navSettlements'),
      icon: <HandCoins className="w-4 h-4" />,
      badge: settlementsPendingCount,
    },
    {
      id: 'transactions',
      label: t('navTransactions'),
      icon: <Receipt className="w-4 h-4" />,
      badge: todayEntriesCount,
    },
    {
      id: 'expenses',
      label: t('navExpenses'),
      icon: <Wallet className="w-4 h-4" />,
      badge: todayExpensesCount,
    },
    {
      id: 'day_closing',
      label: t('navDayClosing'),
      icon: <Lock className="w-4 h-4" />,
    },
    {
      id: 'employees',
      label: t('navEmployees'),
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: 'services',
      label: t('navServices'),
      icon: <Briefcase className="w-4 h-4" />,
    },
    {
      id: 'reports',
      label: t('navReports'),
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: 'settings',
      label: t('navSettings'),
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const ChevronIcon = isEn ? ChevronRight : ChevronLeft;

  const go = (view: ViewMode) => {
    onNavigate(view);
    onCloseMobile?.();
  };

  /*
   * Responsive rail:
   *  - < md  : hidden off-canvas drawer (w-72), opened from the header menu button
   *  - md..xl: icon-only rail (w-16); labels stay in the DOM as sr-only + title tooltip
   *  - >= xl : full rail with labels (w-72)
   */
  const labelCls = 'md:sr-only xl:not-sr-only xl:whitespace-nowrap';

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden no-print"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`oc-rail no-print flex flex-col shrink-0 h-full w-72 fixed inset-y-0 start-0 z-50 transition-transform duration-200 md:static md:z-auto md:w-16 xl:w-72 ${
          mobileOpen ? 'translate-x-0' : 'max-md:rtl:translate-x-full max-md:ltr:-translate-x-full'
        }`}
      >
        <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-2 xl:px-3 py-4">
          <nav className="space-y-0.5">
            {menuItems.map((item) => {
              const isActive = currentView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => go(item.id)}
                  title={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`oc-rail-item relative w-full flex items-center justify-between md:justify-center xl:justify-between gap-2 ps-4 pe-3 md:px-0 xl:ps-4 xl:pe-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
                    isActive ? 'is-active font-bold' : 'font-medium'
                  }`}
                >
                  {isActive && (
                    <span aria-hidden="true" className="absolute inset-y-2 start-0 w-1 rounded-full bg-[#c0a080]" />
                  )}
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="oc-rail-icon shrink-0 relative">
                      {item.icon}
                      {item.badge !== undefined && item.badge > 0 && (
                        <span aria-hidden="true" className="hidden md:block xl:hidden absolute -top-1 -end-1 w-2 h-2 rounded-full bg-[#c0a080]" />
                      )}
                    </span>
                    <span className={`truncate ${labelCls}`}>{item.label}</span>
                  </div>

                  <div className="flex md:hidden xl:flex items-center gap-1.5 shrink-0">
                    {item.hotkey && (
                      <kbd className="text-[11px] font-extrabold font-mono bg-amber-400 text-[#1c1b19] px-1.5 py-0.5 rounded-md">
                        {item.hotkey}
                      </kbd>
                    )}
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="oc-rail-badge text-xs min-w-6 text-center px-1.5 py-0.5 rounded-full font-bold">
                        {item.badge}
                      </span>
                    )}
                    {isActive && <ChevronIcon className="w-3.5 h-3.5 text-[#c0a080]" />}
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Quick Day Closing Action Button & Footer Info */}
        <div className="shrink-0 p-4 md:p-2 xl:p-4 border-t border-white/10 space-y-3">
          <button
            onClick={() => go('day_closing')}
            title={t('closeDailyAccounts')}
            className="oc-gold-btn w-full py-3 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span className={labelCls}>{t('closeDailyAccounts')}</span>
          </button>

          <div className="oc-rail-muted text-xs flex md:hidden xl:flex items-center justify-between gap-2">
            <span>{t('statusLocalConnected')}</span>
            <span className="font-bold px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300">
              {t('offlineSafe')}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
};
