/**
 * المصادقة والصلاحيات في العملية الرئيسية
 *
 * لماذا هنا وليس في الواجهة فقط؟
 *  الواجهة كانت تتحقق من الرمز السري ثم تكتب الجلسة بنفسها، والعملية الرئيسية تنفّذ أي أمر
 *  (مسح، استيراد، حذف مكتب) دون أن تعرف من يطلبه. الآن:
 *   - التحقق من الرمز يتم هنا، وهنا فقط تُنشأ الجلسة (الواجهة لا تستطيع كتابة جلسة).
 *   - كل معالج IPC حساس يفحص الدور قبل التنفيذ.
 *   - قبل إنشاء أي مكتب (مرحلة الإعداد) لا توجد قيود، لأنه لا يوجد ما يُحمى بعد.
 *
 * صيغ تخزين الرموز مطابقة لـ src/lib/auth/credentials.ts (يتحقق من ذلك اختبار مشترك).
 */

const crypto = require('crypto');
const { SYNC_CODE_MASK } = require('./sync-data');

const PBKDF2_ITERATIONS = 150000;
const LEGACY_APP_SALT = 'OfficeCash-2026-Secure-Salt-v1';
const HEX64_RE = /^[0-9a-f]{64}$/;
const FALLBACK_RE = /^[0-9a-f]{8,}fallback$/;

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const EMPLOYEE_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30000;
const MAX_LOCK_MS = 15 * 60000;

// مفاتيح إعدادات يحق للموظف تغييرها (تفضيلات العرض فقط)
const EMPLOYEE_SETTING_KEYS = ['theme', 'language', 'soundEffects'];

class ForbiddenError extends Error {
  constructor(action) {
    super(`FORBIDDEN:${action}`);
    this.code = 'FORBIDDEN';
  }
}

// ==================== الرموز السرية ====================

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function legacyFallbackHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16).padStart(8, '0') + 'fallback';
}

function hashCredential(input) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(String(input), Buffer.from(salt, 'hex'), PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

/** @returns {{ valid: boolean, upgradable: boolean }} */
function verifyCredential(stored, input) {
  if (!stored || typeof stored !== 'string') return { valid: false, upgradable: false };
  input = String(input);

  if (stored.startsWith('pbkdf2$')) {
    const [, iterStr, salt, hash] = stored.split('$');
    const iterations = Number(iterStr);
    if (!Number.isInteger(iterations) || iterations < 1 || !salt || !/^[0-9a-f]+$/.test(salt) || salt.length % 2 || !hash) {
      return { valid: false, upgradable: false };
    }
    const computed = crypto.pbkdf2Sync(input, Buffer.from(salt, 'hex'), iterations, 32, 'sha256').toString('hex');
    const valid = safeEqual(computed, hash);
    return { valid, upgradable: valid && iterations < PBKDF2_ITERATIONS };
  }
  if (stored.startsWith('sha256$')) {
    const [prefix, salt, hash] = stored.split('$');
    if (prefix !== 'sha256' || !salt || !hash) return { valid: false, upgradable: false };
    return { valid: safeEqual(sha256Hex(salt + input), hash), upgradable: true };
  }
  if (HEX64_RE.test(stored)) return { valid: safeEqual(sha256Hex(input + LEGACY_APP_SALT), stored), upgradable: true };
  if (FALLBACK_RE.test(stored)) return { valid: legacyFallbackHash(input + LEGACY_APP_SALT) === stored, upgradable: true };
  return { valid: safeEqual(stored, input), upgradable: true };
}

function normalizeAnswer(answer) {
  return String(answer || '').trim().toLowerCase();
}

/** نفس قواعد isValidSetupPin في src/lib/auth/registration.ts */
function isValidSetupPin(pin) {
  if (typeof pin !== 'string' || !/^\d+$/.test(pin)) return false;
  if (pin.length < 4 || pin.length > 8) return false;
  if (/^(\d)\1+$/.test(pin)) return false;
  return !('0123456789'.includes(pin) || '9876543210'.includes(pin));
}

// ==================== حد المحاولات ====================

function lockMsFor(failures) {
  return failures < MAX_FREE_ATTEMPTS ? 0 : Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (failures - MAX_FREE_ATTEMPTS));
}

/**
 * العدّاد يُحفظ في إعدادات هذا الجهاز (authThrottle) فلا تلغيه إعادة التشغيل.
 * أثناء التشغيل تُقاس المدة بساعة لا يغيّرها المستخدم (unlockAt)، ووقت الجهاز (lockedUntil)
 * يُستعمل عند التشغيل فقط ومحدود بمدة القفل، فرجوع ساعة الجهاز لا يطيل القفل.
 */
class Throttle {
  constructor(db, { wallNow = Date.now, now = () => performance.now() } = {}) {
    this.db = db;
    this.wallNow = wallNow;
    this.now = now;
    this.entries = null;
  }

  /** عند أول محاولة: الجداول لا تكون جاهزة وقت الإنشاء. القيم التالفة تُهمل. */
  load() {
    if (this.entries) return this.entries;
    this.entries = new Map();
    let saved;
    try {
      saved = JSON.parse(this.db.prepare("SELECT value FROM settings WHERE key = 'authThrottle'").get()?.value ?? '{}');
    } catch {}
    for (const [key, e] of Object.entries(saved ?? {})) {
      if (!e || !Number.isInteger(e.failures) || e.failures < 1 || !Number.isFinite(e.lockedUntil)) continue;
      const lockMs = Math.min(lockMsFor(e.failures), Math.max(0, e.lockedUntil - this.wallNow()));
      this.entries.set(key, this.entry(e.failures, lockMs));
    }
    // يثبّت المدة المصحّحة: وإلا بدأت من جديد مع كل تشغيل ما دامت ساعة الجهاز متأخرة
    if (this.entries.size) this.save();
    return this.entries;
  }

