const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const { db, initDatabase } = require('./database');
const { SyncEngine } = require('./sync-engine');
const { BackupManager } = require('./backup');
const { createLogger } = require('./logger');
const T = require('./tables');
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

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// ======================= الإعدادات =======================

// مفاتيح محلية لا تُعرض للواجهة ولا تُرسل عبر المزامنة
const LOCAL_SETTING_KEYS = ['authSession', 'machineId', 'settingsUpdatedAt'];
const PRESERVED_ON_SAVE = ['authSession', 'machineId'];

function readSettings() {
  const rows = db.prepare('SELECT * FROM settings').all();
  const settings = {};
  for (const r of rows) {
    if (LOCAL_SETTING_KEYS.includes(r.key)) continue;
    try {
      settings[r.key] = JSON.parse(r.value);
    } catch {
      settings[r.key] = r.value;
    }
  }
  return settings;
}

function getSettingsUpdatedAt() {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('settingsUpdatedAt');
  return row ? row.value : '';
}

function writeSettings(settingsObj, updatedAt) {
  const placeholders = PRESERVED_ON_SAVE.map(() => '?').join(', ');
  db.prepare(`DELETE FROM settings WHERE key NOT IN (${placeholders})`).run(...PRESERVED_ON_SAVE);
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(settingsObj || {})) {
    if (LOCAL_SETTING_KEYS.includes(k)) continue;
    stmt.run(k, JSON.stringify(v));
  }
  stmt.run('settingsUpdatedAt', updatedAt);
}

// المصادقة والصلاحيات: التحقق من الرموز وإنشاء الجلسات وفحص الدور لكل عملية حساسة
const gate = new AuthGate({ db, readSettings });

// ======================= اللقطات (للمزامنة) =======================

function takeSnapshot() {
  return {
    ...T.takeTablesSnapshot(db),
    settings: readSettings(),
    settingsUpdatedAt: getSettingsUpdatedAt(),
  };
}

/** دمج لقطة من جهاز آخر: الأحدث يفوز لكل صف وللإعدادات ككل. */
function mergeSnapshot(snap) {
  let changes = 0;
  db.transaction(() => {
    changes += T.mergeTablesSnapshot(db, snap);
    if (snap && snap.settings && typeof snap.settingsUpdatedAt === 'string' && snap.settingsUpdatedAt > getSettingsUpdatedAt()) {
      writeSettings(snap.settings, snap.settingsUpdatedAt);
      changes++;
    }
  })();
  return changes;
}

/** تبنّي لقطة المكتب المضيف بالكامل عند الانضمام. */
function adoptSnapshot(snap) {
  db.transaction(() => {
    T.adoptTablesSnapshot(db, snap);
    if (snap && snap.settings) writeSettings(snap.settings, snap.settingsUpdatedAt || T.nowIso());
  })();
}

function notifyWindowsOfDataChange() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('p2p:state-updated');
  }
}

// ======================= محرك مزامنة الشبكة المحلية =======================
const syncEngine = new SyncEngine({
  db,
  takeSnapshot,
  mergeSnapshot,
  adoptSnapshot,
  beforeAdopt: () => backups.create('before-join'),
  notifyWindowsOfDataChange,
  logger,
});
syncEngine.onStatusChange = (status) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync:status', status);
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
      } else {
        logger.error(`IPC ${channel} failed`, err);
      }
      throw err;
    }
  });
}

/** تنفيذ تغيير محلي داخل معاملة ثم بثه للأقران إن غيّر شيئاً. */
function mutate(fn) {
  const changed = db.transaction(fn)();
  if (changed) syncEngine.broadcastLocalChange();
  return true;
}

// ما يحق للموظف كتابته: معاملاته، وحضوره، وتأكيد استلام مستحقاته. كل ما عداه للمدير فقط.
const EMPLOYEE_WRITABLE = new Set(['financial_entries', 'attendance', 'settlements']);

function requireWrite(table, action) {
  if (EMPLOYEE_WRITABLE.has(table)) gate.requireSession(action);
  else gate.requireAdmin(action);
}

