/**
 * بصمات المزامنة (anti-entropy): بدلاً من أن يرسل كل جهاز قاعدته كاملة لكل قرين عند الاتصال،
 * يتبادل الطرفان بصمة صغيرة لكل مجموعة بيانات، ثم بصمات "دلاء" للمجموعات المختلفة فقط،
 * ثم صفوف الدلاء المختلفة فقط.
 *
 * - المجموعات: كل جدول، وعلامات الحذف، والإعدادات المتزامنة.
 * - بصمة الصف = SHA-1 لكل حقوله (مع updatedAt)، فأي اختلاف في المحتوى يظهر حتى مع تساوي الطابع.
 * - بصمة الدلو/المجموعة = XOR لبصمات صفوفها (لا تعتمد على الترتيب، وتُطوى لأي عدد دلاء دون إعادة حساب).
 * - الدلو = FNV-1a(id) mod B؛ B قوة للعدد 2 يختارها المرسل حسب حجم المجموعة.
 * - ذاكرة مؤقتة مفتاحها total_changes() لاتصال SQLite: كل الكتابات تمر عبر نفس الاتصال،
 *   فلا يُعاد الحساب ما لم تتغير البيانات (التراجع عن معاملة يبطل الذاكرة أكثر من اللازم فقط، لا أقل).
 */

const crypto = require('crypto');
const T = require('./tables');

const SETTINGS = '$settings';
const TOMBSTONES = '$tombstones';
const BUCKET_HEX = 10; // 40 بت لكل دلو: احتمال تصادم مهمل لغرض مقارنة نسختين
const MIN_BUCKETS = 16;
const MAX_BUCKETS = 4096;
const ROWS_PER_BUCKET = 8;
const KEY_HEX = 14; // مفتاح مختصر لكل صف: 8 (FNV للمعرّف) + 6 (بصمة المحتوى)
const MAX_KEYS = 200000;

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function sha1(str) {
  return crypto.createHash('sha1').update(str).digest();
}

function xorInto(acc, buf) {
  for (let i = 0; i < acc.length; i++) acc[i] ^= buf[i];
}

function bucketCountFor(n) {
  let b = MIN_BUCKETS;
  while (b < MAX_BUCKETS && b * ROWS_PER_BUCKET < n) b *= 2;
  return b;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ settingsEntries: () => Array<[string, string]>, settingsBlock: () => object }} settings
 *   settingsEntries: [مفتاح، تمثيل ثابت للقيمة والطابع] للمفاتيح المتزامنة فقط
 */
