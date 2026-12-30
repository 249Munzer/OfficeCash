/**
 * صلاحيات الموظف على مستوى الصف (في العملية الرئيسية).
 *
 * سابقاً كان أي موظف مسجّل يستطيع عبر IPC أن يكتب أي معاملة (لموظف آخر أو بمبلغ معدّل)،
 * وأي سجل حضور، وأي تصفية — بما في ذلك وضعها "مدفوعة" أو تغيير مبلغها. الواجهة لم تكن تعرض ذلك،
 * لكن حدود الثقة في هذا التطبيق هي العملية الرئيسية (docs/ARCHITECTURE.md).
 */

const { ForbiddenError } = require('./auth');
const { encodeRow, readBreaks } = require('./tables');

/** السند المصروف نقد خرج من الصندوق: لا يعود معلّقاً ولا يتغيّر، من أي دور وأي شاشة قديمة. */
class SettlementPaidError extends Error {
  constructor(id) {
    super(`SETTLEMENT_PAID:${id}`);
    this.code = 'SETTLEMENT_PAID';
  }
}

/**
 * يرفض أي تغيير على سند مصروف (ومنه صرفه مرة ثانية من شاشة لم تُحدَّث). المزامنة لا تمر من هنا (mergeSettlement).
 * الاستيراد يستعيد النسخة كاملة، فلا يمر من هنا أيضاً.
 */
function assertSettlementWrite(db, row) {
  const existing = row && typeof row.id === 'string' ? getRow(db, 'settlements', row.id) : null;
  if (existing?.status !== 'paid') {
    // الرقم المحفوظ يبقى كما هو؛ الجديد بصيغة voucherNoFor في src/lib/settlement.ts وليوم السند نفسه
    if (existing && existing.voucherNo === row.voucherNo) return;
    const [, day] = (typeof row.voucherNo === 'string' && /^SF-(\d{8})-\d{3,6}$/.exec(row.voucherNo)) || [];
    if (!day || day !== String(row.periodEnd).replace(/-/g, '')) throw new InvalidRowError('settlements:voucherNo');
    return;
  }
  const next = encodeRow('settlements', row);
  for (const f of Object.keys(next)) {
    // createdAt الفارغ يملؤه الحفظ بوقته
    if (f === 'updatedAt' || (f === 'createdAt' && existing.createdAt === null)) continue;
    if (next[f] !== (existing[f] ?? null)) throw new SettlementPaidError(row.id);
  }
}

/** حذف سند مصروف ثم إعادته معلّقاً هو نفس التراجع عن الصرف */
function assertSettlementsKept(db, removedIds) {
  for (const id of removedIds) if (getRow(db, 'settlements', id)?.status === 'paid') throw new SettlementPaidError(id);
}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** أكبر من خطأ جمع الكسور العشرية وأصغر بكثير من الهللة */
const SUM_ERROR = 1e-6;

/** مبلغ مالي حقيقي: رقم (لا نص يشبه الرقم)، هللة على الأقل، وبخانتين عشريتين. */
const isMoney = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0.01 && round2(v) === v;

function getRow(db, table, id) {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
}

