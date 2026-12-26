const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { db, initDatabase } = require('./database');
const { SyncEngine } = require('./sync-engine');
const { BackupManager } = require('./backup');
const { createLogger } = require('./logger');
const T = require('./tables');
const { createSyncData, PRESERVED_ON_SAVE, SYNC_CODE_MASK } = require('./sync-data');
const { createDataService } = require('./data-service');
const { assertEmployeeMayWrite, assertSettlementWrite, assertSettlementsKept, validateRow } = require('./permissions');
const { AuthGate, ForbiddenError, hashCredential, verifyCredential, normalizeAnswer, isValidSetupPin } = require('./auth');

const isDev = process.env.NODE_ENV === 'development';
const logger = createLogger(app.getPath('userData'));
const backups = new BackupManager(db, app.getPath('userData'), logger);

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'أوفيس كاش - نظام إدارة الإيرادات اليومية',
    icon: path.join(__dirname, '../public/pwa-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // أدوات المطور متاحة في وضع التطوير فقط؛ في الإنتاج تمنع تنفيذ أوامر مباشرة على القاعدة
      devTools: isDev,
    },
    autoHideMenuBar: true,
  });

  // منع فتح أي روابط خارجية داخل نافذة التطبيق
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isDev && url.startsWith('http://localhost:3000')) return;
    if (!url.startsWith('file://')) event.preventDefault();
  });

  // معاينة PDF تعمل في إطار معزول لا تصل ضغطاته إلى الواجهة، فنمرر لها Escape لإغلاق المعاينة
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    const { focusedFrame, mainFrame } = mainWindow.webContents;
    if (input.type === 'keyDown' && input.key === 'Escape' && focusedFrame && focusedFrame !== mainFrame) {
      mainWindow.webContents.send('report:escape');
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// ======================= الإعدادات واللقطات =======================
const syncData = createSyncData(db);
const { readSettings, writeSettings, takeSnapshot, mergeSnapshot, mergeSnapshotWithDelta, adoptSnapshot } = syncData;
// eslint-disable-next-line prefer-const
let syncEngine;
const dataService = createDataService({ db, syncData, getEngine: () => syncEngine });
const { mutate, saveDayClosingRow } = dataService;

// المصادقة والصلاحيات: التحقق من الرموز وإنشاء الجلسات وفحص الدور لكل عملية حساسة
const gate = new AuthGate({ db, readSettings });

function notifyWindowsOfDataChange() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('p2p:state-updated');
  }
}

// ======================= محرك مزامنة الشبكة المحلية =======================
syncEngine = new SyncEngine({
  db,
  takeSnapshot,
  mergeSnapshot,
  mergeSnapshotWithDelta,
  digest: syncData.digest,
  adoptSnapshot,
  // false يلغي الانضمام: لا نمسح بيانات الجهاز دون نسخة احتياطية ناجحة
  beforeAdopt: async () => !!(await backups.create('before-join')),
  notifyWindowsOfDataChange,
  logger,
  resolveCode: () => readSettings().networkSyncCode || '',
});
syncEngine.onStatusChange = (status) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync:status', gate.maskSyncState(status));
  }
};

