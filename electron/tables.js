/**
 * طبقة الجداول المشتركة بين main.js و sync-engine.js
 *
 * مصدر واحد لتعريف أعمدة كل جدول وطريقة تحويل الصفوف من/إلى قاعدة البيانات،
 * مع الأساسيات التي تحتاجها المزامنة الآمنة:
 *  - updatedAt لكل صف: يُحدَّث فقط عندما تتغير قيمة الصف فعلاً.
 *  - sync_tombstones: علامات حذف تنتشر عبر الشبكة بدل أن تعود السجلات المحذوفة.
 *  - قفل الأيام المُقفلة: رفض أي كتابة على معاملات/مصروفات يوم تم إقفاله.
 */

const TABLES = {
  financial_entries: {
    kind: 'entries',
    lockByDate: true,
    fields: ['id', 'date', 'time', 'employeeId', 'employeeName', 'serviceId', 'serviceName', 'amount', 'paymentMethod', 'statement', 'notes', 'createdAt', 'updatedAt'],
    defaults: { time: '', employeeName: '', serviceName: '', paymentMethod: 'cash' },
    numbers: ['amount'],
    order: 'createdAt DESC',
  },
  expenses: {
    kind: 'expenses',
    lockByDate: true,
    fields: ['id', 'date', 'time', 'category', 'amount', 'paymentMethod', 'statement', 'recipient', 'notes', 'createdAt', 'updatedAt'],
    defaults: { time: '', category: '', paymentMethod: 'cash' },
    numbers: ['amount'],
    order: 'createdAt DESC',
  },
  employees: {
    kind: 'employees',
    fields: ['id', 'name', 'username', 'jobTitle', 'phone', 'passwordPin', 'color', 'isActive', 'notes', 'createdAt', 'contract', 'updatedAt'],
    defaults: { jobTitle: '', phone: '', color: '#2563eb' },
    booleans: ['isActive'],
    json: ['contract'],
    order: 'createdAt DESC',
  },
  services: {
    kind: 'services',
    fields: ['id', 'name', 'category', 'defaultPrice', 'isActive', 'notes', 'createdAt', 'updatedAt'],
    defaults: { category: '' },
    numbers: ['defaultPrice'],
    booleans: ['isActive'],
    order: 'createdAt DESC',
  },
  day_closings: {
    kind: 'dayClosings',
    fields: ['id', 'date', 'closingTimestamp', 'totalRevenue', 'totalCash', 'totalCard', 'totalTransfer', 'totalExpenses', 'employeeCommission', 'netIncome', 'entriesCount', 'openingCash', 'cashExpenses', 'expectedCash', 'physicalCashDrawer', 'cashDifference', 'closedBy', 'notes', 'updatedAt'],
    defaults: {},
    order: 'date DESC',
  },
  attendance: {
    kind: 'attendance',
    fields: ['id', 'employeeId', 'date', 'clockIn', 'breaks', 'status', 'clockOut', 'createdAt', 'updatedAt'],
    defaults: {},
    jsonArrays: ['breaks'],
    order: 'createdAt DESC',
  },
  settlements: {
    kind: 'settlements',
    fields: ['id', 'employeeId', 'employeeName', 'type', 'periodStart', 'periodEnd', 'grossRevenue', 'amount', 'commissionRate', 'status', 'voucherNo', 'createdAt', 'adminConfirmedAt', 'employeeConfirmedAt', 'createdBy', 'updatedAt'],
    defaults: {},
    numbers: ['amount'],
    order: 'createdAt DESC',
  },
};

const TABLE_NAMES = Object.keys(TABLES);
const KIND_TO_TABLE = Object.fromEntries(TABLE_NAMES.map((name) => [TABLES[name].kind, name]));

