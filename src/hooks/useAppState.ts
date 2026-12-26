import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Employee,
  Service,
  FinancialEntry,
  Expense,
  DayClosing,
  OfficeSettings,
  AttendanceRecord,
  Settlement,
} from '../types';
import {
  loadSettings as loadSettingsElectron,
  saveSettings as saveSettingsElectron,
  loadEmployees as loadEmployeesElectron,
  loadServices as loadServicesElectron,
  loadEntries as loadEntriesElectron,
  loadExpenses as loadExpensesElectron,
  loadDayClosings as loadDayClosingsElectron,
  loadAttendance as loadAttendanceElectron,
  loadSettlements as loadSettlementsElectron,
  resetToDemoData as resetToDemoDataElectron,
  upsertRecord,
  deleteRecord,
  parseDayClosedError,
} from '../lib/electron-storage';

/** حدث يُطلق على window عند رفض حفظ (مثلاً الكتابة على يوم مُقفل)، تعرض الواجهة رسالة للمستخدم. */
export const SAVE_ERROR_EVENT = 'officecash:save-error';
export interface SaveErrorDetail {
  error: unknown;
  /** تاريخ اليوم المُقفل إذا كان سبب الرفض قفل الأيام */
  closedDate: string | null;
}

/**
 * Hook مركزي لإدارة حالة التطبيق الكاملة (Settings, Employees, Services, Entries, Expenses, DayClosings).
 * يحمل البيانات من `electron-storage` (SQLite) عند البدء، يحافظ على مراجع متزامنة (`*Ref`)،
 * ويوفر دوال CRUD مع تسلسل حفظ (`saveChainRef`) يمنع حالات التنافس.
 * يعيد كائن يحتوي على: الحالة، `isLoading`، دوال `updateXxx`، `addXxx`، `deleteXxx`، `saveDayClosing`، `resetToDemoData`، `clearAllData`، `refreshAllData`.
 * @returns {Object} واجهة إدارة الحالة الكاملة
 */
