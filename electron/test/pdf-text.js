/**
 * قراءة نص صفحات PDF التي يولّدها Chromium (Skia) دون مكتبة خارجية: يتتبع شجرة الصفحات،
 * ويفك ضغط المحتوى، ويحوّل رموز الخطوط إلى حروف عبر جداول ToUnicode.
 * الأحرف تعود متلاصقة وبترتيب الرسم، لذا يصلح للبحث عن علامات لاتينية وأرقام. وللأسطر كما تُرى
 * على الورقة استعمل `glyphs` بمواضعها.
 */

const zlib = require('zlib');

/**
 * @param {Buffer} buffer
 * @returns {{ text: string, drawing: string, glyphs: { char: string, x: number, y: number }[] }[]} لكل صفحة
 *   بالترتيب: نصها، وأوامر رسمها (الألوان والمواضع)، وحروفها بمواضعها بالنقاط من الركن الأعلى الأيسر
 */
function pdfPages(buffer) {
  const raw = buffer.toString('latin1');
  const objects = new Map();
  const start = /(?:^|\n)(\d+) 0 obj\s*/g;
  for (let m; (m = start.exec(raw)); ) {
    const from = m.index + m[0].length;
    const end = raw.indexOf('endobj', from);
    const streamAt = raw.indexOf('stream', from);
    if (streamAt === -1 || streamAt > end) {
      objects.set(m[1], { dict: raw.slice(from, end) });
      continue;
    }
    const dict = raw.slice(from, streamAt);
    const dataAt = streamAt + (raw[streamAt + 6] === '\r' ? 8 : 7);
    const length = Number(/\/Length (\d+)/.exec(dict)[1]);
    let data = buffer.subarray(dataAt, dataAt + length);
    if (/FlateDecode/.test(dict)) data = zlib.inflateSync(data);
    objects.set(m[1], { dict, text: data.toString('latin1') });
    start.lastIndex = dataAt + length;
  }

  const refs = (s) => [...s.matchAll(/(\d+) 0 R/g)].map((x) => x[1]);
  const pages = [];
  const walk = (id) => {
    const { dict } = objects.get(id);
    if (/\/Type\s*\/Pages\b/.test(dict)) refs(/\/Kids\s*\[([^\]]*)\]/.exec(dict)[1]).forEach(walk);
    else pages.push(dict);
  };
  const root = [...objects.values()].find((o) => /\/Type\s*\/Catalog\b/.test(o.dict));
  walk(/\/Pages (\d+) 0 R/.exec(root.dict)[1]);

  const char = (hex) => Buffer.from(hex, 'hex').swap16().toString('utf16le');
  const unicode = (fontId) => {
    const font = objects.get(fontId);
    const map = new Map();
    const table = /\/ToUnicode (\d+) 0 R/.exec(font.dict);
    const cmap = table ? objects.get(table[1]).text : '';
    for (const [, body] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const [, code, to] of body.matchAll(/<(\w+)>\s*<(\w+)>/g)) map.set(parseInt(code, 16), char(to));
    }
    for (const [, body] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const [, a, b, to] of body.matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g)) {
        for (let c = parseInt(a, 16), i = 0; c <= parseInt(b, 16); c++, i++) map.set(c, String.fromCodePoint(parseInt(to, 16) + i));
      }
    }
    return { map, width: /\/Subtype\s*\/Type0/.test(font.dict) ? 4 : 2 };
  };

  return pages.map((dict) => {
    const fonts = new Map([...dict.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name, id]) => [name, unicode(id)]));
    const content = refs(/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(dict)[1]).map((id) => objects.get(id).text).join('\n');
    const pageHeight = Number(/\/MediaBox\s*\[\s*\S+ \S+ \S+ ([\d.]+)/.exec(dict)[1]);
    let font;
    let out = '';
    const glyphs = [];
    const stack = [];
    let matrix = [1, 0, 0, 1, 0, 0];
    let pen = matrix;
    const times = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
    const n = '(-?[\\d.]+)';
    const token = new RegExp(`/(F\\d+) [\\d.]+ Tf|<([0-9A-Fa-f]+)> Tj|${Array(6).fill(n).join(' ')} (cm|Tm)|${n} ${n} Td|\\b(q|Q)\\n`, 'g');
    for (const [, name, hex, a, b, c, d, e, f, op, dx, dy, save] of content.matchAll(token)) {
      if (name) font = fonts.get(name);
      else if (save === 'q') stack.push(matrix);
      else if (save === 'Q') matrix = stack.pop() ?? matrix;
      else if (op === 'cm') matrix = times([a, b, c, d, e, f].map(Number), matrix);
      else if (op === 'Tm') pen = [a, b, c, d, e, f].map(Number);
      else if (dx !== undefined) pen = times([1, 0, 0, 1, Number(dx), Number(dy)], pen);
      else if (font) {
        const [, , , , x, y] = times(pen, matrix);
        for (let i = 0; i < hex.length; i += font.width) {
          const char = font.map.get(parseInt(hex.slice(i, i + font.width), 16)) ?? '';
          out += char;
          glyphs.push({ char, x, y: pageHeight - y });
        }
      }
    }
    return { text: out, drawing: content, glyphs };
  });
}

module.exports = { pdfPages };
