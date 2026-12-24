/**
 * معرّفات السجلات.
 * كانت `ent-${Date.now()}`: جهازان يسجّلان في نفس الملّي ثانية (أو نقرة مزدوجة) يحصلان على نفس المعرّف،
 * فيكتب أحدهما فوق الآخر بصمت عند المزامنة. نضيف جزءاً عشوائياً آمناً.
 * @module lib/ids
 */

function randomPart(): string {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    c.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomPart()}`;
}

/** إقفال واحد لكل تاريخ: معرّف ثابت يجعل إقفالين متزامنين لنفس اليوم سجلاً واحداً. */
export function dayClosingId(date: string): string {
  return `close-${date}`;
}
