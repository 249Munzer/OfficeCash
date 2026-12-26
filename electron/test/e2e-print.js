/**
 * اختبار الطباعة على التطبيق الحقيقي: يفتح التقارير من الشاشات كما يفعل المستخدم، ويولّد PDF
 * بنفس محرك الطباعة، ثم يقرأ نص كل صفحة. نافذة الحفظ تُستبدل بمسار مؤقت، ولا تُفتح نافذة طباعة.
 *
 * التشغيل: node electron/test/e2e-print.js   (يتطلب `npm run build` أولاً)
 *   OFFICECASH_E2E_APP=<OfficeCash.exe>  يختبر النسخة المبنية بدل المستودع
 *   OFFICECASH_E2E_OUT=<مجلد>            يحفظ ملفات PDF للمراجعة بالعين
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require('ws');
const { pdfPages } = require('./pdf-text');

const ROOT = path.join(__dirname, '..', '..');
const PACKAGED = process.env.OFFICECASH_E2E_APP;
const OUT = process.env.OFFICECASH_E2E_OUT;
const PORT = 9300 + Math.floor(Math.random() * 500);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'officecash-print-'));
const userData = path.join(temp, 'data');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function loadTranslations() {
  const out = require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/i18n.ts')], bundle: true, format: 'cjs', platform: 'node', write: false });
  const mod = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(mod, mod.exports);
  return mod.exports.translations;
}

const results = [];
function record(id, name, pass, detail = '') {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' :: ' + detail : ''}`);
}

/** اتصال CDP بالواجهة أو بالعملية الرئيسية (--inspect) */
async function connect(port, match) {
  for (let i = 0; i < 80; i++) {
    try {
      const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(match);
      if (target) {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((r) => ws.once('open', r));
        let seq = 0;
        const pending = new Map();
        ws.on('message', (data) => {
          const msg = JSON.parse(data);
          pending.get(msg.id)?.(msg);
          pending.delete(msg.id);
        });
        const send = (method, params) => new Promise((r) => (pending.set(++seq, r), ws.send(JSON.stringify({ id: seq, method, params }))));
        const evaluate = async (expression) => {
          const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
          if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
          return result.result.value;
        };
        return { send, evaluate, close: () => ws.close() };
      }
    } catch {}
    await wait(250);
  }
  throw new Error(`no CDP target on port ${port}`);
}

