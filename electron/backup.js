/**
 * النسخ الاحتياطي التلقائي لقاعدة البيانات
 *  - نسخة يومية عند التشغيل وكل 6 ساعات إن لم تُؤخذ نسخة اليوم.
 *  - نسخة إلزامية قبل أي عملية مسح (مسح البيانات، حذف المكتب، الانضمام لشبكة، الاستيراد).
 *  - الاحتفاظ بآخر 30 نسخة فقط.
 * تستخدم db.backup() من better-sqlite3، وهي آمنة أثناء عمل القاعدة (WAL).
 */

const fs = require('fs');
const path = require('path');

const KEEP_LAST = 30;
const DAILY_CHECK_MS = 6 * 60 * 60 * 1000;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function todayPrefix() {
  return `office_cash-${stamp().slice(0, 8)}-`;
}

class BackupManager {
  /**
   * @param {import('better-sqlite3').Database} db
   * @param {string} userDataDir
   * @param {{ info: Function, error: Function }} logger
   */
  constructor(db, userDataDir, logger) {
    this.db = db;
    this.dir = path.join(userDataDir, 'backups');
    this.logger = logger;
    this.timer = null;
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  list() {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.startsWith('office_cash-') && f.endsWith('.db'))
      .sort();
  }

  prune() {
    const files = this.list();
    const excess = files.length - KEEP_LAST;
    for (let i = 0; i < excess; i++) {
      try {
        fs.unlinkSync(path.join(this.dir, files[i]));
      } catch (err) {
        this.logger.error('backup prune failed', err);
      }
    }
  }

  /**
   * @param {string} reason - سبب النسخة (daily, before-clear, before-join ...)
   * @returns {Promise<string|null>} مسار الملف أو null عند الفشل
   */
  async create(reason) {
    try {
      this.ensureDir();
      const safeReason = String(reason || 'manual').replace(/[^a-z0-9-]/gi, '');
      const file = path.join(this.dir, `office_cash-${stamp()}-${safeReason}.db`);
      await this.db.backup(file);
      this.prune();
      this.logger.info(`backup created: ${file}`);
      return file;
    } catch (err) {
      this.logger.error(`backup failed (${reason})`, err);
      return null;
    }
  }

  hasBackupToday() {
    const prefix = todayPrefix();
    return this.list().some((f) => f.startsWith(prefix));
  }

  async dailyIfNeeded() {
    if (!this.hasBackupToday()) await this.create('daily');
  }

  startSchedule() {
    this.dailyIfNeeded();
    this.timer = setInterval(() => this.dailyIfNeeded(), DAILY_CHECK_MS);
  }
}

module.exports = { BackupManager };
