/**
 * اختبار الطباعة على التطبيق الحقيقي: يفتح التقارير من الشاشات كما يفعل المستخدم، ويولّد PDF
 * بنفس محرك الطباعة، ثم يقرأ نص كل صفحة. نافذة الحفظ تُستبدل بمسار مؤقت، ولا تُفتح نافذة طباعة.
 *
 * التشغيل: node electron/test/e2e-print.js   (يتطلب `npm run build` أولاً)
 *   OFFICECASH_E2E_APP=<OfficeCash.exe>  يختبر النسخة المبنية بدل المستودع
 *   OFFICECASH_E2E_OUT=<مجلد>            يحفظ ملفات PDF وصور المعاينة للمراجعة بالعين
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

function loadSource(file) {
  const out = require('esbuild').buildSync({ entryPoints: [path.join(ROOT, file)], bundle: true, format: 'cjs', platform: 'node', write: false });
  const mod = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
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
const daysAgo = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).toLocaleDateString('en-CA');
const today = daysAgo(0);
const num = (i) => String(i).padStart(4, '0');
// البيان طويل ليلتف على أكثر من سطر: S في أوله وE في آخره يكشفان الصف المقسوم بين صفحتين
const makeEntries = (n, days = 1) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p-${i}`, date: daysAgo(i % days), time: '10:00', employeeId: 'emp-a', employeeName: 'أحمد', serviceId: 'srv-1', serviceName: 'تجديد إقامة',
    statement: `S${num(i + 1)} renewal request with a long description E${num(i + 1)}`, amount: 1000 + i, paymentMethod: 'cash', createdAt: now.toISOString(),
  }));
const makeExpenses = (n, days = 1) =>
  Array.from({ length: n }, (_, i) => ({ id: `x-${i}`, date: daysAgo(i % days), time: '11:00', category: 'فواتير', statement: `X${num(i + 1)}`, amount: 1500, createdAt: now.toISOString() }));

const count = (text, needle) => text.split(needle).length - 1;

const MM = 72 / 25.4;
const MARGIN = 12 * MM;

/** أسطر الصفحة كما تُرى: الحروف على الارتفاع نفسه، من اليسار إلى اليمين */
function visualLines(glyphs) {
  const lines = new Map();
  for (const g of glyphs) {
    const key = [...lines.keys()].find((y) => Math.abs(y - g.y) < 1) ?? g.y;
    lines.set(key, [...(lines.get(key) ?? []), g]);
  }
  return [...lines].sort(([a], [b]) => a - b).map(([y, line]) => ({ y, glyphs: line.sort((a, b) => a.x - b.x), text: line.map((g) => g.char).join('') }));
}

/** السطر كما يُقرأ، بلا مسافات. العربي من اليمين، وحروفه تأتي بأشكالها المتصلة فنعيدها إلى أصلها */
function read(line, language) {
  const flip = (s) => [...s].reverse().join('');
  return (language === 'en' ? line.text : flip(line.text).replace(/[\d.,-]*\d|[A-Za-z]+/g, flip)).normalize('NFKC').replace(/\s/g, '');
}

/** الصفحة على الورقة: رقمها في الهامش السفلي، ولا شيء خارج عرض A4 */
function layout({ glyphs }, index, count, language) {
  const bottom = 297 * MM - MARGIN;
  const lines = visualLines(glyphs);
  const footer = lines.filter((l) => l.y > bottom);
  const body = lines.filter((l) => l.y <= bottom);
  return {
    numbered: footer.length === 1 && read(footer[0], language) === (language === 'en' ? `Page${index + 1}of${count}` : `صفحة${index + 1}من${count}`),
    clear: footer.length === 1 && footer[0].y - Math.max(...body.map((l) => l.y)) > 12,
    inside: glyphs.every((g) => g.x >= MARGIN - 1 && g.x <= 210 * MM - MARGIN + 1),
    text: body.map((l) => l.text),
  };
}