const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const num = (i) => String(i).padStart(4, '0');
// البيان طويل ليلتف على أكثر من سطر: S في أوله وE في آخره يكشفان الصف المقسوم بين صفحتين
const makeEntries = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p-${i}`, date: today, time: '10:00', employeeId: 'emp-a', employeeName: 'أحمد', serviceId: 'srv-1', serviceName: 'تجديد إقامة',
    statement: `S${num(i + 1)} renewal request with a long description E${num(i + 1)}`, amount: 1000 + i, paymentMethod: 'cash', createdAt: now.toISOString(),
  }));
const makeExpenses = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `x-${i}`, date: today, time: '11:00', category: 'فواتير', statement: `X${num(i + 1)}`, amount: 1, createdAt: now.toISOString() }));

const count = (text, needle) => text.split(needle).length - 1;

/** ما يجب أن يتحقق في أي ملف مطبوع */
function check(buffer, entries, expenses) {
  const pages = pdfPages(buffer).map((p) => p.text);
  const all = pages.join('\n');
  const total = `${entries.reduce((s, e) => s + e.amount, 0)}`;
  const once = (marks) => marks.filter((m) => count(all, m) !== 1);
  const marks = entries.map((_, i) => num(i + 1));
  const withRows = pages.filter((p) => /S\d{4}/.test(p));
  return {
    pages: pages.length,
    rows: marks.filter((m) => all.includes(`S${m}`)).length,
    rowsOnce: once(marks.map((m) => `S${m}`)).length === 0 && once(expenses.map((_, i) => `X${num(i + 1)}`)).length === 0,
    splitRows: marks.filter((m) => pages.some((p) => p.includes(`S${m}`) !== p.includes(`E${m}`))).length,
    headerOnEachPage: withRows.every((p) => p.includes('#')),
    // المبلغ في صف الإجمالي يُكتب بلا فواصل، بخلاف بطاقات الملخص
    totals: entries.length ? count(all, total) : 1,
    signaturePages: pages.map((p, i) => (count(p, '............................') ? `${i + 1}x${count(p, '............................')}` : '')).filter(Boolean).join(','),
    screenText: ['Excel', 'P2P'].filter((m) => all.includes(m)),
  };
}
const complete = (c, n) => c.rows === n && c.rowsOnce && c.splitRows === 0 && c.headerOnEachPage && c.totals === 1 && c.signaturePages === `${c.pages}x2` && c.screenText.length === 0;

async function main() {
  const translations = loadTranslations();
  const env = { ...process.env, OFFICECASH_SYNC_TCP_PORT: '48588', OFFICECASH_SYNC_UDP_PORT: '48587' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_ENV;
  const args = [`--inspect=${PORT + 1}`, ...(PACKAGED ? [] : [ROOT]), `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`];
  const app = spawn(PACKAGED || require(path.join(ROOT, 'node_modules', 'electron')), args, { env, stdio: 'ignore' });
  let page;
  let node;
  try {
    node = await connect(PORT + 1, () => true);
    page = await connect(PORT, (t) => t.type === 'page' && /index\.html/.test(t.url));
    const until = async (expr, what, tries = 120) => {
      for (let i = 0; i < tries; i++) {
        if (await page.evaluate(expr).catch(() => false)) return;
        await wait(100);
      }
      throw new Error(`timeout: ${what}`);
    };
    const main_ = (body) => node.evaluate(`(async () => { const e = process.mainModule.require('electron'); const w = e.BrowserWindow.getAllWindows()[0]; ${body} })()`);
    const click = async (text, scope = 'document') => {
      const find = `[...(${scope}).querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;
      await until(`!!(${find})`, `button ${text}`);
      await page.evaluate(`(() => { const b = ${find}; b.focus(); b.click(); })()`);
    };
    const api = (s) => page.evaluate(`window.electronAPI.${s}`);

    await until('typeof window.electronAPI === "object"', 'electronAPI');
    await api(`authCreateOffice(${JSON.stringify({ officeName: 'مكتب الاختبار', adminPasswordPin: '4826', networkSyncCode: 'P2P-E2EA-CODE', currency: 'QAR', theme: 'light', language: 'ar', autoLockClosedDays: false, securityQuestions: [] })})`);

    /** يجهّز البيانات ويفتح التقرير من الشاشة المطلوبة */
    const open = async ({ entries, expenses = [], language = 'ar', theme = 'light', from = 'transactions' }) => {
      const t = translations[language];
      await api(`replaceEntries(${JSON.stringify(entries)})`);
      await api(`replaceExpenses(${JSON.stringify(expenses)})`);
      await api(`getSettings().then((s) => window.electronAPI.saveSettings({ ...s, language: '${language}', theme: '${theme}' }))`);
      if (from === 'closing') await api(`upsertRecord('dayClosings', ${JSON.stringify({ id: `close-${today}`, date: today, closingTimestamp: now.toISOString(), totalRevenue: 0 })})`);
      await page.evaluate('window.__old = true');
      await page.send('Page.reload', {});
      await until('!window.__old && !!document.querySelector("aside")', 'app shell');
      const [nav, button] = { transactions: [t.navTransactions, t.printLog], reports: [t.navReports, t.printReport], closing: [t.navDayClosing, t.printClosingReport] }[from];
      await click(nav, 'document.querySelector("aside")');
      await click(button, 'document.querySelector("main")');
      await until('!!document.querySelector(".print-paper")', 'report');
      // إعادة التحميل أثناء توليد المعاينة تُفشل الطباعة الجارية، فننتظر اكتمالها
      await until('!!document.querySelector(".print-overlay iframe")', 'preview');
      return t;
    };
    /** ما ستطبعه نافذة الطباعة الآن */
    const print = async (name) => {
      const buffer = Buffer.from(await main_(`return (await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })).toString('base64');`), 'base64');
      if (OUT) fs.writeFileSync(path.join(OUT, `${name}.pdf`), buffer);
      return buffer;
    };

    const drawings = {};
    const long = { entries: makeEntries(120), expenses: makeExpenses(5) };
    for (const [id, name, options] of [
      ['PRN-01', 'long-ar-light', { ...long }],
      ['PRN-02', 'long-ar-dark', { ...long, theme: 'dark' }],
      ['PRN-03', 'long-en-light', { ...long, language: 'en' }],
      ['PRN-04', 'long-closing', { ...long, from: 'closing' }],
      ['PRN-05', 'long-reports', { ...long, from: 'reports' }],
    ]) {
      await open(options);
      const buffer = await print(name);
      drawings[name] = pdfPages(buffer).map((p) => p.drawing).join('\n');
      const c = check(buffer, long.entries, long.expenses);
      record(id, `${name}: every row, one total, one signature, nothing from the screen`, c.pages > 1 && complete(c, 120), JSON.stringify(c));
    }

    record('PRN-14', 'dark mode prints the same white sheet as light mode', drawings['long-ar-dark'] === drawings['long-ar-light']);

    await open({ entries: makeEntries(3) });
    let c = check(await print('short-ar'), makeEntries(3), []);
    record('PRN-06', 'short report stays on one page', c.pages === 1 && complete(c, 3), JSON.stringify(c));

    await open({ entries: [] });
    c = check(await print('empty-ar'), [], []);
    record('PRN-07', 'empty report prints one page with its signature block', c.pages === 1 && complete(c, 0), JSON.stringify(c));

    // ===== المعاينة وحفظ PDF =====
    const t = await open(long);
    const frame = 'document.querySelector(".print-overlay iframe")';
    const frames = async () => main_('return w.webContents.mainFrame.framesInSubtree.map((f) => f.url);');
    let urls = [];
    for (let i = 0; i < 50 && !urls.some((u) => u.startsWith('chrome-extension://')); i++) {
      await wait(100);
      urls = await frames();
    }
    record('PRN-08', 'preview shows a PDF from memory in the built-in viewer', urls.some((u) => u.startsWith('blob:')) && urls.some((u) => u.startsWith('chrome-extension://')), urls.map((u) => u.slice(0, 30)).join(' | '));

    const saveTo = (answer) => main_(`globalThis.saveOptions = null; e.dialog.showSaveDialog = async (_w, o) => { globalThis.saveOptions = o; return ${JSON.stringify(answer)}; };`);
    const status = '.print-overlay [role="status"]';
    const target = path.join(temp, 'saved.pdf');
    await saveTo({ canceled: false, filePath: target });
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.savePdfDone)})`, 'saved message');
    c = check(fs.readFileSync(target), long.entries, long.expenses);
    const suggested = await main_('return globalThis.saveOptions.defaultPath;');
    record('PRN-09', 'saved PDF is the full report, under a name the main process chose', c.pages > 1 && complete(c, 120) && path.basename(suggested) === `OfficeCash-${today}.pdf`, `${c.pages} pages, ${path.basename(suggested)}`);

    await saveTo({ canceled: true, filePath: '' });
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.printPreviewHint)})`, 'cancel clears the message');
    record('PRN-10', 'cancelling the save dialog writes nothing', fs.readdirSync(temp).filter((f) => f.endsWith('.pdf')).length === 1);

    const closed = async () => {
      for (let i = 0; i < 20; i++) {
        if (await page.evaluate('!document.querySelector(".print-overlay")')) return true;
        await wait(100);
      }
      return false;
    };
    const press = 'for (const type of ["keyDown", "keyUp"]) w.webContents.sendInputEvent({ type, keyCode: "Escape" });';
    await main_(`w.focus(); const [x, y] = [600, 500]; for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });`);
    await until(`document.activeElement === ${frame}`, 'focus inside the viewer');
    await main_(press);
    const closedFromViewer = await closed();
    const restored = await page.evaluate(`!document.getElementById('root').inert && document.activeElement.textContent.includes(${JSON.stringify(t.printLog)})`);
    record('PRN-11', 'Escape inside the PDF viewer closes the preview and focus goes back', closedFromViewer && restored, `closed=${closedFromViewer} restored=${restored}`);
    await click(t.printLog, 'document.querySelector("main")');
    await until(`!!${frame}`, 'preview frame again');
    await main_(press);
    record('PRN-12', 'Escape on the toolbar closes the preview', await closed());

    await api('authLogout()');
    const refused = [];
    for (const call of ['reportPdf()', 'saveReportPdf()']) refused.push(await api(call).then(() => 'allowed', (err) => String(err)));
    record('PRN-13', 'no PDF without a session', refused.every((x) => /FORBIDDEN/.test(x)), refused.map((x) => x.split('\n')[0]).join(' | '));
  } catch (err) {
    record('PRN-XX', 'harness', false, String(err && err.stack));
  } finally {
    page?.close();
    node?.close();
    app.kill();
    await wait(1500);
    const logFile = path.join(userData, 'logs', 'main.log');
    const errors = (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').split('\n').filter((l) => /\[ERROR\]/.test(l));
    record('PRN-99', 'no unexpected errors in main.log', errors.length === 0, errors.slice(0, 3).join(' | '));
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {}
    const failed = results.filter((x) => !x).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main();
