/**
 * سجل أخطاء بسيط يُكتب في userData/logs/main.log (مع تدوير عند تجاوز 5MB)
 * حتى يتمكن الدعم الفني من معرفة سبب أي عطل لدى العميل.
 */

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 5 * 1024 * 1024;

function createLogger(userDataDir) {
  const dir = path.join(userDataDir, 'logs');
  const file = path.join(dir, 'main.log');

  function write(level, message, err) {
    const detail = err ? ` | ${err && err.stack ? err.stack : String(err)}` : '';
    const line = `${new Date().toISOString()} [${level}] ${message}${detail}\n`;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
        fs.renameSync(file, path.join(dir, 'main.old.log'));
      }
      fs.appendFileSync(file, line);
    } catch {
      // لا نُسقط التطبيق بسبب فشل كتابة السجل
    }
    if (level === 'ERROR') console.error(line.trim());
    else console.log(line.trim());
  }

  return {
    dir,
    info: (message) => write('INFO', message),
    warn: (message, err) => write('WARN', message, err),
    error: (message, err) => write('ERROR', message, err),
  };
}

module.exports = { createLogger };