function createDigest(db, settings) {
  const versionStmt = db.prepare('SELECT total_changes() AS n');
  let cache = null; // { version, colls: Map<name, { entries: Array<{id, b, h}>, root, count }> }

  function version() {
    return versionStmt.get().n;
  }

  function buildCollection(items) {
    const root = Buffer.alloc(20);
    const entries = [];
    for (const [id, content] of items) {
      const h = sha1(content);
      xorInto(root, h);
      entries.push({ id, b: fnv1a(id), h });
    }
    return { entries, root: root.toString('hex').slice(0, 24), count: entries.length };
  }

  function collections() {
    const v = version();
    if (cache && cache.version === v) return cache.colls;
    const colls = new Map();
    for (const table of T.TABLE_NAMES) {
      const fields = T.TABLES[table].fields;
      const rows = db.prepare(`SELECT ${fields.join(', ')} FROM ${table}`).all();
      colls.set(
        table,
        buildCollection(rows.map((r) => [r.id, JSON.stringify(fields.map((f) => (r[f] === undefined ? null : r[f])))]))
      );
    }
    const tombs = db.prepare('SELECT tableName, id, deletedAt FROM sync_tombstones').all();
    colls.set(TOMBSTONES, buildCollection(tombs.map((t) => [`${t.tableName}\u0000${t.id}`, t.deletedAt || ''])));
    colls.set(SETTINGS, buildCollection(settings.settingsEntries()));
    // قراءة الإعدادات قد تكتب settingsMeta لأول مرة في قاعدة قديمة: نثبّت الإصدار بعد البناء
    cache = { version: version(), colls };
    return colls;
  }

  /** بصمة الجذر: { مجموعة: [عدد، بصمة] } — أقل من 1KB مهما كان حجم القاعدة. */
  function root() {
    const out = {};
    for (const [name, c] of collections()) out[name] = [c.count, c.root];
    return out;
  }

  /** المجموعات التي تختلف بين بصمتنا وبصمة القرين. */
  function differingCollections(peerRoot) {
    const mine = root();
    const names = new Set([...Object.keys(mine), ...Object.keys(peerRoot || {})]);
    const out = [];
    for (const name of names) {
      if (name !== SETTINGS && name !== TOMBSTONES && !T.TABLES[name]) continue;
      const a = mine[name] || [0, ''];
      const b = (peerRoot && peerRoot[name]) || [0, ''];
      if (!Array.isArray(b) || a[0] !== b[0] || a[1] !== b[1]) out.push(name);
    }
    return out;
  }

  function bucketHashes(c, B) {
    const accs = Array.from({ length: B }, () => Buffer.alloc(20));
    for (const e of c.entries) xorInto(accs[e.b % B], e.h);
    return accs.map((a) => a.toString('hex').slice(0, BUCKET_HEX)).join('');
  }

  /** بصمات الدلاء لمجموعات محددة: { مجموعة: { B, h: سلسلة سداسية بطول B×10 } } */
  function buckets(names) {
    const colls = collections();
    const out = {};
    for (const name of names) {
      const c = colls.get(name);
      if (!c) continue;
      const B = name === SETTINGS ? 1 : bucketCountFor(c.count);
      out[name] = { B, h: bucketHashes(c, B) };
    }
    return out;
  }

  function differingBuckets(c, spec) {
    if (!spec || typeof spec.h !== 'string') return null;
    const B = Number(spec.B);
    if (!Number.isInteger(B) || B < 1 || B > MAX_BUCKETS || spec.h.length !== B * BUCKET_HEX) return null;
    const mine = bucketHashes(c, B);
    const diff = new Set();
    for (let i = 0; i < B; i++) {
      const s = i * BUCKET_HEX;
      if (mine.slice(s, s + BUCKET_HEX) !== spec.h.slice(s, s + BUCKET_HEX)) diff.add(i);
    }
    return { B, diff };
  }

  function keyOf(e) {
    return e.b.toString(16).padStart(8, '0') + e.h.toString('hex').slice(0, 6);
  }

  /**
   * مفاتيح مختصرة لصفوفنا في الدلاء المختلفة عن دلاء القرين (14 حرفاً لكل صف بدل الصف كاملاً).
   * القرين يقارنها بصفوفه ويرسل فقط ما ليس عندنا أو يختلف عنه.
   */
  function keysForPeerBuckets(peerBuckets) {
    const colls = collections();
    const out = {};
    let any = false;
    for (const [name, spec] of Object.entries(peerBuckets || {})) {
      const c = colls.get(name);
      if (!c) continue;
      const d = differingBuckets(c, spec);
      if (!d || d.diff.size === 0) continue;
      const k = c.entries.filter((e) => d.diff.has(e.b % d.B)).map(keyOf).join('');
      out[name] = { B: d.B, idx: [...d.diff], k };
      any = true;
    }
    return any ? out : null;
  }

  /** صفوفنا في الدلاء المذكورة التي لا يملكها القرين بنفس المحتوى. */
  function rowsForPeerKeys(peerKeys) {
    const colls = collections();
    const pick = {};
    for (const [name, spec] of Object.entries(peerKeys || {})) {
      const c = colls.get(name);
      if (!c || !spec || typeof spec.k !== 'string' || !Array.isArray(spec.idx)) continue;
      const B = Number(spec.B);
      if (!Number.isInteger(B) || B < 1 || B > MAX_BUCKETS) continue;
      if (spec.k.length % KEY_HEX !== 0 || spec.k.length / KEY_HEX > MAX_KEYS || spec.idx.length > B) continue;
      const idx = new Set(spec.idx.filter((i) => Number.isInteger(i) && i >= 0 && i < B));
      const theirs = new Set();
      for (let i = 0; i < spec.k.length; i += KEY_HEX) theirs.add(spec.k.slice(i, i + KEY_HEX));
      const ids = c.entries.filter((e) => idx.has(e.b % B) && !theirs.has(keyOf(e))).map((e) => e.id);
      if (ids.length) pick[name] = ids;
    }
    return dataFor(pick);
  }

  /** لقطة جزئية بالمعرّفات المحددة لكل مجموعة (الإعدادات تُرسل كاملة إن اختلف أي مفتاح). */
  function dataFor(pick) {
    const data = { tables: {}, tombstones: [] };
    let any = false;
    for (const [name, ids] of Object.entries(pick)) {
      if (name === SETTINGS) {
        Object.assign(data, settings.settingsBlock());
        any = true;
      } else if (name === TOMBSTONES) {
        const get = db.prepare('SELECT tableName, id, deletedAt FROM sync_tombstones WHERE tableName = ? AND id = ?');
        for (const key of ids) {
          const [tableName, id] = key.split('\u0000');
          const t = get.get(tableName, id);
          if (t) data.tombstones.push(t);
        }
        any = any || data.tombstones.length > 0;
      } else if (T.TABLES[name]) {
        const fields = T.TABLES[name].fields;
        const get = db.prepare(`SELECT ${fields.join(', ')} FROM ${name} WHERE id = ?`);
        const rows = [];
        for (const id of ids) {
          const r = get.get(id);
          if (r) rows.push(r);
        }
        if (rows.length) {
          data.tables[name] = rows;
          any = true;
        }
      }
    }
    return any ? data : null;
  }

  /**
   * لقطة جزئية بصفوفنا في الدلاء التي تختلف عن دلاء القرين.
   * @returns {object|null} بصيغة اللقطة الجزئية المعتادة، أو null إذا لا يوجد فرق
   */
  function rowsForPeerBuckets(peerBuckets) {
    const colls = collections();
    const pick = {};
    for (const [name, spec] of Object.entries(peerBuckets || {})) {
      const c = colls.get(name);
      if (!c) continue;
      const d = differingBuckets(c, spec);
      if (!d || d.diff.size === 0) continue;
      pick[name] = c.entries.filter((e) => d.diff.has(e.b % d.B)).map((e) => e.id);
    }
    return dataFor(pick);
  }

  return { root, differingCollections, buckets, keysForPeerBuckets, rowsForPeerKeys, rowsForPeerBuckets };
}

module.exports = { createDigest, bucketCountFor, fnv1a, SETTINGS, TOMBSTONES };