app.whenReady().then(() => {
  initDatabase();
  if (!isDev) Menu.setApplicationMenu(null);
  setupIpcHandlers();
  syncEngine.start();
  syncEngine.setCode(readSettings().networkSyncCode || '');
  backups.startSchedule();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

process.on('uncaughtException', (error) => logger.error('Uncaught Exception', error));
process.on('unhandledRejection', (error) => logger.error('Unhandled Rejection', error));

app.on('before-quit', () => {
  syncEngine.stop().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ======================= معالجات IPC =======================

/** تسجيل معالج مع تسجيل الأخطاء في ملف السجل وتمرير رسالة واضحة للواجهة. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err && err.code === 'DAY_CLOSED') {
        logger.warn(`${channel} rejected: day ${err.date} is closed`);
      } else if (err && err.code === 'FORBIDDEN') {
        logger.warn(`${channel} rejected: not permitted for the current session`);
      } else if (err && (err.code === 'INVALID_ROW' || err.code === 'SETTLEMENT_PAID')) {
        logger.warn(`${channel} rejected: ${err.message}`);
      } else {
        logger.error(`IPC ${channel} failed`, err);
      }
      throw err;
    }
  });
}

// ما يحق للموظف كتابته: معاملاته، وحضوره، وتأكيد استلام مستحقاته. كل ما عداه للمدير فقط.
const EMPLOYEE_WRITABLE = new Set(['financial_entries', 'attendance', 'settlements']);

/**
 * فحص صلاحية الكتابة: المدير (أو مرحلة الإعداد) يكتب كل شيء؛ الموظف يكتب صفوفه هو فقط
 * وبالقيود الموضحة في permissions.js.
 */
function requireWrite(table, action, row) {
  validateRow(table, row);
  if (!EMPLOYEE_WRITABLE.has(table)) return gate.requireAdmin(action);
  gate.requireSession(action);
  if (gate.officeExists() && !gate.isAdmin()) assertEmployeeMayWrite(db, gate.current(), table, row);
  if (table === 'settlements') assertSettlementWrite(db, row);
}

function registerTable(table, names) {
  // القراءة متاحة دائماً: شاشة الدخول تحتاج قائمة الموظفين واسم المكتب
  handle(names.get, () => T.listRows(db, table));
  if (names.upsert) {
    for (const ch of names.upsert) {
      handle(ch, (row) => {
        requireWrite(table, ch, row);
        return mutate(() => T.upsertRows(db, table, [row]));
      });
    }
  }
  if (names.remove) {
    handle(names.remove, (id) => {
      gate.requireAdmin(names.remove);
      return mutate(() => {
        const ids = id === '__all__' ? db.prepare(`SELECT id FROM ${table}`).all().map((r) => r.id) : [id];
        return T.deleteRows(db, table, ids);
      });
    });
  }
  if (names.replace) {
    handle(names.replace, (list) => {
      gate.requireAdmin(names.replace);
      const rows = Array.isArray(list) ? list : [];
      if (table === 'settlements') {
        const kept = new Set(rows.map((r) => r && r.id));
        assertSettlementsKept(db, db.prepare('SELECT id FROM settlements').all().map((r) => r.id).filter((id) => !kept.has(id)));
        rows.forEach((row) => assertSettlementWrite(db, row));
      }
      return mutate(() => T.replaceTable(db, table, rows));
    });
  }
}

/** مسح البيانات بعد نسخة احتياطية إلزامية؛ إن فشلت النسخة (قرص ممتلئ مثلاً) لا يُمسح شيء. */
async function wipe(reason, { settings = false, keepSettingsKeys = PRESERVED_ON_SAVE } = {}) {
  if (!(await backups.create(reason))) throw new Error('BACKUP_FAILED');
  db.transaction(() => {
    T.wipeAllTables(db);
    if (settings) {
      if (keepSettingsKeys.length) {
        const placeholders = keepSettingsKeys.map(() => '?').join(', ');
        db.prepare(`DELETE FROM settings WHERE key NOT IN (${placeholders})`).run(...keepSettingsKeys);
      } else {
        db.prepare('DELETE FROM settings').run();
      }
    }
  })();
}

/** الواجهة قد تحمل رمز المزامنة مخفياً؛ عند الحفظ نعيد الرمز الحقيقي بدل كتابة القناع. */
function keepRealSyncCode(settingsObj) {
  if (!settingsObj || typeof settingsObj !== 'object') return settingsObj;
  if (settingsObj.networkSyncCode !== SYNC_CODE_MASK) return settingsObj;
  return { ...settingsObj, networkSyncCode: readSettings().networkSyncCode || '' };
}

/** التحقق من إجابات أسئلة الأمان بالترتيب المحفوظ (دون كشف أي سؤال خاطئ). */
function checkSecurityAnswers(answers) {
  const saved = readSettings().securityQuestions;
  if (!Array.isArray(saved) || saved.length === 0) return { valid: false, error: 'unavailable' };
  if (!Array.isArray(answers) || answers.length < saved.length) return { valid: false, error: 'answers' };
  for (let i = 0; i < saved.length; i++) {
    const a = answers[i];
    if (!a || a.questionId !== saved[i].questionId) return { valid: false, error: 'answers' };
    if (!verifyCredential(saved[i].answerHash, normalizeAnswer(a.answer)).valid) return { valid: false, error: 'answers' };
  }
  return { valid: true };
}

function setupAuthHandlers() {
  // دخول المدير: التحقق والجلسة في العملية الرئيسية فقط
  handle('auth:loginAdmin', (pin) => {
    const stored = readSettings().adminPasswordPin;
    if (!stored) return { ok: false, lockedMs: 0 };
    let upgradable = false;
    const result = gate.attempt('admin', () => {
      const r = verifyCredential(stored, pin);
      upgradable = r.upgradable;
      return r.valid;
    });
    if (!result.ok) return result;
    if (upgradable) {
      mutate(() => writeSettings({ ...readSettings(), adminPasswordPin: hashCredential(pin) }));
    }
    return { ok: true, session: gate.startSession('admin') };
  });

  handle('auth:loginEmployee', (employeeId, pin) => {
    const emp = T.listRows(db, 'employees').find((e) => e.id === employeeId);
    if (!emp || !emp.isActive) return { ok: false, lockedMs: 0 };
    let upgradable = false;
    const result = gate.attempt(`emp:${emp.id}`, () => {
      const r = verifyCredential(emp.passwordPin, pin);
      upgradable = r.upgradable;
      return r.valid;
    });
    if (!result.ok) return result;
    if (upgradable) mutate(() => T.upsertRows(db, 'employees', [{ ...emp, passwordPin: hashCredential(pin) }]));
    return { ok: true, session: gate.startSession('employee', { employeeId: emp.id, employeeName: emp.name }) };
  });

  // المدير يفتح شاشة موظف: تنتهي جلسته هنا، والرجوع إليها برمز المدير
  handle('auth:switchToEmployee', (employeeId) => gate.switchToEmployee(employeeId));

  // تحقق من رمز موظف دون إنشاء جلسة (تبديل الحساب من بوابة الموظف)
  handle('auth:verifyEmployeePin', (employeeId, pin) => {
    const emp = T.listRows(db, 'employees').find((e) => e.id === employeeId);
    if (!emp || !emp.isActive) return { ok: false, lockedMs: 0 };
    return gate.attempt(`emp:${emp.id}`, () => verifyCredential(emp.passwordPin, pin).valid);
  });

  // الموظف يغيّر رمزه بنفسه: لجلسته فقط، وبعد التحقق من رمزه الحالي بنفس حد المحاولات
  handle('auth:changeEmployeePin', (currentPin, newPin) => {
    const session = gate.current();
    if (!session || session.role !== 'employee') throw new ForbiddenError('changeEmployeePin');
    const emp = T.listRows(db, 'employees').find((e) => e.id === session.employeeId);
    if (!emp || !emp.isActive) throw new ForbiddenError('changeEmployeePin');
    if (!isValidSetupPin(newPin)) return { ok: false, error: 'invalid-pin', lockedMs: 0 };
    const result = gate.attempt(`emp:${emp.id}`, () => verifyCredential(emp.passwordPin, currentPin).valid);
    if (!result.ok) return { ok: false, error: result.lockedMs > 0 ? 'locked' : 'wrong-pin', lockedMs: result.lockedMs };
    mutate(() => T.upsertRows(db, 'employees', [{ ...emp, passwordPin: hashCredential(newPin) }]));
    return { ok: true, lockedMs: 0 };
  });

  handle('auth:verifySecurityAnswers', (answers) => {
    let check = { valid: false, error: 'answers' };
    const result = gate.attempt('security', () => {
      check = checkSecurityAnswers(answers);
      return check.valid;
    });
    return { valid: result.ok, error: result.ok ? undefined : check.error, lockedMs: result.lockedMs };
  });

  // استرداد رمز المدير: يعيد التحقق من الإجابات هنا (لا يثق بالواجهة) ثم يحفظ الرمز الجديد
  handle('auth:resetAdminPin', (answers, newPin) => {
    if (!isValidSetupPin(newPin)) return { ok: false, error: 'invalid-pin' };
    let check = { valid: false, error: 'answers' };
    const result = gate.attempt('security', () => {
      check = checkSecurityAnswers(answers);
      return check.valid;
    });
    if (!result.ok) return { ok: false, error: check.error || 'answers', lockedMs: result.lockedMs };
    mutate(() => writeSettings({ ...readSettings(), adminPasswordPin: hashCredential(newPin) }));
    return { ok: true, settings: syncData.readSettingsForRenderer({ reveal: false }) };
  });

  // إنشاء مكتب: مسموح فقط إن لم يوجد مكتب على الجهاز، أو للمدير المسجّل.
  // (كان أي شخص في شاشة الدخول يستطيع مسح المكتب القائم بتسجيل مكتب جديد)
  handle('auth:createOffice', async (newSettings) => {
    if (!newSettings || typeof newSettings !== 'object' || !newSettings.officeName) return { ok: false, error: 'validation' };
    if (gate.officeExists() && !gate.isAdmin()) return { ok: false, error: 'office-exists' };
    const secured = { ...newSettings };
    if (!secured.adminPasswordPin || !String(secured.adminPasswordPin).includes('$')) {
      if (!isValidSetupPin(String(secured.adminPasswordPin || ''))) return { ok: false, error: 'validation' };
      secured.adminPasswordPin = hashCredential(secured.adminPasswordPin);
    }
    await wipe('before-create-office', { settings: true, keepSettingsKeys: ['machineId'] });
    writeSettings(secured);
    const session = gate.startSession('admin');
    syncEngine.setCode(secured.networkSyncCode || '');
    return { ok: true, session };
  });

  handle('auth:logout', () => {
    gate.endSession();
    return true;
  });
}

function setupIpcHandlers() {
  setupAuthHandlers();

  registerTable('financial_entries', {
    get: 'db:getEntries',
    upsert: ['db:addEntry', 'db:updateEntry'],
    remove: 'db:deleteEntry',
    replace: 'db:replaceEntries',
  });
  registerTable('expenses', {
    get: 'db:getExpenses',
    upsert: ['db:addExpense'],
    remove: 'db:deleteExpense',
    replace: 'db:replaceExpenses',
  });
  registerTable('employees', {
    get: 'db:getEmployees',
    upsert: ['db:saveEmployee'],
    remove: 'db:deleteEmployee',
    replace: 'db:replaceEmployees',
  });
  registerTable('services', {
    get: 'db:getServices',
    upsert: ['db:saveService'],
    remove: 'db:deleteService',
    replace: 'db:replaceServices',
  });
  registerTable('day_closings', {
    get: 'db:getDayClosings',
    remove: 'db:deleteDayClosing',
    replace: 'db:replaceDayClosings',
  });
  registerTable('attendance', { get: 'db:getAttendance', replace: 'db:replaceAttendance' });
  registerTable('settlements', { get: 'db:getSettlements', replace: 'db:replaceSettlements' });

  // إقفال اليوم: إقفال واحد لكل تاريخ (أي إقفال سابق لنفس التاريخ يُستبدل)
  handle('db:saveDayClosing', (closing) => {
    gate.requireAdmin('saveDayClosing');
    return mutate(() => saveDayClosingRow(closing));
  });

  // واجهة عامة للحفظ والحذف الفردي (يستخدمها useAppState بدل استبدال الجدول كاملاً)
  handle('db:upsertRecord', (kind, row) => {
    const table = T.tableForKind(kind);
    requireWrite(table, `upsert:${kind}`, row);
    return dataService.upsert(table, row);
  });
  handle('db:deleteRecord', (kind, id) => {
    gate.requireAdmin(`delete:${kind}`);
    const table = T.tableForKind(kind);
    if (table === 'settlements') assertSettlementsKept(db, [id]);
    return mutate(() => T.deleteRows(db, table, [id]));
  });

  // استيراد نسخة JSON: يتجاوز قفل الأيام (استعادة كاملة) بعد أخذ نسخة احتياطية
  handle('db:importBackup', async (data) => {
    gate.requireAdmin('importBackup');
    if (!data || typeof data !== 'object') throw new Error('INVALID_BACKUP');
    if (!(await backups.create('before-import'))) throw new Error('BACKUP_FAILED');
    const kinds = ['employees', 'services', 'entries', 'expenses', 'dayClosings', 'attendance', 'settlements'];
    return mutate(() => {
      let changed = 0;
      if (data.settings && typeof data.settings === 'object') {
        changed += writeSettings(keepRealSyncCode(data.settings));
      }
      for (const kind of kinds) {
        if (Array.isArray(data[kind])) changed += T.replaceTable(db, T.tableForKind(kind), data[kind], { enforceLock: false });
      }
      return changed;
    });
  });

  // الإعدادات
  // رمز المزامنة يكفي لنسخ كل بيانات المكتب من أي جهاز على الشبكة، فلا يُكشف إلا للمدير
  // (أو قبل إنشاء أي مكتب). كان يظهر في نافذة الدخول لأي شخص أمام الجهاز.
  handle('db:getSettings', () => syncData.readSettingsForRenderer({ reveal: !gate.officeExists() || gate.isAdmin() }));

  handle('db:saveSettings', (settingsObj) => {
    let next = keepRealSyncCode(settingsObj);
    if (gate.officeExists() && !gate.isAdmin()) {
      const session = gate.current();
      if (!session) throw new ForbiddenError('saveSettings');
      // الموظف يغيّر تفضيلات العرض فقط؛ لا يمس رمز المدير أو رمز المزامنة أو بيانات المكتب
      next = gate.filterEmployeeSettings(settingsObj);
    }
    return dataService.saveSettings(next);
  });

  // جلسة المصادقة: تُقرأ بعد التحقق من صلاحيتها، ولا تُكتب من الواجهة إلا للخروج
  handle('db:loadAuthSession', () => gate.current());

  handle('db:saveAuthSession', (session) => {
    if (session !== null) throw new ForbiddenError('saveAuthSession');
    gate.endSession();
    return true;
  });

  // مسح البيانات (مع نسخة احتياطية إلزامية قبل كل عملية)
  // ملاحظة: الاسم تاريخي؛ العملية تمسح البيانات والإعدادات ولا تنشئ بيانات تجريبية
  handle('db:resetToDemoData', async () => {
    gate.requireAdmin('resetToDemoData');
    await wipe('before-reset', { settings: true });
    syncEngine.setCode('');
    return true;
  });

  handle('db:clearData', async () => {
    gate.requireAdmin('clearData');
    await wipe('before-clear');
    syncEngine.broadcastLocalChange();
    return true;
  });

  handle('db:deleteOffice', async () => {
    gate.requireAdmin('deleteOffice');
    await wipe('before-delete-office', { settings: true, keepSettingsKeys: ['machineId'] });
    syncEngine.setCode('');
    return true;
  });

  // النسخ الاحتياطي اليدوي
  handle('db:backupNow', async () => {
    gate.requireSession('backupNow');
    const file = await backups.create('manual');
    if (!file) throw new Error('BACKUP_FAILED');
    return file;
  });
  handle('db:openBackupsFolder', async () => {
    gate.requireAdmin('openBackupsFolder');
    backups.ensureDir();
    await shell.openPath(backups.dir);
    return true;
  });

  // حالة مزامنة الشبكة المحلية
  handle('db:syncGetState', () => gate.maskSyncState(syncEngine.getState()));

  // الانضمام لشبكة مكتب قائمة: يمسح بيانات الجهاز ويتبنّى بيانات المضيف، لذا يتطلب
  // جهازاً بلا مكتب أو مديراً مسجّلاً (مع نسخة احتياطية قبل التبنّي).
  handle('db:syncSetState', async (code) => {
    if (gate.officeExists() && !gate.isAdmin()) {
      return { ...gate.maskSyncState(syncEngine.getState()), join: { ok: false, error: 'forbidden' } };
    }
    const previousCode = readSettings().networkSyncCode || '';
    const join = await syncEngine.beginJoin(code);
    // فشل الانضمام: العودة لرمز المكتب السابق حتى لا تُدمج بياناته في شبكة المكتب الآخر لاحقاً
    if (!join.ok) syncEngine.abortJoin(previousCode);
    return { ...syncEngine.getState(), code: join.ok ? syncEngine.getState().code : '', join };
  });

  // التقرير المفتوح كصفحات PDF، بنفس محرك الطباعة وقواعد @media print
  const renderReportPdf = () => mainWindow.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });

  handle('report:pdf', () => {
    gate.requireSession('reportPdf');
    return renderReportPdf();
  });

  // المسار من نافذة الحفظ وحدها، ولا يُقبل من الواجهة
  handle('report:savePdf', async () => {
    gate.requireSession('saveReportPdf');
    const pdf = await renderReportPdf();
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), `OfficeCash-${new Date().toLocaleDateString('en-CA')}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return false;
    await fs.promises.writeFile(filePath, pdf);
    return true;
  });
}
