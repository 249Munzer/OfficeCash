const fs = require('fs');
const Database = require('better-sqlite3');
const path = require('path');
const { app } = require('electron');
const { initSchema } = require('./schema');

// تحديد مسار حفظ قاعدة البيانات في مجلد بيانات التطبيق المحتفظ به تلقائياً
// ملاحظة: بعد إضافة productName أعلى package.json تغيّر اسم مجلد بيانات التطبيق
// من %APPDATA%\office-cash-desktop إلى %APPDATA%\OfficeCash، لذا نرحّل أي بيانات
// قائمة من المسار القديم قبل فتح القاعدة لمنع فقدان بيانات المستخدم عند الترقية.
const currentUserData = app.getPath('userData');
const legacyUserData = path.join(app.getPath('appData'), 'office-cash-desktop');
const dbPath = path.join(currentUserData, 'office_cash.db');

function migrateLegacyUserData() {
  if (currentUserData === legacyUserData) return;
  const legacyDb = path.join(legacyUserData, 'office_cash.db');
  if (!fs.existsSync(legacyDb) || fs.existsSync(dbPath)) return;
  try {
    fs.mkdirSync(currentUserData, { recursive: true });
    for (const entry of fs.readdirSync(legacyUserData)) {
      const src = path.join(legacyUserData, entry);
      const dest = path.join(currentUserData, entry);
      fs.cpSync(src, dest, { recursive: true, force: true });
    }
    console.log('تم ترحيل بيانات المستخدم من المسار القديم إلى:', currentUserData);
  } catch (err) {
    console.error('فشل ترحيل بيانات المستخدم القديمة:', err);
  }
}

migrateLegacyUserData();
const db = new Database(dbPath);

// تفعيل ميزة الأداء والسرعة العالية في SQLite
db.pragma('journal_mode = WAL');

// تهيئة الجداول فور فتح القاعدة حتى لا تعتمد أي وحدة على الترتيب الزمني
// لاستدعاء initDatabase() (كان SyncEngine يستعلم عن جدول settings قبل إنشائه).
initDatabase();

function initDatabase() {
  initSchema(db);
  console.log('✅ تم تجهيز قاعدة بيانات SQLite المحليه بنجاح في المسار:', dbPath);
}

module.exports = {
  db,
  initDatabase,
};