function registerTable(table, names) {
  // القراءة متاحة دائماً: شاشة الدخول تحتاج قائمة الموظفين واسم المكتب
  handle(names.get, () => T.listRows(db, table));
  if (names.upsert) {
    for (const ch of names.upsert) {
      handle(ch, (row) => {
        requireWrite(table, ch);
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
      return mutate(() => T.replaceTable(db, table, Array.isArray(list) ? list : []));
    });
  }
}

function saveDayClosingRow(closing) {
  const dup = db.prepare('SELECT id FROM day_closings WHERE date = ? AND id != ?').all(closing.date, closing.id).map((r) => r.id);
  return T.deleteRows(db, 'day_closings', dup) + T.upsertRows(db, 'day_closings', [closing]);
}

async function wipe(reason, { settings = false, keepSettingsKeys = PRESERVED_ON_SAVE } = {}) {
  await backups.create(reason);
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
      writeSettings({ ...readSettings(), adminPasswordPin: hashCredential(pin) }, T.nowIso());
      syncEngine.broadcastLocalChange();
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

  // تحقق من رمز موظف دون إنشاء جلسة (تبديل الحساب من بوابة الموظف)
  handle('auth:verifyEmployeePin', (employeeId, pin) => {
    const emp = T.listRows(db, 'employees').find((e) => e.id === employeeId);
    if (!emp || !emp.isActive) return { ok: false, lockedMs: 0 };
    return gate.attempt(`emp:${emp.id}`, () => verifyCredential(emp.passwordPin, pin).valid);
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
    writeSettings({ ...readSettings(), adminPasswordPin: hashCredential(newPin) }, T.nowIso());
    syncEngine.broadcastLocalChange();
    return { ok: true, settings: readSettings() };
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
    writeSettings(secured, T.nowIso());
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
    requireWrite(table, `upsert:${kind}`);
    if (table === 'day_closings') return mutate(() => saveDayClosingRow(row));
    return mutate(() => T.upsertRows(db, table, [row]));
  });
  handle('db:deleteRecord', (kind, id) => {
    gate.requireAdmin(`delete:${kind}`);
    return mutate(() => T.deleteRows(db, T.tableForKind(kind), [id]));
  });

  // استيراد نسخة JSON: يتجاوز قفل الأيام (استعادة كاملة) بعد أخذ نسخة احتياطية
  handle('db:importBackup', async (data) => {
    gate.requireAdmin('importBackup');
    if (!data || typeof data !== 'object') throw new Error('INVALID_BACKUP');
    await backups.create('before-import');
    const kinds = ['employees', 'services', 'entries', 'expenses', 'dayClosings', 'attendance', 'settlements'];
    return mutate(() => {
      let changed = 0;
      if (data.settings && typeof data.settings === 'object') {
        writeSettings(data.settings, T.nowIso());
        changed++;
      }
      for (const kind of kinds) {
        if (Array.isArray(data[kind])) changed += T.replaceTable(db, T.tableForKind(kind), data[kind], { enforceLock: false });
      }
      return changed;
    });
  });

  // الإعدادات
  handle('db:getSettings', () => readSettings());

  handle('db:saveSettings', (settingsObj) => {
    let next = settingsObj;
    if (gate.officeExists() && !gate.isAdmin()) {
      const session = gate.current();
      if (!session) throw new ForbiddenError('saveSettings');
      // الموظف يغيّر تفضيلات العرض فقط؛ لا يمس رمز المدير أو رمز المزامنة أو بيانات المكتب
      next = gate.filterEmployeeSettings(settingsObj);
    }
    writeSettings(next, T.nowIso());
    syncEngine.setCode(next && next.networkSyncCode);
    syncEngine.broadcastLocalChange();
    return true;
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
  handle('db:syncGetState', () => syncEngine.getState());

  // الانضمام لشبكة مكتب قائمة: يمسح بيانات الجهاز ويتبنّى بيانات المضيف، لذا يتطلب
  // جهازاً بلا مكتب أو مديراً مسجّلاً (مع نسخة احتياطية قبل التبنّي).
  handle('db:syncSetState', async (code) => {
    if (gate.officeExists() && !gate.isAdmin()) {
      return { ...syncEngine.getState(), join: { ok: false, error: 'forbidden' } };
    }
    const join = await syncEngine.beginJoin(code);
    return { ...syncEngine.getState(), join };
  });

  // أمر الطباعة
  ipcMain.on('app:print', (event) => {
    event.sender.print({ silent: false, printBackground: true });
  });
}