/** ما يجب أن يتحقق في أي ملف مطبوع */
function check(buffer, entries, expenses, { language = 'ar', dates = 0, cards = 4 } = {}) {
  const read = pdfPages(buffer);
  const pages = read.map((p) => p.text);
  const all = pages.join('\n');
  const total = `${entries.reduce((s, e) => s + e.amount, 0).toLocaleString('en-US')} QAR`;
  const sheets = read.map((p, i) => layout(p, i, read.length, language));
  const lines = sheets.flatMap((s) => s.text);
  // البطاقات، ثم مبلغ لكل حركة، والإجمالي. عمود خرج عن الورقة ينقص العدد
  const amounts = lines.reduce((sum, l) => sum + count(l, 'QAR'), 0);
  const wholeAmounts = lines.reduce((sum, l) => sum + (l.match(/\d,\d{3}(\.\d+)? QAR|(?<![\d,.])\d{1,3}(\.\d+)? QAR/g) ?? []).length, 0);
  const once = (marks) => marks.filter((m) => count(all, m) !== 1);
  const marks = entries.map((_, i) => num(i + 1));
  const withRows = pages.filter((p) => /S\d{4}/.test(p));
  return {
    pages: pages.length,
    rows: marks.filter((m) => all.includes(`S${m}`)).length,
    rowsOnce: once(marks.map((m) => `S${m}`)).length === 0 && once(expenses.map((_, i) => `X${num(i + 1)}`)).length === 0,
    splitRows: marks.filter((m) => pages.some((p) => p.includes(`S${m}`) !== p.includes(`E${m}`))).length,
    headerOnEachPage: withRows.every((p) => p.includes('#')),
    // صف الإجمالي مرة واحدة، غير بطاقات الملخص: الإجمالي والنقد، والصافي إن لم توجد مصروفات
    totals: entries.length ? lines.reduce((sum, l) => sum + count(l, total), 0) - (expenses.length ? 2 : 3) : 1,
    lostAmounts: cards + entries.length + 1 + expenses.length - amounts,
    // مبالغ البطاقات كلها في صف واحد، وبين كل مبلغين حدّا البطاقتين والفجوة
    cardsInRow: visualLines(read[0].glyphs).some((l) => {
      if (count(l.text, 'QAR') !== cards) return false;
      const ends = l.glyphs.flatMap((g, i) => (g.char === 'R' && l.glyphs[i - 1]?.char === 'A' ? [i] : []));
      return ends.slice(0, -1).every((i) => l.glyphs[i + 1].x - l.glyphs[i].x > 14);
    }),
    brokenAmounts: amounts - wholeAmounts,
    dates: lines.reduce((sum, l) => sum + (l.match(/\d{4}-\d{2}-\d{2}/g) ?? []).length, 0) - dates,
    badPages: sheets.map((s, i) => (s.numbered && s.clear && s.inside ? '' : `${i + 1}:${s.numbered}/${s.clear}/${s.inside}`)).filter(Boolean).join(','),
    signaturePages: pages.map((p, i) => (count(p, '............................') ? `${i + 1}x${count(p, '............................')}` : '')).filter(Boolean).join(','),
    screenText: ['Excel', 'P2P'].filter((m) => all.includes(m)),
  };
}
const complete = (c, n) => c.rows === n && c.rowsOnce && c.splitRows === 0 && c.headerOnEachPage && c.totals === 1 && c.lostAmounts === 0 && c.cardsInRow && c.brokenAmounts === 0 && c.dates === 0 && c.badPages === '' && c.signaturePages === `${c.pages}x2` && c.screenText.length === 0;