  entry(failures, lockMs) {
    return { failures, lockedUntil: this.wallNow() + lockMs, unlockAt: this.now() + lockMs };
  }

  save() {
    const rows = [...this.entries].map(([key, { failures, lockedUntil }]) => [key, { failures, lockedUntil }]);
    this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('authThrottle', ?)").run(JSON.stringify(Object.fromEntries(rows)));
  }

  remaining(key) {
    const e = this.load().get(key);
    return e ? Math.max(0, Math.ceil(e.unlockAt - this.now())) : 0;
  }

  failure(key) {
    const failures = (this.load().get(key)?.failures ?? 0) + 1;
    const lockMs = lockMsFor(failures);
    this.entries.set(key, this.entry(failures, lockMs));
    this.save();
    return lockMs;
  }

  success(key) {
    if (this.load().delete(key)) this.save();
  }
}

// ==================== الجلسات والصلاحيات ====================

class AuthGate {
  /**
   * @param {Object} deps
   * @param {import('better-sqlite3').Database} deps.db
   * @param {() => object} deps.readSettings
   */
  constructor({ db, readSettings }) {
    this.db = db;
    this.readSettings = readSettings;
    this.throttle = new Throttle(db);
  }

  officeExists() {
    const s = this.readSettings();
    return !!(s && s.adminPasswordPin);
  }

  /** الجلسة الحالية إن كانت صالحة (موجودة، غير منتهية، وللمكتب الحالي). */
  current() {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('authSession');
    if (!row) return null;
    let session;
    try {
      session = JSON.parse(row.value);
    } catch {
      return null;
    }
    if (!session || (session.role !== 'admin' && session.role !== 'employee')) return null;
    const ttl = session.role === 'admin' ? ADMIN_SESSION_TTL_MS : EMPLOYEE_SESSION_TTL_MS;
    if (!(Date.now() <= new Date(session.loginTime).getTime() + ttl)) return null;
    const settings = this.readSettings();
    if (!settings.officeName || session.officeName !== settings.officeName) return null;
    if (session.role === 'employee') {
      const emp = this.db.prepare('SELECT isActive FROM employees WHERE id = ?').get(session.employeeId);
      if (!emp || !emp.isActive) return null;
    }
    return session;
  }

  startSession(role, extra = {}) {
    const session = {
      role,
      officeName: this.readSettings().officeName || '',
      employeeId: extra.employeeId,
      employeeName: extra.employeeName,
      loginTime: new Date().toISOString(),
    };
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('authSession', JSON.stringify(session));
    return session;
  }

  /**
   * المدير يسلّم الجهاز لموظف: تنتهي جلسة المدير وتبدأ جلسة الموظف بلا رمزه.
   * الرجوع إلى لوحة المدير يحتاج رمز المدير من جديد.
   */
  switchToEmployee(employeeId) {
    if (!this.isAdmin()) throw new ForbiddenError('switchToEmployee');
    const emp = typeof employeeId === 'string' ? this.db.prepare('SELECT id, name, isActive FROM employees WHERE id = ?').get(employeeId) : null;
    if (!emp || !emp.isActive) return { ok: false, lockedMs: 0 };
    return { ok: true, session: this.startSession('employee', { employeeId: emp.id, employeeName: emp.name }) };
  }

  /** حالة المزامنة كما تُرسل للواجهة: الرمز الحقيقي للمدير فقط (أو قبل إنشاء المكتب). */
  maskSyncState(state) {
    if (!state.code || !this.officeExists() || this.isAdmin()) return state;
    return { ...state, code: SYNC_CODE_MASK };
  }

  endSession() {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run('authSession');
  }

  isAdmin() {
    const s = this.current();
    return !!s && s.role === 'admin';
  }

  /** مسموح: مرحلة الإعداد (لا يوجد مكتب) أو مدير مسجّل. */
  requireAdmin(action) {
    if (!this.officeExists()) return;
    if (!this.isAdmin()) throw new ForbiddenError(action);
  }

  /** مسموح: مرحلة الإعداد أو أي جلسة صالحة (مدير أو موظف). */
  requireSession(action) {
    if (!this.officeExists()) return;
    if (!this.current()) throw new ForbiddenError(action);
  }

  /**
   * محاولة مقيّدة بحد المحاولات.
   * @returns {{ ok: boolean, lockedMs: number }}
   */
  attempt(key, fn) {
    const remaining = this.throttle.remaining(key);
    if (remaining > 0) return { ok: false, lockedMs: remaining };
    const ok = !!fn();
    if (ok) {
      this.throttle.success(key);
      return { ok: true, lockedMs: 0 };
    }
    return { ok: false, lockedMs: this.throttle.failure(key) };
  }

  /** دمج إعدادات أرسلها موظف: يُقبل منه فقط تغيير تفضيلات العرض. */
  filterEmployeeSettings(incoming) {
    const current = this.readSettings();
    const next = { ...current };
    for (const k of EMPLOYEE_SETTING_KEYS) {
      if (incoming && Object.prototype.hasOwnProperty.call(incoming, k)) next[k] = incoming[k];
    }
    return next;
  }
}

module.exports = {
  AuthGate,
  Throttle,
  ForbiddenError,
  hashCredential,
  verifyCredential,
  normalizeAnswer,
  isValidSetupPin,
  PBKDF2_ITERATIONS,
};