export function useAppState() {
  const [settings, setSettings] = useState<OfficeSettings | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [entries, setEntries] = useState<FinancialEntry[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [dayClosings, setDayClosings] = useState<DayClosing[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // نسخ مرجعية متزامنة تُستخدم للحفظ لتفادي الكتابة اعتماداً على closure قديمة
  const employeesRef = useRef<Employee[]>([]);
  const servicesRef = useRef<Service[]>([]);
  const entriesRef = useRef<FinancialEntry[]>([]);
  const expensesRef = useRef<Expense[]>([]);
  const dayClosingsRef = useRef<DayClosing[]>([]);
  const attendanceRef = useRef<AttendanceRecord[]>([]);
  const settlementsRef = useRef<Settlement[]>([]);

  // سلسلة حفظ متسلسلة تمنع إعادة ترتيب عمليات الكتابة وتفادي فقدان التحديثات
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const saveFailuresRef = useRef(0);
  // مرجع لدالة إعادة التحميل (تُعرَّف لاحقاً) تُستخدم لاستعادة الحالة من القاعدة بعد فشل الحفظ
  const reloadAllRef = useRef<(() => Promise<void>) | null>(null);

  // تطبيق البيانات على الحالة والمراجع معاً بعد أي تحميل/إعادة تحميل
  const applyData = useCallback((
    employeesData: Employee[],
    servicesData: Service[],
    entriesData: FinancialEntry[],
    expensesData: Expense[],
    dayClosingsData: DayClosing[],
    attendanceData: AttendanceRecord[],
    settlementsData: Settlement[],
  ) => {
    employeesRef.current = employeesData;
    servicesRef.current = servicesData;
    entriesRef.current = entriesData;
    expensesRef.current = expensesData;
    dayClosingsRef.current = dayClosingsData;
    attendanceRef.current = attendanceData;
    settlementsRef.current = settlementsData;
    setEmployees(employeesData);
    setServices(servicesData);
    setEntries(entriesData);
    setExpenses(expensesData);
    setDayClosings(dayClosingsData);
    setAttendance(attendanceData);
    setSettlements(settlementsData);
  }, []);

  // Load initial data
  useEffect(() => {
    async function loadInitialData() {
      try {
        const [
          settingsData,
          employeesData,
          servicesData,
          entriesData,
          expensesData,
          dayClosingsData,
          attendanceData,
          settlementsData,
        ] = await Promise.all([
          loadSettingsElectron(),
          loadEmployeesElectron(),
          loadServicesElectron(),
          loadEntriesElectron(),
          loadExpensesElectron(),
          loadDayClosingsElectron(),
          loadAttendanceElectron(),
          loadSettlementsElectron(),
        ]);

        setSettings(settingsData);
        applyData(employeesData, servicesData, entriesData, expensesData, dayClosingsData, attendanceData, settlementsData);
      } catch (error) {
        console.error('Failed to load initial data:', error);
        return null;
      } finally {
        setIsLoading(false);
      }
    }

    loadInitialData();
  }, []);

  // CRUD Operations
  const updateSettings = useCallback(async (newSettings: OfficeSettings) => {
    setSettings(newSettings);
    await saveSettingsElectron(newSettings);
  }, []);

  // ===== حفظ فردي لكل سجل =====
  // كل عملية تحفظ السجل المعني فقط بدل استبدال الجدول كاملاً؛ استبدال الجدول من نسخة الواجهة
  // كان يحذف سجلات وصلت للتو من جهاز آخر ولم تُحمَّل في الواجهة بعد.
  // عند رفض العملية الرئيسية للكتابة (مثل يوم مُقفل) نعيد تحميل الحالة من القاعدة ونبلّغ الواجهة.
  const persist = useCallback((task: () => Promise<void>): Promise<boolean> => {
    const saved = saveChainRef.current.then(task).then(() => true).catch(async (error) => {
      console.error('Failed to save data:', error);
      saveFailuresRef.current += 1;
      try {
        await reloadAllRef.current?.();
      } catch (reloadError) {
        console.error('Failed to reload after save error:', reloadError);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(SAVE_ERROR_EVENT, { detail: { error, closedDate: parseDayClosedError(error) } }));
      }
      return false;
    });
    saveChainRef.current = saved.then(() => undefined);
    return saved;
  }, []);

  /** انتظار ما لم يُحفظ بعد قبل تبديل الجلسة، وإلا رفضته العملية الرئيسية بصلاحية الجلسة الجديدة. */
  const flushSaves = useCallback(async (): Promise<boolean> => {
    const failuresBefore = saveFailuresRef.current;
    await saveChainRef.current;
    return saveFailuresRef.current === failuresBefore;
  }, []);

  const addEntry = useCallback(async (entry: FinancialEntry) => {
    const next = [entry, ...entriesRef.current];
    entriesRef.current = next;
    setEntries(next);
    persist(() => upsertRecord('entries', entry));
  }, [persist]);

  const updateEntry = useCallback(async (updatedEntry: FinancialEntry) => {
    const next = entriesRef.current.map((e) => (e.id === updatedEntry.id ? updatedEntry : e));
    entriesRef.current = next;
    setEntries(next);
    persist(() => upsertRecord('entries', updatedEntry));
  }, [persist]);

  const deleteEntry = useCallback(async (id: string) => {
    const next = entriesRef.current.filter((e) => e.id !== id);
    entriesRef.current = next;
    setEntries(next);
    persist(() => deleteRecord('entries', id));
  }, [persist]);

  const addExpense = useCallback(async (expense: Expense) => {
    const next = [expense, ...expensesRef.current];
    expensesRef.current = next;
    setExpenses(next);
    persist(() => upsertRecord('expenses', expense));
  }, [persist]);

  const deleteExpense = useCallback(async (id: string) => {
    const next = expensesRef.current.filter((e) => e.id !== id);
    expensesRef.current = next;
    setExpenses(next);
    persist(() => deleteRecord('expenses', id));
  }, [persist]);

  const addEmployee = useCallback(async (employee: Employee) => {
    const next = [...employeesRef.current, employee];
    employeesRef.current = next;
    setEmployees(next);
    persist(() => upsertRecord('employees', employee));
  }, [persist]);

  const updateEmployee = useCallback(async (updatedEmployee: Employee) => {
    const next = employeesRef.current.map((e) => (e.id === updatedEmployee.id ? updatedEmployee : e));
    employeesRef.current = next;
    setEmployees(next);
    persist(() => upsertRecord('employees', updatedEmployee));
  }, [persist]);

  const deleteEmployee = useCallback(async (id: string) => {
    const next = employeesRef.current.filter((e) => e.id !== id);
    employeesRef.current = next;
    setEmployees(next);
    persist(() => deleteRecord('employees', id));
  }, [persist]);

  const addService = useCallback(async (service: Service) => {
    const next = [...servicesRef.current, service];
    servicesRef.current = next;
    setServices(next);
    persist(() => upsertRecord('services', service));
  }, [persist]);

  const updateService = useCallback(async (updatedService: Service) => {
    const next = servicesRef.current.map((s) => (s.id === updatedService.id ? updatedService : s));
    servicesRef.current = next;
    setServices(next);
    persist(() => upsertRecord('services', updatedService));
  }, [persist]);

  const deleteService = useCallback(async (id: string) => {
    const next = servicesRef.current.filter((s) => s.id !== id);
    servicesRef.current = next;
    setServices(next);
    persist(() => deleteRecord('services', id));
  }, [persist]);

  const saveDayClosing = useCallback(async (closing: DayClosing) => {
    // إقفال واحد لكل تاريخ: أي إقفال سابق لنفس التاريخ يُستبدل
    const next = [closing, ...dayClosingsRef.current.filter((c) => c.date !== closing.date)];
    dayClosingsRef.current = next;
    setDayClosings(next);
    persist(() => upsertRecord('dayClosings', closing));
  }, [persist]);

  const addAttendance = useCallback(async (record: AttendanceRecord) => {
    const next = [record, ...attendanceRef.current];
    attendanceRef.current = next;
    setAttendance(next);
    persist(() => upsertRecord('attendance', record));
  }, [persist]);

  const updateAttendance = useCallback(async (record: AttendanceRecord) => {
    const next = attendanceRef.current.map((r) => (r.id === record.id ? record : r));
    attendanceRef.current = next;
    setAttendance(next);
    persist(() => upsertRecord('attendance', record));
  }, [persist]);

  const addSettlement = useCallback(async (settlement: Settlement) => {
    const next = [settlement, ...settlementsRef.current];
    settlementsRef.current = next;
    setSettlements(next);
    persist(() => upsertRecord('settlements', settlement));
  }, [persist]);

  /** يعيد false إن رُفض الحفظ (مثل سند صُرف من جهاز آخر) */
  const updateSettlement = useCallback(async (settlement: Settlement): Promise<boolean> => {
    const next = settlementsRef.current.map((s) => (s.id === settlement.id ? settlement : s));
    settlementsRef.current = next;
    setSettlements(next);
    return persist(() => upsertRecord('settlements', settlement));
  }, [persist]);

  const resetToDemoData = useCallback(async () => {
    await resetToDemoDataElectron();
    // Reload all data
    const [
      settingsData,
      employeesData,
      servicesData,
      entriesData,
      expensesData,
      dayClosingsData,
      attendanceData,
      settlementsData,
    ] = await Promise.all([
      loadSettingsElectron(),
      loadEmployeesElectron(),
      loadServicesElectron(),
      loadEntriesElectron(),
      loadExpensesElectron(),
      loadDayClosingsElectron(),
      loadAttendanceElectron(),
      loadSettlementsElectron(),
    ]);

    setSettings(settingsData);
    applyData(employeesData, servicesData, entriesData, expensesData, dayClosingsData, attendanceData, settlementsData);
  }, [applyData]);

  // إعادة تحميل جميع البيانات من التخزين (بعد تسجيل مكتب جديد أو مسح البيانات)
  const reloadAll = useCallback(async () => {
    const [
      settingsData,
      employeesData,
      servicesData,
      entriesData,
      expensesData,
      dayClosingsData,
      attendanceData,
      settlementsData,
    ] = await Promise.all([
      loadSettingsElectron(),
      loadEmployeesElectron(),
      loadServicesElectron(),
      loadEntriesElectron(),
      loadExpensesElectron(),
      loadDayClosingsElectron(),
      loadAttendanceElectron(),
      loadSettlementsElectron(),
    ]);

    setSettings(settingsData);
    applyData(employeesData, servicesData, entriesData, expensesData, dayClosingsData, attendanceData, settlementsData);
  }, [applyData]);
  reloadAllRef.current = reloadAll;

  return {
    // State
    settings,
    employees,
    services,
    entries,
    expenses,
    dayClosings,
    attendance,
    settlements,
    isLoading,
    setSettings,
    setEmployees,
    setServices,
    setEntries,
    setExpenses,
    setDayClosings,
    setAttendance,
    setSettlements,
    // CRUD Operations
    updateSettings,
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
    saveDayClosing,
    addAttendance,
    updateAttendance,
    addSettlement,
    updateSettlement,
    resetToDemoData,
    reloadAll,
    flushSaves,
  };
}