async function main() {
  const { translations } = loadSource('src/lib/i18n.ts');
  const { formatCurrency, formatPeriod } = loadSource('src/lib/formatters.ts');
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

    /** يضبط فلاتر سجل المعاملات كما يفعل المستخدم */
    const setFilters = async ({ date, from, to, employee, service, payment, search }) => {
      const set = async (selector, index, value) => {
        if (value === undefined) return;
        const field = `document.querySelectorAll(${JSON.stringify(selector)})[${index}]`;
        await until(`!!${field}`, `${selector} ${index}`);
        await page.evaluate(`(() => { const f = ${field}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), 'value').set.call(f, ${JSON.stringify(value)}); f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
      };
      for (const [i, value] of [date, employee, service, payment].entries()) await set('main select', i, value);
      await set('main input[type="date"]', 0, from);
      await set('main input[type="date"]', 1, to);
      await set('header input', 0, search);
    };
    /** يجهّز البيانات ويفتح التقرير من الشاشة المطلوبة */
    const open = async ({ entries, expenses = [], language = 'ar', theme = 'light', from = 'transactions', range, tab, filters = {}, currency = 'QAR', closing = {}, preview = true }) => {
      const t = translations[language];
      await api(`replaceEntries(${JSON.stringify(entries)})`);
      await api(`replaceExpenses(${JSON.stringify(expenses)})`);
      await api(`getSettings().then((s) => window.electronAPI.saveSettings({ ...s, language: '${language}', theme: '${theme}', currency: '${currency}' }))`);
      if (from === 'closing') await api(`upsertRecord('dayClosings', ${JSON.stringify({ id: `close-${today}`, date: today, closingTimestamp: now.toISOString(), totalRevenue: 0, ...closing })})`);
      await page.evaluate('window.__old = true');
      await page.send('Page.reload', {});
      await until('!window.__old && !!document.querySelector("aside")', 'app shell');
      const [nav, button] = { transactions: [t.navTransactions, t.printLog], reports: [t.navReports, t.printReport], closing: [t.navDayClosing, t.printClosingReport] }[from];
      await click(nav, 'document.querySelector("aside")');
      if (range) await click(t[range], 'document.querySelector("main")');
      if (tab) await click(t[tab], 'document.querySelector("main")');
      await setFilters(filters);
      await click(button, 'document.querySelector("main")');
      await until('!!document.querySelector(".print-paper")', 'report');
      if (!preview) return t;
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
      const c = check(buffer, long.entries, long.expenses, options);
      record(id, `${name}: every row, one total, one signature, nothing from the screen`, c.pages > 1 && complete(c, 120), JSON.stringify(c));
    }

    record('PRN-14', 'dark mode prints the same white sheet as light mode', drawings['long-ar-dark'] === drawings['long-ar-light']);

    await open({ entries: makeEntries(3) });
    let c = check(await print('short-ar'), makeEntries(3), []);
    record('PRN-06', 'short report stays on one page', c.pages === 1 && complete(c, 3), JSON.stringify(c));

    // تقرير عدة أيام: عمود التاريخ في الجدولين، بلا خروج عن عرض الورقة
    const wide = { employeeName: 'عبدالرحمن بن عبدالعزيز القحطاني', serviceName: 'تجديد إقامة عامل منزلي مع نقل كفالة', paymentMethod: 'transfer' };
    const link = 'https://portal.example.com/requests/'.padEnd(110, '0123456789');
    const week = { entries: makeEntries(60, 7).map((e, i) => ({ ...e, ...wide, amount: 1234567.25 + i, statement: i ? e.statement : `S0001 ${link} E0001` })), expenses: makeExpenses(9, 7), from: 'reports', range: 'last7Days' };
    for (const [id, language] of [['PRN-15', 'ar'], ['PRN-16', 'en']]) {
      await open({ ...week, language });
      const w = check(await print(`week-${language}`), week.entries, week.expenses, { language, dates: 69 });
      record(id, `week-${language}: every row carries its date`, w.pages > 1 && complete(w, 60), JSON.stringify(w));
    }

    // مستحقات الموظفين بطاقة خامسة، بمبالغ من سبع خانات
    await api(`replaceEmployees(${JSON.stringify([{ id: 'emp-a', name: 'أحمد', username: 'ahmad', passwordPin: '1234', color: '#c0a080', isActive: true, createdAt: today }])})`);
    const large = { entries: makeEntries(4).map((e, i) => ({ ...e, amount: 1234567.89, paymentMethod: i % 2 ? 'card' : 'cash' })), expenses: makeExpenses(2) };
    for (const [id, language] of [['PRN-18', 'ar'], ['PRN-19', 'en']]) {
      await open({ ...large, language });
      const five = check(await print(`five-cards-${language}`), large.entries, large.expenses, { language, cards: 5 });
      record(id, `five-cards-${language}: one balanced row`, five.cardsInRow && five.lostAmounts === 0 && five.brokenAmounts === 0 && five.badPages === '', JSON.stringify(five));
    }
    await api('replaceEmployees([])');

    await open({ entries: makeEntries(3), language: 'en' });
    c = check(await print('short-en'), makeEntries(3), [], { language: 'en' });
    record('PRN-17', 'short English report stays on one page', c.pages === 1 && complete(c, 3), JSON.stringify(c));

    await open({ entries: [] });
    c = check(await print('empty-ar'), [], []);
    record('PRN-07', 'empty report prints one page with its signature block', c.pages === 1 && complete(c, 0), JSON.stringify(c));

    // ===== المطبوع هو المعروض: الفلاتر والفترة والترتيب =====
    const read_ = (buffer, language) => {
      const pages = pdfPages(buffer);
      return {
        lines: pages.flatMap((p) => visualLines(p.glyphs)).map((l) => read(l, language)),
        marks: (pages.map((p) => p.text).join('').match(/[SX]\d{4}/g) ?? []).join(' '),
        drawing: pages.map((p) => p.drawing).join('\n'),
      };
    };
    const squash = (s) => s.normalize('NFKC').replace(/\s/g, '');
    const has = (lines, text) => lines.some((l) => l.includes(squash(text)));
    const row = (n, date, time, amount, over = {}) => ({ ...makeEntries(1)[0], id: `f-${n}`, date, time, amount, statement: `S${num(n)}`, createdAt: `${today}T1${n}:00:00`, ...over });
    const spent = (n, date, amount) => ({ ...makeExpenses(1)[0], id: `g-${n}`, date, amount, statement: `X${num(n)}` });
    const staff = [{ id: 'emp-a', name: 'Ahmed' }, { id: 'emp-b', name: 'Salem' }].map((e) => ({ ...e, username: e.id, passwordPin: '1234', color: '#c0a080', isActive: true, createdAt: today }));
    await api(`replaceEmployees(${JSON.stringify(staff)})`);
    await api(`replaceServices(${JSON.stringify([{ id: 'srv-1', name: 'Renewal' }, { id: 'srv-2', name: 'Visa' }].map((s) => ({ ...s, defaultPrice: 10, category: 'x', isActive: true, createdAt: today })))})`);
    // بترتيب تسجيل لا يوافق ترتيب التاريخ والوقت
    const mixed = {
      entries: [
        row(1, today, '10:00', 50),
        row(2, daysAgo(1), '12:00', 70),
        row(3, daysAgo(9), '16:00', 300, { employeeId: 'emp-b', employeeName: 'Salem', serviceId: 'srv-2', serviceName: 'Visa', paymentMethod: 'card' }),
        row(4, daysAgo(9), '09:00', 11, { employeeId: 'emp-b', employeeName: 'Salem' }),
      ],
      expenses: [spent(1, today, 20), spent(2, daysAgo(1), 5), spent(3, daysAgo(9), 1)],
    };
    const names = { employee: 'emp-b', payment: 'card' };
    for (const [id, name, options, marks, total, days, labels] of [
      ['PRN-20', 'filter-yesterday-ar', { filters: { date: 'yesterday' } }, 'S0002 X0002', 70, [1, 1]],
      ['PRN-21', 'filter-employee-payment-ar', { filters: { date: 'all', ...names } }, 'S0003', 300, [9, 9], (t) => [[t.employee, 'Salem'], [t.paymentMethod, 'بطاقة (جهاز الدفع)']]],
      ['PRN-22', 'filter-employee-payment-en', { language: 'en', filters: { date: 'all', ...names } }, 'S0003', 300, [9, 9], (t) => [[t.employee, 'Salem'], [t.paymentMethod, 'Card (payment terminal)']]],
      ['PRN-23', 'filter-employee-en', { language: 'en', filters: { date: 'all', employee: 'emp-b' } }, 'S0004 S0003', 311, [9, 9], (t) => [[t.employee, 'Salem']]],
      ['PRN-24', 'filter-payment-en', { language: 'en', filters: { date: 'custom', from: daysAgo(9), to: today, payment: 'cash' } }, 'S0004 S0002 S0001', 131, [9, 0], (t) => [[t.paymentMethod, 'Cash']]],
      ['PRN-25', 'filter-service-search-en', { language: 'en', filters: { date: 'all', service: 'srv-1', search: 's0002' } }, 'S0002', 70, [1, 1], (t) => [[t.service, 'Renewal'], [t.searchTextLabel, 's0002']]],
      ['PRN-26', 'filter-custom-ar', { filters: { date: 'custom', from: daysAgo(12), to: daysAgo(1) } }, 'S0004 S0003 S0002 X0003 X0002', 381, [12, 1]],
      ['PRN-27', 'filter-all-ar', { filters: { date: 'all' } }, 'S0004 S0003 S0002 S0001 X0003 X0002 X0001', 431, [9, 0]],
    ]) {
      const t = await open({ ...mixed, ...options });
      const language = options.language ?? 'ar';
      const shown = await page.evaluate(`[...document.querySelectorAll('main span')].find((s) => s.textContent === ${JSON.stringify(t.grandTotal)}).parentElement.textContent`);
      const sheet = read_(await print(name), language);
      const amount = formatCurrency(total, 'QAR', language);
      const period = formatPeriod(daysAgo(days[0]), daysAgo(days[1]), language);
      const partial = !!labels;
      const facts = {
        rows: sheet.marks === marks,
        total: sheet.lines.some((l) => l.includes(squash(t.totalLabel)) && (l.match(/\d+/g) ?? []).join() === String(total)),
        screen: shown.includes(amount),
        // الفترة العربية يفصلها خط بين تاريخين، فنبحث عن كل تاريخ
        period: period.split(' – ').every((p) => sheet.lines.some((l) => l.includes(squash(t.periodLabel)) && l.includes(squash(p)))),
        filters: (labels?.(t) ?? []).every(([label, value]) => sheet.lines.some((l) => l.includes(squash(label)) && value.split(' ').every((v) => l.includes(squash(v).replace(/[()]/g, ''))))),
        net: has(sheet.lines, t.netPeriod) !== partial,
        dateColumn: sheet.lines.some((l) => /\d{4}-\d{2}-\d{2}/.test(l)) === (days[0] !== days[1]),
      };
      record(id, `${name}: prints exactly what the screen shows`, Object.values(facts).every(Boolean), JSON.stringify({ ...facts, marks: sheet.marks }));
    }
    await api('replaceEmployees([])');

    const month = Number(today.slice(8)) - 1;
    for (const [id, name, options, start] of [
      ['PRN-28', 'period-today-en', { from: 'reports' }, 0],
      ['PRN-29', 'period-week-en', { from: 'reports', range: 'last7Days' }, 6],
      ['PRN-30', 'period-month-en', { from: 'reports', tab: 'tabSettlement' }, month],
      ['PRN-31', 'period-closing-en', { from: 'closing' }, 0],
    ]) {
      const t = await open({ ...mixed, ...options, language: 'en' });
      const sheet = read_(await print(name), 'en');
      record(id, `${name}: states its first and last date`, has(sheet.lines, `${t.periodLabel}: ${formatPeriod(daysAgo(start), today, 'en')}`));
    }

    const dinars = [1.234, 2.345, 0.005, 10.125].map((n, i) => row(i + 1, today, `1${i}:00`, n));
    for (const [id, currency, language] of [['PRN-32', 'KWD', 'en'], ['PRN-33', 'د.ك', 'ar']]) {
      await open({ entries: dinars, currency, language });
      const sheet = read_(await print(`dinar-${language}`), language);
      const amounts = sheet.lines.join('\n').replace(/S\d{4}/g, ' ').match(/\d+\.\d+/g) ?? [];
      record(id, `three decimals for ${currency}`, amounts.sort().join(' ') === '0.000 0.005 1.234 10.125 13.709 13.709 13.709 13.709 2.345', amounts.join(' '));
    }

    // الخط تحت الإجمالي: خطان ذهبيان ليوم أُقفل وطابق صندوقه
    const gold = /\.7529 \.6275 \.502 rg/;
    const day = { entries: [row(1, today, '10:00', 50)], from: 'closing' };
    const closed_ = { totalRevenue: 50, totalCash: 50, totalExpenses: 0, openingCash: 0, cashExpenses: 0, expectedCash: 50 };
    for (const [id, name, difference, word, isGold] of [
      ['PRN-34', 'closing-matched', 0, 'drawerMatched', true],
      ['PRN-35', 'closing-deficit', -5, 'drawerDeficit', false],
    ]) {
      const drawn = [];
      for (const theme of ['light', 'dark']) {
        const t = await open({ ...day, theme, closing: { ...closed_, physicalCashDrawer: 50 + difference, cashDifference: difference } });
        const sheet = read_(await print(`${name}-${theme}`), 'ar');
        drawn.push({ word: sheet.lines.some((l) => l.includes(squash(t.totalLabel)) && l.includes(squash(t[word]))), gold: gold.test(sheet.drawing), drawing: sheet.drawing });
      }
      record(id, `${name}: the line under the total tells the drawer's state, the same in dark mode`, drawn.every((d) => d.word && d.gold === isGold) && drawn[0].drawing === drawn[1].drawing, drawn.map((d) => `${d.word}/${d.gold}`).join(' '));
    }

    // نقد 100 ومصروف نقدي 10. بعد الإقفال صار المصروف نفسه تحويلاً، فلم يعد العدّ يخص هذا اليوم
    const rent = (paymentMethod) => [{ ...spent(1, today, 10), paymentMethod }];
    for (const [id, name, counted, word] of [
      ['PRN-39', 'closing-changed-matched', 90, 'drawerMatched'],
      ['PRN-40', 'closing-changed-deficit', 85, 'drawerDeficit'],
      ['PRN-41', 'closing-changed-surplus', 95, 'drawerSurplus'],
    ]) {
      const closing = { totalRevenue: 100, totalCash: 100, totalExpenses: 10, openingCash: 0, cashExpenses: 10, expectedCash: 90, physicalCashDrawer: counted, cashDifference: counted - 90 };
      const seen = [];
      for (const method of ['cash', 'transfer']) {
        const t = await open({ entries: [row(1, today, '10:00', 100)], expenses: rent(method), from: 'closing', closing });
        const sheet = read_(await print(`${name}-${method}`), 'ar');
        const words = ['drawerMatched', 'drawerDeficit', 'drawerSurplus'].filter((w) => sheet.lines.some((l) => l.includes(squash(t.totalLabel)) && l.includes(squash(t[w]))));
        seen.push(`${words.join()}/${gold.test(sheet.drawing)}/${await page.evaluate('document.querySelector(".oc-total-rule").dataset.rule')}`);
      }
      const before = `${word}/${counted === 90}/${counted === 90 ? 'matched' : 'difference'}`;
      record(id, `${name}: a day whose cash changed after closing gets the plain line`, seen.join(' ') === `${before} /false/open`, seen.join(' '));
    }

    for (const [id, name, from, to, marks] of [
      ['PRN-42', 'period-no-end', daysAgo(9), '', ''],
      ['PRN-43', 'period-no-start', '', today, 'S0004 S0003 S0002 S0001 X0003 X0002 X0001'],
      ['PRN-44', 'period-unset', '', '', ''],
    ]) {
      const t = await open({ ...mixed, filters: { date: 'custom', from, to } });
      const sheet = read_(await print(name), 'ar');
      const line = sheet.lines.find((l) => l.includes(squash(t.periodLabel))) ?? '';
      record(id, `${name}: the sheet states the period as chosen`, line === squash(`${t.periodLabel}: ${formatPeriod(from, to, 'ar')}`) && sheet.marks === marks, `${line} ${sheet.marks}`);
    }

    // ===== حالات المعاينة بعرض 375 و1440 =====
    const shot = async (name) => {
      const { result } = await page.send('Page.captureScreenshot', { format: 'png' });
      if (OUT) fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(result.data, 'base64'));
    };
    const sized = async (name, inspect) => {
      const out = [];
      for (const width of [375, 1440]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        await wait(200);
        out.push(await page.evaluate(inspect));
        await shot(`${name}-${width}`);
      }
      await page.send('Emulation.clearDeviceMetricsOverride', {});
      return out;
    };
    const stub = (body) => main_(`const h = e.ipcMain._invokeHandlers; globalThis.realPdf ??= h.get('report:pdf'); h.set('report:pdf', ${body});`);
    const skeletons = [];
    await stub('() => new Promise(() => {})');
    for (const theme of ['light', 'dark']) {
      await open({ ...day, from: 'transactions', theme, preview: false });
      skeletons.push(...(await sized(`preview-loading-${theme}`, 'getComputedStyle(document.querySelector(".print-overlay .oc-skeleton")).backgroundColor')));
    }
    record('PRN-36', 'the loading placeholder uses the warm border colour in both themes', skeletons.join(' ') === 'rgb(228, 221, 208) rgb(228, 221, 208) rgb(51, 48, 42) rgb(51, 48, 42)', skeletons.join(' '));
    await stub(`async () => { throw new Error('stubbed') }`);
    const heights = [];
    for (const theme of ['light', 'dark']) {
      await open({ ...day, from: 'transactions', theme, preview: false });
      await until('!!document.querySelector(".print-overlay [role=alert] button")', 'retry');
      heights.push(...(await sized(`preview-error-${theme}`, 'document.querySelector(".print-overlay [role=alert] button").getBoundingClientRect().height')));
    }
    record('PRN-37', 'the retry button is 44px high', heights.every((h) => h === 44), heights.join(' '));
    await main_(`e.ipcMain._invokeHandlers.set('report:pdf', globalThis.realPdf);`);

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

    // المستخدم يتأخر في النافذة، وفي هذه المدة يسحب المتصفح التركيز من الزر المعطَّل
    const saveTo = (answer) => main_(`globalThis.saveOptions = null; e.dialog.showSaveDialog = async (_w, o) => { globalThis.saveOptions = o; await new Promise((r) => setTimeout(r, 400)); return ${JSON.stringify(answer)}; };`);
    const status = '.print-overlay [role="status"]';
    const target = path.join(temp, 'saved.pdf');
    await saveTo({ canceled: false, filePath: target });
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.savePdfDone)})`, 'saved message');
    c = check(fs.readFileSync(target), long.entries, long.expenses);
    const suggested = await main_('return globalThis.saveOptions.defaultPath;');
    record('PRN-09', 'saved PDF is the full report, under a name the main process chose', c.pages > 1 && complete(c, 120) && path.basename(suggested) === `OfficeCash-${today}.pdf`, `${c.pages} pages, ${path.basename(suggested)}`);

    // المتصفح قد يسحب التركيز بعد ظهور النتيجة بقليل
    const onSaveButton = async () => {
      await wait(1000);
      return page.evaluate(`document.activeElement.tagName === 'BUTTON' && document.activeElement.textContent.includes(${JSON.stringify(t.savePdfBtn)})`);
    };
    const focus = [await onSaveButton()];
    await saveTo({ canceled: true, filePath: '' });
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.printPreviewHint)})`, 'cancel clears the message');
    record('PRN-10', 'cancelling the save dialog writes nothing', fs.readdirSync(temp).filter((f) => f.endsWith('.pdf')).length === 1);
    focus.push(await onSaveButton());
    await saveTo({ canceled: false, filePath: path.join(temp, 'missing', 'x.pdf') });
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.savePdfFailed)})`, 'failed message');
    focus.push(await onSaveButton());
    record('PRN-45', 'focus returns to the save button after a saved, cancelled or failed PDF', focus.every(Boolean), focus.join(' '));

    // نافذة الحفظ مفتوحة: لا يغلق المعاينةَ شيء حتى تُعرف النتيجة
    await main_(`e.dialog.showSaveDialog = () => new Promise((r) => { globalThis.answerSave = () => r({ canceled: true, filePath: '' }); });`);
    await click(t.savePdfBtn);
    await until(`document.querySelector('${status}').textContent.includes(${JSON.stringify(t.savePdfSaving)})`, 'saving message');
    for (let i = 0; i < 50 && !(await main_('return !!globalThis.answerSave;')); i++) await wait(100);
    await main_(`for (const type of ["keyDown", "keyUp"]) w.webContents.sendInputEvent({ type, keyCode: "Escape" }); w.webContents.send('report:escape');`);
    await click(t.close, 'document.querySelector(".print-overlay")');
    await wait(300);
    const stayed = await page.evaluate('!!document.querySelector(".print-overlay")');
    await main_('globalThis.answerSave();');
    await until(`document.querySelector('${status}')?.textContent.includes(${JSON.stringify(t.printPreviewHint)})`, 'saving ends');
    record('PRN-38', 'nothing closes the preview while a PDF is being saved', stayed);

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
    const errors = (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').split('\n').filter((l) => /\[ERROR\]/.test(l) && !l.includes(path.join(temp, 'missing')));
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
