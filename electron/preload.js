const { contextBridge, ipcRenderer } = require('electron');

// معالجة الأخطاء في preload
try {
  contextBridge.exposeInMainWorld('electronAPI', {
    // أجهزة الاستعلام عن البيانات
    getEntries: () => ipcRenderer.invoke('db:getEntries'),
    addEntry: (data) => ipcRenderer.invoke('db:addEntry', data),
    updateEntry: (data) => ipcRenderer.invoke('db:updateEntry', data),
    deleteEntry: (id) => ipcRenderer.invoke('db:deleteEntry', id),
    replaceEntries: (entries) => ipcRenderer.invoke('db:replaceEntries', entries),

    getExpenses: () => ipcRenderer.invoke('db:getExpenses'),
    addExpense: (data) => ipcRenderer.invoke('db:addExpense', data),
    deleteExpense: (id) => ipcRenderer.invoke('db:deleteExpense', id),
    replaceExpenses: (expenses) => ipcRenderer.invoke('db:replaceExpenses', expenses),

    getEmployees: () => ipcRenderer.invoke('db:getEmployees'),
    saveEmployee: (data) => ipcRenderer.invoke('db:saveEmployee', data),
    deleteEmployee: (id) => ipcRenderer.invoke('db:deleteEmployee', id),
    replaceEmployees: (employees) => ipcRenderer.invoke('db:replaceEmployees', employees),

    getServices: () => ipcRenderer.invoke('db:getServices'),
    saveService: (data) => ipcRenderer.invoke('db:saveService', data),
    deleteService: (id) => ipcRenderer.invoke('db:deleteService', id),
    replaceServices: (services) => ipcRenderer.invoke('db:replaceServices', services),

    getDayClosings: () => ipcRenderer.invoke('db:getDayClosings'),
    saveDayClosing: (data) => ipcRenderer.invoke('db:saveDayClosing', data),
    replaceDayClosings: (closings) => ipcRenderer.invoke('db:replaceDayClosings', closings),

    getAttendance: () => ipcRenderer.invoke('db:getAttendance'),
    replaceAttendance: (records) => ipcRenderer.invoke('db:replaceAttendance', records),

    getSettlements: () => ipcRenderer.invoke('db:getSettlements'),
    replaceSettlements: (settlements) => ipcRenderer.invoke('db:replaceSettlements', settlements),

    getSettings: () => ipcRenderer.invoke('db:getSettings'),
    saveSettings: (settings) => ipcRenderer.invoke('db:saveSettings', settings),

    // المصادقة: التحقق من الرموز وإنشاء الجلسة يتمّان في العملية الرئيسية
    authLoginAdmin: (pin) => ipcRenderer.invoke('auth:loginAdmin', pin),
    authLoginEmployee: (employeeId, pin) => ipcRenderer.invoke('auth:loginEmployee', employeeId, pin),
    authSwitchToEmployee: (employeeId) => ipcRenderer.invoke('auth:switchToEmployee', employeeId),
    authVerifyEmployeePin: (employeeId, pin) => ipcRenderer.invoke('auth:verifyEmployeePin', employeeId, pin),
    authChangeEmployeePin: (currentPin, newPin) => ipcRenderer.invoke('auth:changeEmployeePin', currentPin, newPin),
    authVerifySecurityAnswers: (answers) => ipcRenderer.invoke('auth:verifySecurityAnswers', answers),
    authResetAdminPin: (answers, newPin) => ipcRenderer.invoke('auth:resetAdminPin', answers, newPin),
    authCreateOffice: (settings) => ipcRenderer.invoke('auth:createOffice', settings),
    authLogout: () => ipcRenderer.invoke('auth:logout'),

    loadAuthSession: () => ipcRenderer.invoke('db:loadAuthSession'),
    saveAuthSession: (session) => ipcRenderer.invoke('db:saveAuthSession', session),

    // حفظ وحذف فردي لأي نوع سجل (بدل استبدال الجدول كاملاً)
    upsertRecord: (kind, row) => ipcRenderer.invoke('db:upsertRecord', kind, row),
    deleteRecord: (kind, id) => ipcRenderer.invoke('db:deleteRecord', kind, id),
    importBackup: (data) => ipcRenderer.invoke('db:importBackup', data),
    backupNow: () => ipcRenderer.invoke('db:backupNow'),
    openBackupsFolder: () => ipcRenderer.invoke('db:openBackupsFolder'),

    resetToDemoData: () => ipcRenderer.invoke('db:resetToDemoData'),
    clearData: () => ipcRenderer.invoke('db:clearData'),
    deleteOffice: () => ipcRenderer.invoke('db:deleteOffice'),

    // مزامنة الشبكة المحلية
    syncGetState: () => ipcRenderer.invoke('db:syncGetState'),
    syncJoin: (code) => ipcRenderer.invoke('db:syncSetState', code),
    // يجب إزالة نفس الدالة المغلِّفة التي سُجّلت، وإلا يبقى المستمع ويتراكم مع كل إعادة تركيب
    onSyncStatus: (callback) => {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('sync:status', handler);
      return () => ipcRenderer.removeListener('sync:status', handler);
    },
    onP2PSync: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('p2p:state-updated', handler);
      return () => ipcRenderer.removeListener('p2p:state-updated', handler);
    },

    // معاينة التقرير المفتوح وحفظه PDF
    reportPdf: () => ipcRenderer.invoke('report:pdf'),
    saveReportPdf: () => ipcRenderer.invoke('report:savePdf'),
    onReportEscape: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('report:escape', handler);
      return () => ipcRenderer.removeListener('report:escape', handler);
    },
  });
  
  console.log('✅ Preload: electronAPI exposed successfully');
} catch (error) {
  console.error('❌ Preload Error:', error);
}