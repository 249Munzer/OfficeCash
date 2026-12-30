/**
 * بيانات المزامنة: قراءة/كتابة الإعدادات واللقطات (أخذ، دمج، تبنّي، لقطات تفاضلية).
 * منفصلة عن main.js حتى تُختبر بقاعدة SQLite في الذاكرة دون Electron.
 *
 * الإعدادات تُدمج لكل مفتاح على حدة (settingsMeta: مفتاح -> طابع آخر تعديل):
 *  سابقاً كان كائن الإعدادات يُستبدل كاملاً بالأحدث، فجهاز غير متصل يغيّر المظهر فقط
 *  كان يعيد رمز المدير القديم (وكل الإعدادات القديمة) لكل أجهزة المكتب عند عودته.
 */

const T = require('./tables');
const { createDigest } = require('./sync-digest');

// مفاتيح محلية لا تُعرض للواجهة ولا تُرسل عبر المزامنة
const HIDDEN_KEYS = ['authSession', 'machineId', 'settingsUpdatedAt', 'settingsMeta', 'authThrottle'];
// تفضيلات عرض خاصة بكل جهاز: تظهر للواجهة لكنها لا تُفرض على بقية الأجهزة
// (كان تغيير موظف للغة أو المظهر على جهازه يغيّرها لكل أجهزة المكتب)
const DEVICE_KEYS = ['theme', 'language', 'soundEffects'];
// للتوافق مع الاستيراد القديم في main.js
const LOCAL_SETTING_KEYS = HIDDEN_KEYS;
const PRESERVED_ON_SAVE = ['authSession', 'machineId'];

/** ما يراه غير المدير بدل رمز المزامنة الحقيقي (الرمز يكفي لنسخ كل بيانات المكتب عبر الشبكة). */
const SYNC_CODE_MASK = 'P2P-****-****';

function isSyncedKey(k) {
  return !HIDDEN_KEYS.includes(k) && !DEVICE_KEYS.includes(k);
}

function json(v) {
  return v === undefined ? 'undefined' : JSON.stringify(v);
}

