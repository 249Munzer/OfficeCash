/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * حماية الدخول من التخمين: بعد 5 محاولات خاطئة متتالية يُقفل الحساب 30 ثانية،
 * وتتضاعف المدة مع كل محاولة خاطئة إضافية حتى 15 دقيقة. النجاح يصفّر العداد.
 * الرموز من 4-6 أرقام فقط، فبدون هذا الحد يمكن تجربة كل الاحتمالات من الواجهة بسرعة.
 * الحالة تُحفظ في localStorage حتى لا تُصفَّر بإعادة تحميل الصفحة.
 * @module lib/auth/loginThrottle
 */

export const MAX_FREE_ATTEMPTS = 5;
export const BASE_LOCK_MS = 30_000;
export const MAX_LOCK_MS = 15 * 60_000;
const STORAGE_KEY = 'officecash_login_throttle';

interface Entry {
  failures: number;
  lockedUntil: number;
}

type State = Record<string, Entry>;

let memory: State = {};

function load(): State {
  try {
    if (typeof localStorage === 'undefined') return memory;
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return memory;
  }
}

function save(state: State): void {
  memory = state;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // التخزين غير متاح: نكتفي بالذاكرة
  }
}

/** المدة المتبقية للقفل بالمللي ثانية (0 = غير مقفل). */
export function lockRemainingMs(key: string, now: number = Date.now()): number {
  const entry = load()[key];
  if (!entry) return 0;
  return Math.max(0, entry.lockedUntil - now);
}

/** تسجيل محاولة خاطئة؛ يعيد مدة القفل الجديدة (0 إن لم يُقفل بعد). */
export function recordFailure(key: string, now: number = Date.now()): number {
  const state = load();
  const entry = state[key] ?? { failures: 0, lockedUntil: 0 };
  entry.failures += 1;
  let lockMs = 0;
  if (entry.failures >= MAX_FREE_ATTEMPTS) {
    const extra = entry.failures - MAX_FREE_ATTEMPTS;
    lockMs = Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** extra);
    entry.lockedUntil = now + lockMs;
  }
  state[key] = entry;
  save(state);
  return lockMs;
}

export function recordSuccess(key: string): void {
  const state = load();
  if (state[key]) {
    delete state[key];
    save(state);
  }
}

export function resetThrottle(): void {
  save({});
}
