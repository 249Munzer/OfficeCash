/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * OfficeCash — نقطة الدخول الرئيسية للتطبيق.
 * يرتب providers (Auth, Toast, ErrorBoundary)، يحمل الشاشات بـ React.lazy لتقسيم الكود،
 * ويدير الحالة العامة عبر 9 custom hooks مفصولة.
 * @module App
 */

import { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  Employee,
  FinancialEntry,
  Expense,
  DayClosing,
  OfficeSettings,
  ViewMode,
  Settlement,
} from './types';
import { getTodayDateString, formatShortDate } from './lib/formatters';
import { makeT } from './lib/i18n';
import { findUnsettledDays } from './lib/settlement';
import { findSalaryDues, payableSalaryCount } from './lib/salary';
import { EmployeePrefs, applyEmployeePrefs, loadEmployeePrefs, saveEmployeePrefs } from './lib/employeePrefs';
import { clearAllData, deleteOffice, saveAuthSession, isForbiddenError, isSettlementPaidError } from './lib/electron-storage';
import type { OfficeRegistrationInput } from './lib/auth/registration';
import { validateSession } from './lib/auth/session';
import type { ChangePinResult } from './components/employee/MyAccount';
import type { ReportFilter, ReportPeriod } from './components/PrintableReport';
import { AuthProvider, useAuthContext } from './auth/AuthProvider';
import { EmployeeSwitcherModal } from './components/employee/EmployeeSwitcherModal';

// Components
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { LandingPage, OfficeCreationResult } from './components/LandingPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, ToastContainer, useToast } from './components/Toast';
import { SplashScreen } from './components/SplashScreen';

// Lazy-loaded screens (code-split so the main bundle stays small)
const Dashboard = lazy(() => import('./components/Dashboard').then((m) => ({ default: m.Dashboard })));
const FastEntryModal = lazy(() => import('./components/FastEntryModal').then((m) => ({ default: m.FastEntryModal })));
const TransactionsTable = lazy(() => import('./components/TransactionsTable').then((m) => ({ default: m.TransactionsTable })));
const ExpensesManager = lazy(() => import('./components/ExpensesManager').then((m) => ({ default: m.ExpensesManager })));
const EmployeesManager = lazy(() => import('./components/EmployeesManager').then((m) => ({ default: m.EmployeesManager })));
const ServicesManager = lazy(() => import('./components/ServicesManager').then((m) => ({ default: m.ServicesManager })));
const DayClosingManager = lazy(() => import('./components/DayClosingManager').then((m) => ({ default: m.DayClosingManager })));
const ReportsScreen = lazy(() => import('./components/ReportsScreen').then((m) => ({ default: m.ReportsScreen })));
const SettingsManager = lazy(() => import('./components/SettingsManager').then((m) => ({ default: m.SettingsManager })));
const EmployeePortal = lazy(() => import('./components/EmployeePortal').then((m) => ({ default: m.EmployeePortal })));
const SettlementsScreen = lazy(() => import('./components/SettlementsScreen').then((m) => ({ default: m.SettlementsScreen })));
const PrintableReport = lazy(() => import('./components/PrintableReport').then((m) => ({ default: m.PrintableReport })));
const AuthModal = lazy(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })));

// Custom Hooks
import { useAppState, SAVE_ERROR_EVENT, type SaveErrorDetail } from './hooks/useAppState';
import { useP2PSync } from './hooks/useP2PSync';
import { useNavigation } from './hooks/useNavigation';
import { useEntries } from './hooks/useEntries';
import { useExpenses } from './hooks/useExpenses';
import { useEmployees } from './hooks/useEmployees';
import { useServices } from './hooks/useServices';
import { useDayClosings } from './hooks/useDayClosings';

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AppInner />
        <ToastContainer />
      </ToastProvider>
    </ErrorBoundary>
  );
}

function AppInner() {
  const { showInfo } = useToast();
  return (
    <AuthProvider showInfo={showInfo}>
      <AppContent />
    </AuthProvider>
  );
}