class DayClosedError extends Error {
  constructor(date) {
    super(`DAY_CLOSED:${date}`);
    this.code = 'DAY_CLOSED';
    this.date = date;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function spec(table) {
  const s = TABLES[table];
  if (!s) throw new Error(`Unknown table: ${table}`);
  return s;
}

function tableForKind(kind) {
  const table = KIND_TO_TABLE[kind];
  if (!table) throw new Error(`Unknown record kind: ${kind}`);
  return table;
}

/** تحويل كائن الواجهة إلى صف قاعدة بيانات بكل الأعمدة (لا يغيّر updatedAt). */
function encodeRow(table, obj) {
  const s = spec(table);
  const out = {};
  for (const f of s.fields) {
    let v = obj[f];
    if (v === undefined || v === null) v = s.defaults[f] !== undefined ? s.defaults[f] : null;
    if (s.numbers && s.numbers.includes(f) && v !== null) v = typeof v === 'number' ? v : parseFloat(v) || 0;
    if (s.booleans && s.booleans.includes(f)) v = v === null ? 1 : v ? 1 : 0;
    if (s.json && s.json.includes(f) && v !== null && typeof v !== 'string') v = JSON.stringify(v);
    if (s.jsonArrays && s.jsonArrays.includes(f)) v = typeof v === 'string' ? v : JSON.stringify(v || []);
    if (typeof v === 'boolean') v = v ? 1 : 0;
    out[f] = v;
  }
  if (out.createdAt === null && s.fields.includes('createdAt')) out.createdAt = nowIso();
  return out;
}

function safeParse(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** تحويل صف قاعدة البيانات إلى كائن الواجهة. */
function decodeRow(table, row) {
  const s = spec(table);
  const out = { ...row };
  for (const f of s.booleans || []) out[f] = !!row[f];
  for (const f of s.json || []) out[f] = safeParse(row[f], undefined);
  for (const f of s.jsonArrays || []) out[f] = safeParse(row[f], []);
  return out;
}

function sameValues(table, a, b) {
  for (const f of spec(table).fields) {
    if (f === 'updatedAt') continue;
    const x = a[f] === undefined ? null : a[f];
    const y = b[f] === undefined ? null : b[f];
    if (x !== y) return false;
  }
  return true;
}

// ==================== المخطط ====================

function ensureSyncSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_tombstones (
      tableName TEXT NOT NULL,
      id TEXT NOT NULL,
      deletedAt TEXT NOT NULL,
      PRIMARY KEY (tableName, id)
    );
  `);
  // صفوف قديمة بلا updatedAt: نستخدم createdAt (قيمة متطابقة على كل الأجهزة) لتكون المقارنة حتمية
  for (const table of TABLE_NAMES) {
    const hasCreated = spec(table).fields.includes('createdAt');
    const source = hasCreated ? "COALESCE(createdAt, '1970-01-01T00:00:00.000Z')" : "'1970-01-01T00:00:00.000Z'";
    db.exec(`UPDATE ${table} SET updatedAt = ${source} WHERE updatedAt IS NULL`);
  }
}

// ==================== القراءة ====================

function getRow(db, table, id) {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
}

function listRows(db, table) {
  return db.prepare(`SELECT * FROM ${table} ORDER BY ${spec(table).order}`).all().map((r) => decodeRow(table, r));
}

function rawRows(db, table) {
  const cols = spec(table).fields.join(', ');
  return db.prepare(`SELECT ${cols} FROM ${table}`).all();
}

function listTombstones(db) {
  return db.prepare('SELECT tableName, id, deletedAt FROM sync_tombstones').all();
}

// ==================== قفل الأيام المُقفلة ====================

function isAutoLockEnabled(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('autoLockClosedDays');
  if (!row) return true;
  try {
    return JSON.parse(row.value) !== false;
  } catch {
    return true;
  }
}

function closedDates(db) {
  return new Set(db.prepare('SELECT date FROM day_closings').all().map((r) => r.date));
}

/**
 * يرفض الكتابة إذا كان التاريخ القديم أو الجديد للصف يقع في يوم مُقفل.
 * @param {Array<{before?: object, after?: object}>} changes
 */
function assertDatesOpen(db, table, changes) {
  if (!spec(table).lockByDate || changes.length === 0) return;
  if (!isAutoLockEnabled(db)) return;
  const closed = closedDates(db);
  if (closed.size === 0) return;
  for (const { before, after } of changes) {
    if (before && closed.has(before.date)) throw new DayClosedError(before.date);
    if (after && closed.has(after.date)) throw new DayClosedError(after.date);
  }
}

// ==================== الكتابة المحلية ====================

function insertStmt(db, table) {
  const fields = spec(table).fields;
  return db.prepare(`INSERT OR REPLACE INTO ${table} (${fields.join(', ')}) VALUES (${fields.map((f) => `@${f}`).join(', ')})`);
}

/**
 * حفظ صفوف (إضافة أو تعديل). يُحدَّث updatedAt فقط للصفوف التي تغيّرت فعلاً.
 * @returns {number} عدد الصفوف التي تغيّرت
 */
function upsertRows(db, table, objects, { enforceLock = true } = {}) {
  const stmt = insertStmt(db, table);
  const clearTomb = db.prepare('DELETE FROM sync_tombstones WHERE tableName = ? AND id = ?');
  const pending = [];
  for (const obj of objects) {
    const row = encodeRow(table, obj);
    const existing = getRow(db, table, row.id);
    if (existing && sameValues(table, existing, row)) continue;
    pending.push({ before: existing, after: row });
  }
  if (enforceLock) assertDatesOpen(db, table, pending);
  const stamp = nowIso();
  for (const { after } of pending) {
    after.updatedAt = stamp;
    stmt.run(after);
    clearTomb.run(table, after.id);
  }
  return pending.length;
}

/** حذف صفوف مع تسجيل علامة حذف لكل منها لتنتشر عبر المزامنة. */
function deleteRows(db, table, ids, { enforceLock = true } = {}) {
  const existing = ids.map((id) => getRow(db, table, id)).filter(Boolean);
  if (enforceLock) assertDatesOpen(db, table, existing.map((before) => ({ before })));
  const del = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
  const tomb = db.prepare('INSERT OR REPLACE INTO sync_tombstones (tableName, id, deletedAt) VALUES (?, ?, ?)');
  const stamp = nowIso();
  for (const row of existing) {
    del.run(row.id);
    tomb.run(table, row.id, stamp);
  }
  return existing.length;
}

/** استبدال الجدول بقائمة كاملة عبر حساب الفرق (حذف الناقص + حفظ المتغيّر فقط). */
function replaceTable(db, table, objects, opts = {}) {
  const incomingIds = new Set(objects.map((o) => o.id));
  const removed = db.prepare(`SELECT id FROM ${table}`).all().map((r) => r.id).filter((id) => !incomingIds.has(id));
  let changed = deleteRows(db, table, removed, opts);
  changed += upsertRows(db, table, objects, opts);
  return changed;
}

/** مسح كامل لجداول التشغيل وعلامات الحذف (بدون إنشاء علامات حذف). */
function wipeAllTables(db) {
  for (const table of TABLE_NAMES) db.prepare(`DELETE FROM ${table}`).run();
  db.prepare('DELETE FROM sync_tombstones').run();
}

// ==================== المزامنة ====================

function pickFields(table, row) {
  const out = {};
  for (const f of spec(table).fields) out[f] = row[f] === undefined ? null : row[f];
  return out;
}

/** لقطة خام لكل الجداول وعلامات الحذف (تُرسل للأقران). */
function takeTablesSnapshot(db) {
  const tables = {};
  for (const table of TABLE_NAMES) tables[table] = rawRows(db, table);
  return { tables, tombstones: listTombstones(db) };
}

/**
 * دمج لقطة واردة: الصف الأحدث (updatedAt) يفوز، وعلامة الحذف تفوز على أي صف أقدم منها.
 * @returns {number} عدد التغييرات المطبَّقة
 */
function mergeTablesSnapshot(db, snap) {
  if (!snap || typeof snap !== 'object' || !snap.tables) return 0;
  let changes = 0;
  const getTomb = db.prepare('SELECT deletedAt FROM sync_tombstones WHERE tableName = ? AND id = ?');
  const putTomb = db.prepare('INSERT OR REPLACE INTO sync_tombstones (tableName, id, deletedAt) VALUES (?, ?, ?)');
  const clearTomb = db.prepare('DELETE FROM sync_tombstones WHERE tableName = ? AND id = ?');

  // علامات الحذف أولاً
  for (const t of Array.isArray(snap.tombstones) ? snap.tombstones : []) {
    if (!t || !TABLES[t.tableName] || typeof t.id !== 'string' || typeof t.deletedAt !== 'string') continue;
    const local = getRow(db, t.tableName, t.id);
    const known = getTomb.get(t.tableName, t.id);
    if (local && (local.updatedAt || '') <= t.deletedAt) {
      db.prepare(`DELETE FROM ${t.tableName} WHERE id = ?`).run(t.id);
      changes++;
    }
    if (!local || (local.updatedAt || '') <= t.deletedAt) {
      if (!known || known.deletedAt < t.deletedAt) putTomb.run(t.tableName, t.id, t.deletedAt);
    }
  }

  for (const table of TABLE_NAMES) {
    const rows = snap.tables[table];
    if (!Array.isArray(rows)) continue;
    const stmt = insertStmt(db, table);
    for (const raw of rows) {
      if (!raw || typeof raw.id !== 'string') continue;
      const row = pickFields(table, raw);
      const incomingAt = row.updatedAt || '';
      const tomb = getTomb.get(table, row.id);
      if (tomb && tomb.deletedAt >= incomingAt) continue;
      const local = getRow(db, table, row.id);
      if (local && (local.updatedAt || '') >= incomingAt) continue;
      stmt.run(row);
      if (tomb) clearTomb.run(table, row.id);
      changes++;
    }
  }
  return changes;
}

/** تبنّي لقطة بالكامل (عند الانضمام لشبكة مكتب قائمة). */
function adoptTablesSnapshot(db, snap) {
  wipeAllTables(db);
  if (!snap || !snap.tables) return;
  for (const table of TABLE_NAMES) {
    const rows = snap.tables[table];
    if (!Array.isArray(rows)) continue;
    const stmt = insertStmt(db, table);
    for (const raw of rows) if (raw && typeof raw.id === 'string') stmt.run(pickFields(table, raw));
  }
  const putTomb = db.prepare('INSERT OR REPLACE INTO sync_tombstones (tableName, id, deletedAt) VALUES (?, ?, ?)');
  for (const t of Array.isArray(snap.tombstones) ? snap.tombstones : []) {
    if (t && TABLES[t.tableName] && typeof t.id === 'string' && typeof t.deletedAt === 'string') putTomb.run(t.tableName, t.id, t.deletedAt);
  }
}

module.exports = {
  TABLES,
  TABLE_NAMES,
  DayClosedError,
  nowIso,
  tableForKind,
  encodeRow,
  decodeRow,
  ensureSyncSchema,
  listRows,
  upsertRows,
  deleteRows,
  replaceTable,
  wipeAllTables,
  takeTablesSnapshot,
  mergeTablesSnapshot,
  adoptTablesSnapshot,
};