function createSyncData(db) {
  const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const putStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  const delStmt = db.prepare('DELETE FROM settings WHERE key = ?');

  function rawGet(key) {
    const row = getStmt.get(key);
    return row ? row.value : undefined;
  }

  function readAllValues() {
    const out = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) {
      if (HIDDEN_KEYS.includes(r.key)) continue;
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        out[r.key] = r.value;
      }
    }
    return out;
  }

  function readSettings() {
    return readAllValues();
  }

  /** الإعدادات كما تُرسل للواجهة: رمز المزامنة مخفي ما لم يكن المستدعي مديراً (أو لا يوجد مكتب بعد). */
  function readSettingsForRenderer({ reveal }) {
    const s = readAllValues();
    if (!reveal && s.networkSyncCode) s.networkSyncCode = SYNC_CODE_MASK;
    return s;
  }

  function getSettingsUpdatedAt() {
    return rawGet('settingsUpdatedAt') || '';
  }

  function readMeta() {
    const raw = rawGet('settingsMeta');
    if (raw) {
      try {
        const m = JSON.parse(raw);
        if (m && typeof m === 'object') return m;
      } catch {}
    }
    // قاعدة قديمة بلا طوابع لكل مفتاح: كل مفتاح يأخذ طابع الإعدادات العام
    const legacy = getSettingsUpdatedAt();
    const meta = {};
    for (const k of Object.keys(readAllValues())) if (isSyncedKey(k)) meta[k] = legacy;
    return meta;
  }

  function writeMeta(meta) {
    putStmt.run('settingsMeta', JSON.stringify(meta));
    let max = '';
    for (const v of Object.values(meta)) if (typeof v === 'string' && v > max) max = v;
    if (max) putStmt.run('settingsUpdatedAt', max);
  }

  function setValue(k, v) {
    if (v === undefined) delStmt.run(k);
    else putStmt.run(k, JSON.stringify(v));
  }

  /**
   * حفظ الإعدادات محلياً (استبدال كامل كما كان)، مع طابع جديد للمفاتيح التي تغيّرت فقط.
   * @returns {number} عدد المفاتيح المتزامنة التي تغيّرت
   */
  function writeSettings(next) {
    next = next && typeof next === 'object' ? next : {};
    const current = readAllValues();
    const meta = readMeta();
    let stamp = null;
    let changed = 0;
    const keys = new Set([...Object.keys(current), ...Object.keys(next)]);
    for (const k of keys) {
      if (HIDDEN_KEYS.includes(k)) continue;
      const nv = Object.prototype.hasOwnProperty.call(next, k) ? next[k] : undefined;
      if (json(nv) === json(current[k])) continue;
      setValue(k, nv);
      if (isSyncedKey(k)) {
        if (!stamp) stamp = T.stampFor(db);
        meta[k] = stamp;
        changed++;
      }
    }
    if (changed) {
      writeMeta(meta);
      T.noteSettings(db);
    } else if (!rawGet('settingsMeta')) {
      writeMeta(meta);
    }
    return changed;
  }

  function settingsBlock() {
    const meta = readMeta();
    return {
      // تفضيلات الجهاز تُرسل أيضاً للتوافق مع الإصدارات السابقة؛ الإصدار الحالي يتجاهلها عند الدمج
      settings: readAllValues(),
      settingsMeta: meta,
      settingsUpdatedAt: getSettingsUpdatedAt(),
    };
  }

  function takeSnapshot() {
    return { ...T.takeTablesSnapshot(db), ...settingsBlock() };
  }

  /** لقطة تفاضلية بما تغيّر في عملية محلية واحدة فقط. */
  function takeDelta(collected) {
    const delta = T.takeTablesDelta(db, collected);
    if (collected && collected.settings) Object.assign(delta, settingsBlock());
    return delta;
  }

  /** دمج إعدادات واردة لكل مفتاح: الأحدث يفوز، والتعادل يُكسر بشكل حتمي. */
  function mergeSettings(snap) {
    if (!snap || !snap.settings || typeof snap.settings !== 'object') return 0;
    const inMeta = snap.settingsMeta && typeof snap.settingsMeta === 'object' ? snap.settingsMeta : null;
    const inLegacy = typeof snap.settingsUpdatedAt === 'string' ? snap.settingsUpdatedAt : '';
    const current = readAllValues();
    const meta = readMeta();
    let changes = 0;
    const keys = new Set([...Object.keys(snap.settings), ...(inMeta ? Object.keys(inMeta) : [])]);
    for (const k of keys) {
      if (!isSyncedKey(k)) continue;
      const inTime = inMeta ? (typeof inMeta[k] === 'string' ? inMeta[k] : '') : inLegacy;
      if (!inTime) continue;
      T.observeStamp(db, inTime);
      const localTime = typeof meta[k] === 'string' ? meta[k] : '';
      const inVal = Object.prototype.hasOwnProperty.call(snap.settings, k) ? snap.settings[k] : undefined;
      const differs = json(inVal) !== json(current[k]);
      const wins = inTime > localTime || (inTime === localTime && differs && json(inVal) > json(current[k]));
      if (!wins) continue;
      meta[k] = inTime;
      if (differs) {
        setValue(k, inVal);
        changes++;
      }
    }
    if (changes || !rawGet('settingsMeta')) writeMeta(meta);
    return changes;
  }

  /** دمج لقطة من جهاز آخر (كاملة أو تفاضلية). */
  function mergeSnapshot(snap) {
    return mergeSnapshotWithDelta(snap).changes;
  }

  /** دمج مع إرجاع ما تغيّر فعلاً كلقطة تفاضلية (ليُمرَّر للأقران بدل إعادة بث اللقطة الكاملة). */
  function mergeSnapshotWithDelta(snap) {
    let changes = 0;
    T.beginCollect(db);
    let collected;
    try {
      db.transaction(() => {
        changes += T.mergeTablesSnapshot(db, snap);
        const s = mergeSettings(snap);
        if (s) T.noteSettings(db);
        changes += s;
      })();
    } finally {
      collected = T.endCollect(db);
    }
    return { changes, delta: changes ? takeDelta(collected) : null };
  }

  /** تبنّي لقطة المكتب المضيف بالكامل عند الانضمام (مع الإبقاء على تفضيلات عرض هذا الجهاز). */
  function adoptSnapshot(snap) {
    db.transaction(() => {
      T.adoptTablesSnapshot(db, snap);
      if (snap && snap.settings && typeof snap.settings === 'object') {
        const current = readAllValues();
        for (const k of Object.keys(current)) if (isSyncedKey(k)) delStmt.run(k);
        const inMeta = snap.settingsMeta && typeof snap.settingsMeta === 'object' ? snap.settingsMeta : null;
        const legacy = snap.settingsUpdatedAt || T.nowIso();
        const meta = {};
        for (const [k, v] of Object.entries(snap.settings)) {
          if (HIDDEN_KEYS.includes(k)) continue;
          if (DEVICE_KEYS.includes(k)) {
            if (current[k] === undefined) setValue(k, v);
            continue;
          }
          setValue(k, v);
          meta[k] = inMeta && typeof inMeta[k] === 'string' ? inMeta[k] : legacy;
          T.observeStamp(db, meta[k]);
        }
        writeMeta(meta);
      }
    })();
  }

  /** للبصمات: [مفتاح، قيمة+طابع] للمفاتيح المتزامنة فقط (تفضيلات الجهاز لا تُقارن). */
  function settingsEntries() {
    const values = readAllValues();
    const meta = readMeta();
    const keys = new Set([...Object.keys(values), ...Object.keys(meta)]);
    const out = [];
    for (const k of [...keys].sort()) {
      if (!isSyncedKey(k)) continue;
      out.push([k, `${typeof meta[k] === 'string' ? meta[k] : ''}\u0000${json(values[k])}`]);
    }
    return out;
  }

  const digest = createDigest(db, { settingsEntries, settingsBlock });

  return {
    digest,
    readSettings,
    readSettingsForRenderer,
    writeSettings,
    getSettingsUpdatedAt,
    takeSnapshot,
    takeDelta,
    mergeSnapshot,
    mergeSnapshotWithDelta,
    adoptSnapshot,
  };
}

module.exports = { createSyncData, LOCAL_SETTING_KEYS, PRESERVED_ON_SAVE, HIDDEN_KEYS, DEVICE_KEYS, SYNC_CODE_MASK };