function parseContract(raw) {
  if (!raw) return {};
  try {
    const c = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

/** نفس قواعد src/lib/settlement.ts */
function commissionRate(contract) {
  const rate = contract.commissionRate ?? 0.25;
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 0.25;
  return Math.min(1, Math.max(0, rate));
}

function eligible(contract) {
  const mode = contract.mode ?? 'percentage';
  return mode === 'percentage' || mode === 'percentage_and_salary';
}

/**
 * المعرّف الوحيد المقبول لسند النسبة التالي: نفس قاعدة unusedSettlementId في src/lib/settlement.ts.
 * الحفظ يستبدل الصف ذا المعرّف نفسه، فاختيار الموظف للمعرّف يعني استبدال سند مدفوع أو حجز سند زميله.
 */
function expectedSettlementId(db, employeeId, date, count) {
  const base = `set-${employeeId}-${date}`;
  const used = new Set(db.prepare('SELECT id FROM settlements').all().map((r) => r.id).filter((id) => typeof id === 'string'));
  let seq = count;
  for (const id of used) {
    if (id === base) seq = Math.max(seq, 1);
    else if (id.startsWith(`${base}-`) && /^\d{1,6}$/.test(id.slice(base.length + 1))) seq = Math.max(seq, Number(id.slice(base.length + 1)) + 1);
  }
  const idFor = (n) => (n === 0 ? base : `${base}-${n}`);
  while (used.has(idFor(seq))) seq += 1;
  return idFor(seq);
}

/** وقت بالصيغة التي تكتبها الواجهة (toISOString)، غير مستقبلي. */
function isPastIso(v, now) {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString() === v && ms <= now.getTime() + CLOCK_TOLERANCE_MS;
}

/**
 * النسبة تُحسب من مجموع معاملات اليوم، فنقل معاملة محفوظة إلى يوم آخر أو تغيير مبلغها بعد السند
 * يصفّي الإيراد نفسه مرتين. بقية الحقول (البيان، الملاحظات، الخدمة، طريقة الدفع) لا تدخل في النسبة فتبقى قابلة للتصحيح.
 */
function assertEntryStep(db, self, existing, row, now, deny) {
  if (!existing) {
    // معاملة حذفها المدير: إعادتها بتاريخ آخر هي نقل لها
    if (db.prepare("SELECT 1 FROM sync_tombstones WHERE tableName = 'financial_entries' AND id = ?").get(row.id)) deny('deleted');
    // المعاملة الجديدة ليوم العمل الحالي فقط؛ إضافة يوم سابق أو قادم للمدير
    if (![-CLOCK_TOLERANCE_MS, CLOCK_TOLERANCE_MS].some((ms) => row.date === localDate(new Date(now.getTime() + ms)))) deny('date');
    return;
  }
  if (row.date !== existing.date) deny('date');
  if (row.amount === existing.amount) return;
  const settled = db
    .prepare("SELECT 1 FROM settlements WHERE employeeId = ? AND type = 'daily_commission' AND periodEnd = ?")
    .get(self, existing.date);
  if (settled) deny('settled-amount');
}

const SETTLEMENT_IMMUTABLE = ['employeeId', 'employeeName', 'type', 'periodStart', 'periodEnd', 'grossRevenue', 'amount', 'commissionRate', 'voucherNo', 'createdAt', 'adminConfirmedAt', 'createdBy'];

// الفارق المسموح بين وقت الضغط في الواجهة ووقت وصول الحفظ (يغطي الضغط قبيل منتصف الليل)
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

/** YYYY-MM-DD بالتوقيت المحلي، مثل getDateStringFrom في src/lib/formatters.ts */
function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isNow(date, time, now) {
  const [y, mo, d] = String(date).split('-').map(Number);
  const [h, mi, s] = String(time).split(':').map(Number);
  return Math.abs(new Date(y, mo - 1, d, h, mi, s || 0).getTime() - now.getTime()) <= CLOCK_TOLERANCE_MS;
}

/**
 * الحضور يدخل في حساب الأجر اليومي، لذلك يسجّل الموظف اللحظة الحالية فقط:
 * دخول واحد لليوم، ثم استراحات وانصراف، دون تعديل أي وقت سبق تسجيله.
 */
function assertAttendanceStep(db, existing, row, now, deny) {
  const breaks = readBreaks(row.breaks);
  const last = breaks[breaks.length - 1];
  const onBreak = !!last && !last.end;
  if ((row.status === 'done') !== !!row.clockOut) deny('status');
  if ((row.status === 'break') !== onBreak) deny('status');

  if (!existing) {
    if (row.status !== 'working' || breaks.length > 0) deny('status');
    if (!isNow(row.date, row.clockIn, now)) deny('time');
    if (db.prepare('SELECT 1 FROM attendance WHERE employeeId = ? AND date = ?').get(row.employeeId, row.date)) deny('duplicate');
    return;
  }

  if (existing.status === 'done' || existing.clockOut) deny('finished');
  if (row.date !== existing.date || row.clockIn !== existing.clockIn) deny('immutable');
  const saved = readBreaks(existing.breaks);
  if (breaks.length < saved.length) deny('breaks');
  breaks.forEach((b, i) => {
    const before = saved[i];
    if (before && (b.start !== before.start || (before.end && b.end !== before.end))) deny('breaks');
    if (!before && !isNow(row.date, b.start, now)) deny('time');
    if (b.end && !(before && before.end) && !isNow(row.date, b.end, now)) deny('time');
  });
  if (row.clockOut && !isNow(row.date, row.clockOut, now)) deny('time');
}

/**
 * يرمي ForbiddenError إن لم يكن يحق لجلسة الموظف كتابة هذا الصف.
 * @param {import('better-sqlite3').Database} db
 * @param {{ role: string, employeeId?: string }} session
 * @param {string} table
 * @param {object} row
 * @param {Date} [now]
 */
function assertEmployeeMayWrite(db, session, table, row, now = new Date()) {
  const self = session && session.employeeId;
  const deny = (why) => {
    throw new ForbiddenError(`${table}:${why}`);
  };
  if (!self || !row || typeof row !== 'object' || typeof row.id !== 'string') deny('invalid');
  const existing = getRow(db, table, row.id);

  if (table === 'financial_entries' || table === 'attendance') {
    if (row.employeeId !== self) deny('not-own');
    if (existing && existing.employeeId !== self) deny('not-own');
    if (table === 'attendance') assertAttendanceStep(db, existing, row, now, deny);
    else assertEntryStep(db, self, existing, row, now, deny);
    return;
  }

  if (table === 'settlements') {
    if (row.employeeId !== self) deny('not-own');
    if (existing) {
      if (existing.employeeId !== self) deny('not-own');
      // التعديل الوحيد المسموح للموظف: تأكيد استلام تصفية لم تُصرف بعد
      // مقارنة صارمة بلا تحويل أنواع، للقيمة الواردة ولما سيُخزَّن منها (encodeRow يقرأ '9999abc' رقماً)
      const stored = encodeRow(table, row);
      for (const f of SETTLEMENT_IMMUTABLE) {
        const before = existing[f] ?? null;
        if ((row[f] ?? null) !== before) deny(`immutable:${f}`);
        // سند قديم بلا createdAt: التخزين يملؤه بوقت الحفظ
        if (stored[f] !== before && !(f === 'createdAt' && before === null)) deny(`immutable:${f}`);
      }
      if (row.status === existing.status && (row.employeeConfirmedAt ?? null) === (existing.employeeConfirmedAt ?? null)) return;
      if (existing.status !== 'pending' || row.status !== 'confirmed') deny('status');
      if (typeof row.employeeConfirmedAt !== 'string' || !Number.isFinite(Date.parse(row.employeeConfirmedAt))) deny('employeeConfirmedAt');
      return;
    }
    // تصفية جديدة من الموظف (إنهاء الدوام): معلّقة، بلا تأكيد استلام أو صرف، وعن إيراد لم يدخل في سند
    if (row.status !== 'pending' || !isMissing(row.adminConfirmedAt) || !isMissing(row.employeeConfirmedAt)) deny('status');
    if (row.type !== 'daily_commission' || row.periodStart !== row.periodEnd) deny('type');
    if (!isCalendarDate(row.periodEnd)) deny('date');
    const emp = getRow(db, 'employees', self);
    if (!emp) deny('employee');
    if (row.createdBy !== self) deny('createdBy');
    if (row.employeeName !== emp.name) deny('employeeName');
    if (!isPastIso(row.createdAt, now)) deny('createdAt');
    const contract = parseContract(emp.contract);
    if (!eligible(contract)) deny('not-eligible');
    if (contract.commissionFrom && row.periodEnd < contract.commissionFrom) deny('before-commission');
    const rate = commissionRate(contract);
    if (row.commissionRate !== rate) deny('commissionRate');
    if (!isMoney(row.grossRevenue)) deny('grossRevenue');
    if (!isMoney(row.amount)) deny('amount');

    let settled = 0;
    const sameDay = db
      .prepare("SELECT grossRevenue, amount FROM settlements WHERE employeeId = ? AND type = 'daily_commission' AND periodEnd = ?")
      .all(self, row.periodEnd);
    if (row.id !== expectedSettlementId(db, self, row.periodEnd, sameDay.length)) deny('id');
    for (const s of sameDay) {
      // سند إيراده نص أو فارغ أو صفر لا يُعرف ما غطّاه: عدّه صفراً يصفّي اليوم مرتين
      if (!(typeof s.grossRevenue === 'number' && s.grossRevenue > 0) || typeof s.amount !== 'number') deny('unreadable-settlement');
      settled += s.grossRevenue;
    }
    const gross = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM financial_entries WHERE employeeId = ? AND date = ?')
      .get(self, row.periodEnd).s;
    // SUM والواجهة يجمعان بترتيب مختلف، فقد يختلف التدوير عند نصف الهللة. الحد على مجموع اليوم كله فلا يتراكم.
    const remaining = (e) => round2(round2(gross + e) - round2(settled - e));
    if (row.grossRevenue > remaining(SUM_ERROR)) deny('grossRevenue');
    // تقريب المبلغ لأعلى لمن يصفّي الباقي كله (كما في buildRemainingDailySettlement)؛
    // الجزء يُقرَّب لأسفل، وإلا ربح تقسيم اليوم إلى سندات صغيرة نصف هللة من كل سند
    const commission = row.grossRevenue * rate;
    const allowed = row.grossRevenue >= remaining(-SUM_ERROR) ? round2(commission) : Math.floor(commission * 100 + SUM_ERROR) / 100;
    if (row.amount > allowed) deny('amount');
    return;
  }

  deny('table');
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** تاريخ موجود فعلاً في التقويم: `2026-11-55` يطابق الصيغة لكن JavaScript يقرؤه 25 ديسمبر. */
function isCalendarDate(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const PAYMENT_METHODS = new Set(['cash', 'card', 'transfer']);
const MAX_AMOUNT = 1000000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const ATTENDANCE_STATUSES = new Set(['working', 'break', 'done']);
const isTime = (v) => typeof v === 'string' && TIME_RE.test(v);
const isMissing = (v) => v === undefined || v === null;

class InvalidRowError extends Error {
  constructor(why) {
    super(`INVALID_ROW:${why}`);
    this.code = 'INVALID_ROW';
  }
}

/**
 * تحقق أساسي من صفوف المعاملات والمصروفات والحضور في العملية الرئيسية (نفس حدود src/lib/validation.ts).
 * الواجهة تتحقق أيضاً، لكنها ليست حدود الثقة.
 */
function validateRow(table, row) {
  if (table !== 'financial_entries' && table !== 'expenses' && table !== 'attendance') return;
  const bad = (why) => {
    throw new InvalidRowError(`${table}:${why}`);
  };
  if (!row || typeof row !== 'object') bad('object');
  if (typeof row.id !== 'string' || !row.id || row.id.length > 100) bad('id');
  if (!isCalendarDate(row.date)) bad('date');
  if (table === 'attendance') {
    if (typeof row.employeeId !== 'string' || !row.employeeId) bad('employeeId');
    if (!ATTENDANCE_STATUSES.has(row.status)) bad('status');
    if (!isTime(row.clockIn)) bad('clockIn');
    if (!isMissing(row.clockOut) && !isTime(row.clockOut)) bad('clockOut');
    if (!isMissing(row.breaks)) {
      if (!Array.isArray(row.breaks)) bad('breaks');
      for (const b of row.breaks) {
        if (!b || !isTime(b.start) || (!isMissing(b.end) && !isTime(b.end))) bad('breaks');
      }
    }
    return;
  }
  // رقم حقيقي فقط: '0x190' و true كانا يمرّان هنا ثم يُخزَّنان صفراً. كل الشاشات ترسل أرقاماً، والاستيراد لا يمر من هنا.
  if (!Number.isFinite(row.amount) || row.amount <= 0 || row.amount > MAX_AMOUNT) bad('amount');
  if (row.paymentMethod !== undefined && row.paymentMethod !== null && !PAYMENT_METHODS.has(row.paymentMethod)) bad('paymentMethod');
  if (table === 'financial_entries' && (typeof row.employeeId !== 'string' || !row.employeeId)) bad('employeeId');
}

module.exports = { assertEmployeeMayWrite, assertSettlementWrite, assertSettlementsKept, validateRow, InvalidRowError };
