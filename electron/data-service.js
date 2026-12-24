/**
 * خدمة البيانات: عمليات الكتابة المحلية كما ينفّذها main.js (داخل معاملة ثم بث للأقران).
 * منفصلة عن Electron لتُستخدم كما هي في اختبارات المزامنة متعددة الأجهزة.
 *
 * البث تفاضلي: تُرسل الصفوف التي تغيّرت في العملية فقط بدل لقطة القاعدة كاملة
 * (اللقطة الكاملة تبقى للمصافحة عند كل اتصال جديد، فيتعافى أي جهاز فاتته رسالة).
 */

const T = require('./tables');

/**
 * @param {Object} deps
 * @param {import('better-sqlite3').Database} deps.db
 * @param {ReturnType<import('./sync-data').createSyncData>} deps.syncData
 * @param {() => import('./sync-engine').SyncEngine | null} deps.getEngine
 */
function createDataService({ db, syncData, getEngine }) {
  /** تنفيذ تغيير محلي داخل معاملة ثم بث ما تغيّر فقط للأقران. */
  function mutate(fn) {
    T.beginCollect(db);
    let changed;
    let collected;
    try {
      changed = db.transaction(fn)();
    } finally {
      collected = T.endCollect(db);
    }
    if (changed) {
      const engine = getEngine();
      if (engine) engine.broadcastLocalChange(syncData.takeDelta(collected));
    }
    return true;
  }

  /** إقفال واحد لكل تاريخ: أي إقفال سابق لنفس التاريخ يُحذف (بعلامة حذف تنتشر). */
  function saveDayClosingRow(closing) {
    const dup = db.prepare('SELECT id FROM day_closings WHERE date = ? AND id != ?').all(closing.date, closing.id).map((r) => r.id);
    return T.deleteRows(db, 'day_closings', dup) + T.upsertRows(db, 'day_closings', [closing]);
  }

  function upsert(table, row) {
    if (table === 'day_closings') return mutate(() => saveDayClosingRow(row));
    return mutate(() => T.upsertRows(db, table, [row]));
  }

  function remove(table, ids) {
    return mutate(() => T.deleteRows(db, table, ids));
  }

  function replace(table, list, opts) {
    return mutate(() => T.replaceTable(db, table, Array.isArray(list) ? list : [], opts));
  }

  /** حفظ الإعدادات ثم تحديث رمز المزامنة في المحرك وبث المفاتيح التي تغيّرت. */
  function saveSettings(next) {
    const engine = getEngine();
    mutate(() => syncData.writeSettings(next));
    if (engine) engine.setCode(next && next.networkSyncCode);
    return true;
  }

  return { mutate, saveDayClosingRow, upsert, remove, replace, saveSettings };
}

module.exports = { createDataService };
