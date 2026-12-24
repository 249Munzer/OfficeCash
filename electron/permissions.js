/**
 * صلاحيات الموظف على مستوى الصف (في العملية الرئيسية).
 *
 * سابقاً كان أي موظف مسجّل يستطيع عبر IPC أن يكتب أي معاملة (لموظف آخر أو بمبلغ معدّل)،
 * وأي سجل حضور، وأي تصفية — بما في ذلك وضعها "مدفوعة" أو تغيير مبلغها. الواجهة لم تكن تعرض ذلك،
 * لكن حدود الثقة في هذا التطبيق هي العملية الرئيسية (docs/ARCHITECTURE.md).
 */

const { ForbiddenError } = require('./auth');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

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

const SETTLEMENT_IMMUTABLE = ['employeeId', 'employeeName', 'type', 'periodStart', 'periodEnd', 'grossRevenue', 'amount', 'commissionRate', 'voucherNo', 'createdAt', 'adminConfirmedAt', 'createdBy'];

/**
 * يرمي ForbiddenError إن لم يكن يحق لجلسة الموظف كتابة هذا الصف.
 * @param {import('better-sqlite3').Database} db
 * @param {{ role: string, employeeId?: string }} session
 * @param {string} table
 * @param {object} row
 */
function assertEmployeeMayWrite(db, session, table, row) {
  const self = session && session.employeeId;
  const deny = (why) => {
    throw new ForbiddenError(`${table}:${why}`);
  };
  if (!self || !row || typeof row !== 'object' || typeof row.id !== 'string') deny('invalid');
  const existing = getRow(db, table, row.id);

  if (table === 'financial_entries' || table === 'attendance') {
    if (row.employeeId !== self) deny('not-own');
    if (existing && existing.employeeId !== self) deny('not-own');
    return;
  }

  if (table === 'settlements') {
    if (row.employeeId !== self) deny('not-own');
    if (existing) {
      if (existing.employeeId !== self) deny('not-own');
      // التعديل الوحيد المسموح للموظف: تأكيد استلام تصفية لم تُصرف بعد
      for (const f of SETTLEMENT_IMMUTABLE) {
        const a = existing[f] === undefined ? null : existing[f];
        const b = row[f] === undefined ? null : row[f];
        if (f === 'amount' || f === 'grossRevenue' || f === 'commissionRate') {
          if (Math.abs(Number(a || 0) - Number(b || 0)) > 0.0001) deny(`immutable:${f}`);
        } else if (a !== b) deny(`immutable:${f}`);
      }
      if (row.status === existing.status && (row.employeeConfirmedAt || null) === (existing.employeeConfirmedAt || null)) return;
      if (existing.status !== 'pending' || row.status !== 'confirmed' || !row.employeeConfirmedAt) deny('status');
      return;
    }
    // تصفية جديدة من الموظف (إنهاء الدوام): معلّقة، بلا تأكيد صرف، وبمبلغ لا يتجاوز نسبته من معاملاته
    if (row.status !== 'pending' || row.adminConfirmedAt) deny('status');
    if (row.type !== 'daily_commission' || row.periodStart !== row.periodEnd) deny('type');
    const emp = getRow(db, 'employees', self);
    if (!emp) deny('employee');
    const contract = parseContract(emp.contract);
    if (!eligible(contract)) deny('not-eligible');
    const gross = db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM financial_entries WHERE employeeId = ? AND date = ?')
      .get(self, row.periodEnd).s;
    const already = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM settlements WHERE employeeId = ? AND type = 'daily_commission' AND periodEnd = ? AND id != ?")
      .get(self, row.periodEnd, row.id).s;
    const allowed = round2(gross * commissionRate(contract)) - already;
    if (!(Number(row.amount) > 0) || Number(row.amount) > allowed + 0.01) deny('amount');
    return;
  }

  deny('table');
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAYMENT_METHODS = new Set(['cash', 'card', 'transfer']);
const MAX_AMOUNT = 1000000;

class InvalidRowError extends Error {
  constructor(why) {
    super(`INVALID_ROW:${why}`);
    this.code = 'INVALID_ROW';
  }
}

/**
 * تحقق أساسي من صفوف المعاملات والمصروفات في العملية الرئيسية (نفس حدود src/lib/validation.ts).
 * الواجهة تتحقق أيضاً، لكنها ليست حدود الثقة.
 */
function validateRow(table, row) {
  if (table !== 'financial_entries' && table !== 'expenses') return;
  const bad = (why) => {
    throw new InvalidRowError(`${table}:${why}`);
  };
  if (!row || typeof row !== 'object') bad('object');
  if (typeof row.id !== 'string' || !row.id || row.id.length > 100) bad('id');
  if (typeof row.date !== 'string' || !DATE_RE.test(row.date)) bad('date');
  const amount = typeof row.amount === 'number' ? row.amount : Number(row.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) bad('amount');
  if (row.paymentMethod !== undefined && row.paymentMethod !== null && !PAYMENT_METHODS.has(row.paymentMethod)) bad('paymentMethod');
  if (table === 'financial_entries' && (typeof row.employeeId !== 'string' || !row.employeeId)) bad('employeeId');
}

module.exports = { assertEmployeeMayWrite, validateRow, InvalidRowError };