function AppContent() {
  // State Management
  const {
    settings: officeSettings,
    employees,
    services,
    entries,
    expenses,
    dayClosings,
    attendance,
    settlements,
    isLoading,
    updateSettings,
    setEntries,
    setExpenses,
    setEmployees,
    setServices,
    setDayClosings,
    addEntry,
    updateEntry,
    deleteEntry,
    addExpense,
    deleteExpense,
    addEmployee,
    updateEmployee,
    deleteEmployee,
    addService,
    updateService,
    deleteService,
    addAttendance,
    updateAttendance,
    addSettlement,
    updateSettlement,
    saveDayClosing,
    reloadAll,
    flushSaves,
  } = useAppState();

  // Authentication (المصدر الوحيد لحالة الجلسة)
  const {
    session: authSession,
    isAuthLoading,
    role: currentUserRole,
    activeEmployeeId,
    setSession: setAuthSession,
    switchToEmployee,
    loginAsEmployee,
    loginAsAdmin,
    verifyEmployeePin,
    verifySecurityAnswers,
    resetAdminPin,
    logout: handleLogout,
    createOffice,
  } = useAuthContext();

  // لغة ومظهر الموظف المسجّل يخصّانه على هذا الجهاز؛ المدير يرى إعدادات الجهاز كما هي
  const sessionEmployeeId = authSession?.role === 'employee' ? authSession.employeeId : undefined;
  const [prefsVersion, setPrefsVersion] = useState(0);
  const settings = useMemo(
    () =>
      officeSettings && sessionEmployeeId
        ? applyEmployeePrefs(officeSettings, loadEmployeePrefs(sessionEmployeeId))
        : officeSettings,
    // prefsVersion: إعادة القراءة بعد الحفظ
    [officeSettings, sessionEmployeeId, prefsVersion]
  );
  const handleUpdatePrefs = useCallback(
    (prefs: EmployeePrefs) => {
      if (!sessionEmployeeId) return;
      saveEmployeePrefs(sessionEmployeeId, { ...loadEmployeePrefs(sessionEmployeeId), ...prefs });
      setPrefsVersion((v) => v + 1);
    },
    [sessionEmployeeId]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings?.theme === 'dark');
  }, [settings?.theme]);

  // العربية من اليمين لليسار والإنجليزية من اليسار لليمين
  useEffect(() => {
    const lang = settings?.language ?? 'ar';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [settings?.language]);

  // فحص الأمان (مرة واحدة بعد اكتمال التحميل):
  // إبطال أي جلسة منتهية الصلاحية أو لا يتطابق مكتبها مع بيانات المكتب الحالي
  const [securityCheckDone, setSecurityCheckDone] = useState(false);
  useEffect(() => {
    if (securityCheckDone || isLoading || isAuthLoading) return;
    setSecurityCheckDone(true);
    const validation = validateSession(authSession, settings);
    if (validation.valid === false && validation.reason !== 'no-session') {
      void saveAuthSession(null).then(() => setAuthSession(null));
    }
  }, [securityCheckDone, isLoading, isAuthLoading, settings, authSession, setAuthSession]);

  // P2P Sync: إعادة تحميل البيانات عند استقبال تغيير من نافذة/تبويب آخر
  const handleP2PSync = useCallback(() => {
    void reloadAll();
  }, [reloadAll]);
  const { broadcastP2PChange, syncStatus, refreshSyncStatus } = useP2PSync(handleP2PSync);

  // Navigation
  const {
    currentView,
    setCurrentView,
    isFastEntryOpen,
    setIsFastEntryOpen,
    isAuthModalOpen,
    setIsAuthModalOpen,
    searchQuery,
    setSearchQuery,
  } = useNavigation();

  // تبويب الافتتاح لنافذة الدخول الموحّدة: عند طلب التبديل للإدارة من بوابة الموظف
  // نفتح مباشرة على تبويب المدير (نافذة واحدة فقط دون تركيب نوافذ فوق بعضها)
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState<'employee' | 'admin'>('employee');
  const openAuthModal = useCallback(
    (tab: 'employee' | 'admin') => {
      setAuthModalInitialTab(tab);
      setIsAuthModalOpen(true);
    },
    [setIsAuthModalOpen]
  );

  // الموظف في بوابته دائماً، والمدير لا يدخلها إلا بتبديل الجلسة (openEmployeeChoice).
  // الشاشة المعروضة تُشتق من الدور، فلا يفتح أي مسار (F2 أو إشعار أو setCurrentView) شاشة مدير لموظف.
  const isAdmin = currentUserRole === 'admin';
  const view: ViewMode = !isAdmin ? 'employee_portal' : currentView === 'employee_portal' ? 'dashboard' : currentView;
  const [isEmployeeChoiceOpen, setIsEmployeeChoiceOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);

  // Entries CRUD
  const { handleAddEntry, handleUpdateEntry, handleDeleteEntry } = useEntries(
    entries,
    setEntries,
    addEntry,
    updateEntry,
    deleteEntry,
    broadcastP2PChange
  );

  // Expenses CRUD
  const { handleAddExpense, handleDeleteExpense } = useExpenses(
    expenses,
    setExpenses,
    addExpense,
    deleteExpense,
    broadcastP2PChange
  );

  // Employees CRUD
  const { handleAddEmployee, handleUpdateEmployee, handleDeleteEmployee } = useEmployees(
    employees,
    setEmployees,
    addEmployee,
    updateEmployee,
    deleteEmployee,
    broadcastP2PChange
  );

  // Services CRUD
  const { handleAddService, handleUpdateService, handleDeleteService } = useServices(
    services,
    setServices,
    addService,
    updateService,
    deleteService,
    broadcastP2PChange
  );

  // Day Closings
  const { handleSaveDayClosing } = useDayClosings(
    dayClosings,
    setDayClosings,
    saveDayClosing,
    broadcastP2PChange
  );

  const t = makeT(settings?.language);

  // عرض رسالة واضحة عند رفض حفظ تغيير (مثل محاولة تعديل يوم مُقفل)؛ الحالة تُستعاد من القاعدة تلقائياً
  const { showError } = useToast();
  const language = settings?.language;
  useEffect(() => {
    const tr = makeT(language);
    const onSaveError = (event: Event) => {
      const detail = (event as CustomEvent<SaveErrorDetail>).detail;
      if (detail?.closedDate) showError(tr('saveErrorDayClosed', { date: detail.closedDate }));
      else if (isSettlementPaidError(detail?.error)) showError(tr('saveErrorSettlementPaid'));
      else if (isForbiddenError(detail?.error)) showError(tr('saveErrorForbidden'));
      else showError(tr('saveErrorGeneric'));
    };
    window.addEventListener(SAVE_ERROR_EVENT, onSaveError);
    return () => window.removeEventListener(SAVE_ERROR_EVENT, onSaveError);
  }, [showError, language]);

  // لا تراجع صامت لأول موظف عند غياب اختيار صريح — إن لم يُختر موظف تُعرض
  // حالة «الرجاء اختيار موظف» بدلاً من إظهار بيانات موظف آخر فوق الشاشة.
  const activeEmployee = employees.find((emp: Employee) => emp.id === activeEmployeeId) || null;

  // Wrapper functions to provide required parameters from App.tsx
  const handleLoginAsEmployeeWrapper = useCallback(async (employeeId: string, pin: string): Promise<boolean> => {
    await flushSaves();
    return loginAsEmployee(employeeId, pin, employees, settings || undefined);
  }, [flushSaves, loginAsEmployee, employees, settings]);

  // المدير يفتح شاشة موظف: تتبدل الجلسة في العملية الرئيسية ثم تُعاد الواجهة من البداية،
  // فلا يبقى في الذاكرة أو في نافذة مفتوحة شيء من بيانات المدير.
  const handleAdminSwitch = useCallback(async (employeeId: string): Promise<boolean> => {
    if (!(await flushSaves())) return false;
    const ok = await switchToEmployee(employeeId, employees);
    if (ok) {
      setIsSwitching(true);
      window.location.reload();
    }
    return ok;
  }, [flushSaves, switchToEmployee, employees]);

  const handleLoginAsAdminWrapper = useCallback(async (adminPin: string): Promise<boolean> => {
    await flushSaves();
    const ok = await loginAsAdmin(adminPin, settings || undefined);
    if (ok) {
      setCurrentView('dashboard');
      // الإعدادات المحمّلة قبل الدخول تحمل رمز المزامنة مخفياً؛ نعيد تحميلها لتظهر للمدير
      await reloadAll();
    }
    return ok;
  }, [flushSaves, loginAsAdmin, settings, setCurrentView, reloadAll]);

  // الخروج ثم إعادة تحميل الإعدادات حتى لا يبقى رمز المزامنة الحقيقي في ذاكرة الواجهة
  const handleLogoutAndReload = useCallback(async () => {
    await handleLogout();
    await reloadAll();
  }, [handleLogout, reloadAll]);

  // التحقق من أسئلة الأمان قبل تعيين رمز مدير جديد (يُستخدم من مودال الاسترداد)
  const handleVerifySecurityAnswers = useCallback(
    async (answers: Array<{ questionId: string; answer: string }>) => {
      return verifySecurityAnswers(answers, settings || undefined);
    },
    [verifySecurityAnswers, settings]
  );

  const handleResetAdminPin = useCallback(
    async (answers: Array<{ questionId: string; answer: string }>, newPin: string) => {
      const result = await resetAdminPin(answers, newPin, settings || undefined);
      // الرمز الجديد حُفظ بالفعل في التخزين (عبر العملية الرئيسية في سطح المكتب)؛
      // نعيد تحميل الحالة منه بدل حفظ ثانٍ من الواجهة، فلا جلسة بعد ليُسمح لها بحفظ الإعدادات.
      if (result.ok) {
        await reloadAll();
      }
      return result;
    },
    [resetAdminPin, settings, reloadAll]
  );

  // التحقق من الرمز السري لموظف (يُستخدم قبل تبديل الحساب من بوابة الموظف).
  // عند تبديل موظف لموظف آخر نُنشئ جلسة فعلية للموظف الجديد: سابقاً كانت الجلسة تبقى للأول
  // فيسجّل معاملات وتصفيات باسم الثاني، والعملية الرئيسية الآن ترفض ذلك.
  const handleVerifyEmployeePin = useCallback(async (employeeId: string, pin: string): Promise<boolean> => {
    if (currentUserRole === 'employee') {
      return handleLoginAsEmployeeWrapper(employeeId, pin);
    }
    return verifyEmployeePin(employeeId, pin, employees);
  }, [verifyEmployeePin, handleLoginAsEmployeeWrapper, currentUserRole, employees]);

  const handleChangeOwnPin = useCallback(
    async (currentPin: string, newPin: string): Promise<ChangePinResult> => {
      const me = employees.find((e) => e.id === sessionEmployeeId);
      if (!me) return { ok: false, error: 'failed' };
      try {
        if (window.electronAPI?.authChangeEmployeePin) {
          const result = await window.electronAPI.authChangeEmployeePin(currentPin, newPin);
          if (result.ok) await reloadAll();
          return result;
        }
        if (!(await verifyEmployeePin(me.id, currentPin, employees))) return { ok: false, error: 'wrong-pin' };
        await updateEmployee({ ...me, passwordPin: newPin });
        return { ok: true };
      } catch (error) {
        console.error('Failed to change PIN:', error);
        return { ok: false, error: 'failed' };
      }
    },
    [employees, sessionEmployeeId, verifyEmployeePin, updateEmployee, reloadAll]
  );

  const handleNavigateWithGuard = (view: ViewMode) => {
    // If employee is logged in and trying to enter restricted Admin pages, require Admin auth
    const adminOnlyViews: ViewMode[] = ['dashboard', 'employees', 'settlements', 'expenses', 'day_closing', 'settings', 'reports'];
    if (currentUserRole === 'employee' && adminOnlyViews.includes(view)) {
      openAuthModal('admin');
      return;
    }
    if (view === 'employee_portal') {
      if (isAdmin) setIsEmployeeChoiceOpen(true);
      return;
    }
    setCurrentView(view);
  };

  // إنشاء مكتب جديد: تحقق كامل ثم مسح البيانات القديمة ثم إعادة تحميل الحالة من التخزين
  const handleCreateNewOfficeWrapper = useCallback(async (data: OfficeRegistrationInput): Promise<OfficeCreationResult> => {
    const result = await createOffice(data);
    if (result.ok) {
      await reloadAll();
    }
    return { ok: result.ok, error: result.error };
  }, [createOffice, reloadAll]);

  // الاقتران برمز المزامنة: الانضمام الحقيقي لشبكة المكتب + حفظ الرمز في إعدادات المكتب
  const handleJoinLAN = useCallback(async (syncCode: string): Promise<OfficeCreationResult> => {
    if (!settings) return { ok: false, error: 'لا يوجد إعدادات للمكتب الحالي' };
    const code = syncCode.trim().toUpperCase();
    // 1) التحقق من صيغة الرمز قبل بدء أي انضمام
    if (!/^P2P-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
      return { ok: false, error: t('lpErrLanCodeFormat') };
    }
    // 2) بدء الانضمام: الجهاز يتبنّى بيانات المكتب المضيف ولا يدفع بياناته القديمة
    if (typeof window !== 'undefined' && window.electronAPI?.syncJoin) {
      try {
        const result = await window.electronAPI.syncJoin(code);
        if (result.join && !result.join.ok) {
          return {
            ok: false,
            error:
              result.join.error === 'forbidden'
                ? t('lpErrLanJoinForbidden')
                : result.join.error === 'backup-failed'
                  ? t('lpErrLanJoinBackup')
                  : t('lpErrLanJoinFailed'),
          };
        }
      } catch (err) {
        console.error('Failed to start LAN join:', err);
        return { ok: false, error: t('lpErrLanJoinFailed') };
      }
      // 3) نجح الانضمام: لقطة المضيف حفظت إعدادات المكتب (بما فيها رمز المزامنة) داخل التخزين،
      //    لذا نعيد تحميل الحالة بالكامل من التخزين بدلاً من كتابة الإعدادات المحلية القديمة فوقها
      await reloadAll();
    } else {
      // وضع المتصفح (بدون Electron): حفظ الرمز في الإعدادات فقط
      const updated = { ...settings, networkSyncCode: code };
      await updateSettings(updated);
    }
    await refreshSyncStatus();
    return { ok: true };
  }, [settings, updateSettings, reloadAll, refreshSyncStatus, t]);

  // Printable Report state
  const [printableData, setPrintableData] = useState<{
    title: string;
    entries: FinancialEntry[];
    expenses?: Expense[];
    period?: ReportPeriod;
    filters?: ReportFilter[];
  } | null>(null);

  // تبدّل صاحب الجلسة بلا إعادة تشغيل الواجهة (خروج، انتهاء، دخول): لا تنتقل نافذة أو بحث إلى الجلسة التالية
  const sessionOwner = `${currentUserRole ?? ''}:${activeEmployeeId}`;
  useEffect(() => {
    setPrintableData(null);
    setIsFastEntryOpen(false);
    setIsEmployeeChoiceOpen(false);
    setIsAuthModalOpen(false);
    setSearchQuery('');
  }, [sessionOwner, setIsFastEntryOpen, setIsAuthModalOpen, setSearchQuery]);

  const today = getTodayDateString();
  const isTodayClosed = dayClosings.some((closing: DayClosing) => closing.date === today);
  // الأيام المُقفلة (عند تفعيل القفل التلقائي): معاملاتها ومصروفاتها للعرض فقط
  const lockedDates = useMemo(
    () => new Set<string>(settings?.autoLockClosedDays === false ? [] : dayClosings.map((c: DayClosing) => c.date)),
    [dayClosings, settings?.autoLockClosedDays]
  );

  // Today stats for Header & Sidebar
  const todayEntries = useMemo(() => entries.filter((entry: FinancialEntry) => entry.date === today), [entries, today]);
  const todayExpenses = useMemo(() => expenses.filter((expense: Expense) => expense.date === today), [expenses, today]);
  const todayRevenue = useMemo(() => todayEntries.reduce((sum: number, entry: FinancialEntry) => sum + entry.amount, 0), [todayEntries]);

  // إشعارات المستحقات: للمكتب عدد التصفيات المعلّقة (قيد الانتظار/بانتظار الصرف)، وللموظف ما ينتظر تأكيده هو
  const pendingSettlementsCount = useMemo(
    () => settlements.filter((s: Settlement) => s.status === 'pending').length,
    [settlements]
  );
  const unsettledDaysCount = useMemo(
    () => (currentUserRole === 'admin' ? findUnsettledDays(entries, employees, settlements, today).length : 0),
    [currentUserRole, entries, employees, settlements, today]
  );
  const salaryDuesCount = useMemo(
    () => (currentUserRole === 'admin' ? payableSalaryCount(findSalaryDues(employees, settlements, attendance, today)) : 0),
    [currentUserRole, employees, settlements, attendance, today]
  );
  const adminDuesCount = pendingSettlementsCount + unsettledDaysCount + salaryDuesCount;
  const myPendingSettlementsCount = useMemo(
    () =>
      activeEmployee
        ? settlements.filter((s: Settlement) => s.employeeId === activeEmployee.id && s.status === 'pending').length
        : 0,
    [settlements, activeEmployee]
  );
  const notificationCount = currentUserRole === 'employee' ? myPendingSettlementsCount : adminDuesCount;

  const handleOpenNotifications = useCallback(() => {
    if (isAdmin) setCurrentView('settlements');
  }, [isAdmin, setCurrentView]);

  // Global F2 shortcut for instant Fast Entry Modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setIsFastEntryOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setIsFastEntryOpen]);

  // Sync state to localStorage whenever modified
  const handleUpdateSettings = async (newSettings: OfficeSettings) => {
    await updateSettings(newSettings);
  };

  if (isLoading || isAuthLoading || isSwitching) {
    return <SplashScreen language={settings?.language} />;
  }
  if (!authSession || !settings) {
    return (
      <LandingPage
        settings={settings || {} as OfficeSettings}
        employees={employees}
        onLoginAsAdmin={handleLoginAsAdminWrapper}
        onLoginAsEmployee={handleLoginAsEmployeeWrapper}
        onCreateNewOffice={handleCreateNewOfficeWrapper}
        onJoinLAN={handleJoinLAN}
        onVerifyAnswers={handleVerifySecurityAnswers}
        onResetPin={handleResetAdminPin}
        syncStatus={syncStatus}
        onRefreshSyncStatus={refreshSyncStatus}
      />
    );
  }

  return (
    <div className="app-shell h-dvh min-h-dvh overflow-hidden bg-slate-50 text-slate-800 font-sans flex flex-col">
      {/* Top Header Navbar */}
      <Header
        settings={settings}
        currentView={view}
        onNavigate={handleNavigateWithGuard}
        onOpenFastEntry={() => setIsFastEntryOpen(true)}
        todayRevenue={todayRevenue}
        todayEntriesCount={todayEntries.length}
        isTodayClosed={isTodayClosed}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        notificationCount={notificationCount}
        onOpenNotifications={handleOpenNotifications}
        hasSidebar={currentUserRole === 'admin'}
        onOpenNav={() => setIsNavOpen(true)}
        showOfficeTotals={currentUserRole === 'admin'}
      />

      {/* Main Layout (Sidebar + Content Stage) */}
      <div className="flex-1 min-h-0 w-full flex items-stretch bg-slate-50">
        {/* Navigation Sidebar (Only for Admin or when allowed) */}
        {currentUserRole === 'admin' && (
          <Sidebar
            currentView={view}
            onNavigate={handleNavigateWithGuard}
            todayEntriesCount={todayEntries.length}
            todayExpensesCount={todayExpenses.length}
            settlementsPendingCount={adminDuesCount}
            language={settings.language}
            mobileOpen={isNavOpen}
            onCloseMobile={() => setIsNavOpen(false)}
          />
        )}

        {/* View Stage Content */}
        <main className="flex-1 min-w-0 min-h-0 p-4 sm:p-6 xl:px-8 overflow-y-auto">
          <Suspense
            fallback={
              <div className="space-y-6" role="status" aria-label={t('appLoading')} data-testid="view-skeleton">
                <div className="oc-skeleton h-20 rounded-xl"></div>
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                  <div className="oc-skeleton h-32 rounded-xl lg:col-span-2"></div>
                  <div className="oc-skeleton h-32 rounded-xl"></div>
                  <div className="oc-skeleton h-32 rounded-xl"></div>
                </div>
                <div className="oc-skeleton h-72 rounded-xl"></div>
              </div>
            }
          >
          {view === 'dashboard' && (
            <Dashboard
              entries={entries}
              expenses={expenses}
              employees={employees}
              settlements={settlements}
              services={services}
              settings={settings}
              isTodayClosed={isTodayClosed}
              isTodayLocked={lockedDates.has(today)}
              onNavigate={handleNavigateWithGuard}
              onOpenFastEntry={() => setIsFastEntryOpen(true)}
              onDeleteEntry={handleDeleteEntry}
            />
          )}

          {view === 'fast_entry' && (
            <div className="space-y-4">
              <div className="bg-white p-6 rounded-2xl border text-center space-y-3">
                <h2 className="text-lg font-bold text-slate-900">{t('fastEntryWindowTitle')}</h2>
                <p className="text-xs text-slate-500">
                  {t('fastEntryWindowHint')}
                </p>
                <button
                  onClick={() => setIsFastEntryOpen(true)}
                  className="bg-emerald-600 text-white font-bold px-6 py-3 rounded-xl text-xs"
                >
                  {t('openFastEntryNow')}
                </button>
              </div>
            </div>
          )}

          {view === 'transactions' && (
            <TransactionsTable
              entries={entries}
              employees={employees}
              services={services}
              settings={settings}
              searchQuery={searchQuery}
              onOpenFastEntry={() => setIsFastEntryOpen(true)}
              onUpdateEntry={handleUpdateEntry}
              onDeleteEntry={handleDeleteEntry}
              lockedDates={lockedDates}
              onPrintReport={({ entries: shownEntries, period, filters, covers }) =>
                setPrintableData({
                  title: t('printTransactionsReportTitle'),
                  entries: shownEntries,
                  expenses: expenses.filter((expense: Expense) => covers(expense.date)),
                  period,
                  filters,
                })
              }
            />
          )}

          {view === 'expenses' && (
            <ExpensesManager
              expenses={expenses}
              settings={settings}
              onAddExpense={handleAddExpense}
              onDeleteExpense={handleDeleteExpense}
              lockedDates={lockedDates}
            />
          )}

          {view === 'employees' && (
            <EmployeesManager
              employees={employees}
              entries={entries}
              attendance={attendance}
              settlements={settlements}
              settings={settings}
              onAddEmployee={handleAddEmployee}
              onUpdateEmployee={handleUpdateEmployee}
              onDeleteEmployee={handleDeleteEmployee}
            />
          )}

          {view === 'services' && (
            <ServicesManager
              services={services}
              entries={entries}
              settings={settings}
              onAddService={handleAddService}
              onUpdateService={handleUpdateService}
              onDeleteService={handleDeleteService}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {view === 'day_closing' && (
            <DayClosingManager
              entries={entries}
              expenses={expenses}
              dayClosings={dayClosings}
              employees={employees}
              settlements={settlements}
              settings={settings}
              onSaveDayClosing={handleSaveDayClosing}
              onAddSettlement={addSettlement}
              onPrintClosingReport={(closing: DayClosing) =>
                setPrintableData({
                  title: t('dayClosingReportTitle', { date: formatShortDate(closing.date, settings.language) }),
                  entries: entries.filter((entry: FinancialEntry) => entry.date === closing.date),
                  expenses: expenses.filter((expense: Expense) => expense.date === closing.date),
                  period: { start: closing.date, end: closing.date },
                })
              }
            />
          )}

          {view === 'reports' && (
            <ReportsScreen
              entries={entries}
              expenses={expenses}
              employees={employees}
              services={services}
              attendance={attendance}
              settlements={settlements}
              settings={settings}
              onUpdateAttendance={updateAttendance}
              onPrintReport={(_reportType: string, filteredEntries: FinancialEntry[], filteredExpenses: Expense[], title: string, period: ReportPeriod) =>
                setPrintableData({
                  title: t('financialReportTitle', { title }),
                  entries: filteredEntries,
                  expenses: filteredExpenses,
                  period,
                })
              }
            />
          )}

          {view === 'employee_portal' && (
            <EmployeePortal
              key={activeEmployeeId}
              activeEmployee={activeEmployee}
              employees={employees}
              services={services}
              entries={entries}
              settings={settings}
              attendance={attendance}
              settlements={settlements}
              isTodayClosed={isTodayClosed}
              currentRole={currentUserRole}
              onVerifyEmployeePin={handleVerifyEmployeePin}
              onAddEntry={handleAddEntry}
              onAddAttendance={addAttendance}
              onUpdateAttendance={updateAttendance}
              onAddSettlement={addSettlement}
              onUpdateSettlement={updateSettlement}
              onChangePin={handleChangeOwnPin}
              onUpdatePrefs={handleUpdatePrefs}
              onSwitchToAdmin={() => openAuthModal('admin')}
              onLogout={handleLogoutAndReload}
            />
          )}

          {view === 'settlements' && (
            <SettlementsScreen
              settlements={settlements}
              entries={entries}
              employees={employees}
              attendance={attendance}
              settings={settings}
              onUpdateSettlement={updateSettlement}
              onAddSettlement={addSettlement}
              onUpdateEmployee={updateEmployee}
            />
          )}

          {view === 'settings' && (
            <SettingsManager
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onLogout={handleLogoutAndReload}
              onClearData={async () => {
                await clearAllData();
                await reloadAll();
              }}
              onDeleteOffice={async () => {
                await deleteOffice();
                await reloadAll();
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Fast Entry Modal Overlay */}
      <Suspense fallback={null}>
        <FastEntryModal
          key={sessionOwner}
          isOpen={isFastEntryOpen}
          onClose={() => setIsFastEntryOpen(false)}
          employees={isAdmin ? employees : employees.filter((e: Employee) => e.id === activeEmployeeId)}
          services={services}
          settings={settings}
          isTodayClosed={isTodayClosed}
          onAddEntry={handleAddEntry}
        />
      </Suspense>

      {isAdmin && isEmployeeChoiceOpen && (
        <EmployeeSwitcherModal
          t={t}
          employees={employees.filter((e: Employee) => e.isActive)}
          activeEmployee={null}
          onVerifyEmployeePin={handleVerifyEmployeePin}
          onAdminSwitch={handleAdminSwitch}
          onSwitchToAdmin={() => setIsEmployeeChoiceOpen(false)}
          onClose={() => setIsEmployeeChoiceOpen(false)}
        />
      )}

      {/* P2P Local Network & Auth Modal Overlay */}
      <Suspense fallback={null}>
        <AuthModal
          isOpen={isAuthModalOpen}
          employees={employees}
          settings={settings}
          activeEmployee={activeEmployee}
          onLoginAsEmployee={handleLoginAsEmployeeWrapper}
          onLoginAsAdmin={handleLoginAsAdminWrapper}
          onVerifyAnswers={handleVerifySecurityAnswers}
          onResetPin={handleResetAdminPin}
          onClose={() => setIsAuthModalOpen(false)}
          syncStatus={syncStatus}
          initialTab={authModalInitialTab}
        />
      </Suspense>

      {/* Printable Report Overlay */}
      <Suspense fallback={null}>
        {isAdmin && printableData && (
          <PrintableReport
            settings={settings}
            title={printableData.title}
            entries={printableData.entries}
            expenses={printableData.expenses}
            period={printableData.period}
            filters={printableData.filters}
            dayClosings={dayClosings}
            onClosePrint={() => setPrintableData(null)}
              employees={employees}
              settlements={settlements}
          />
        )}
      </Suspense>
    </div>
  );
}
