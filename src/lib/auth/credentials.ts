/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * نظام توثيق موحد للأرقام السرية (PIN / Passphrase)
 *
 * الصيغ المدعومة في التخزين:
 *   1) نص صريح (قديم):             "1234"
 *   2) Hash قديم (متوافق):         64 حرف hex = SHA-256(input + APP_SALT)
 *   3) Hash احتياطي قديم:          "<hex>fallback" (من crypto.ts القديم عند غياب Web Crypto)
 *   4) صيغة salted SHA-256:        "sha256$<saltHex>$<hashHex>"
 *   5) الصيغة الحالية (مفضلة):     "pbkdf2$<iterations>$<saltHex>$<hashHex>" (PBKDF2-HMAC-SHA256)
 *
 * لماذا PBKDF2؟ الرموز قصيرة (4-6 أرقام)، وتجزئة SHA-256 واحدة تُكسر في أجزاء من الثانية
 * لمن حصل على ملف القاعدة. PBKDF2 بعدد تكرارات كبير يجعل كل محاولة مكلفة.
 *
 * سياسة الترقية: عند نجاح التحقق بأي صيغة غير الحالية تعيد الدالة upgradable=true
 * ليحفظ المتصل hashCredential(input) الجديد فوراً.
 * @module lib/auth/credentials
 */

const PBKDF2_PREFIX = 'pbkdf2';
const SHA_PREFIX = 'sha256';
export const PBKDF2_ITERATIONS = 150_000;
const LEGACY_APP_SALT = 'OfficeCash-2026-Secure-Salt-v1';
const HEX64_RE = /^[0-9a-f]{64}$/;
const FALLBACK_RE = /^[0-9a-f]{8,}fallback$/;
const SALT_BYTES = 16;

export interface CredentialVerification {
  valid: boolean;
  upgradable: boolean;
}

/** هل القيمة بالصيغة الحالية المفضلة (PBKDF2)؟ */
export function isNewFormat(stored: string): boolean {
  return stored.startsWith(`${PBKDF2_PREFIX}$`);
}

/** هل القيمة مجزّأة بأي صيغة (وليست رمزاً نصياً واضحاً)؟ */
export function isHashedCredential(stored: string | null | undefined): boolean {
  if (!stored) return false;
  return (
    stored.startsWith(`${PBKDF2_PREFIX}$`) ||
    stored.startsWith(`${SHA_PREFIX}$`) ||
    HEX64_RE.test(stored) ||
    FALLBACK_RE.test(stored)
  );
}

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  return Array.from(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getSubtle(): SubtleCrypto {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (!subtle) throw new Error('credentials: Web Crypto is not available');
  return subtle;
}

export async function sha256Hex(data: string): Promise<string> {
  const buffer = await getSubtle().digest('SHA-256', new TextEncoder().encode(data));
  return toHex(buffer);
}

async function pbkdf2Hex(input: string, saltHex: string, iterations: number): Promise<string> {
  const subtle = getSubtle();
  const key = await subtle.importKey('raw', new TextEncoder().encode(input), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toHex(bits);
}

function randomSaltHex(): string {
  const bytes = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** مقارنة بزمن ثابت لتفادي تسريب معلومات عبر توقيت المقارنة */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function legacyFallbackHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(16).padStart(8, '0') + 'fallback';
}

export async function hashCredential(input: string): Promise<string> {
  const salt = randomSaltHex();
  const hash = await pbkdf2Hex(input, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

export async function verifyCredential(
  stored: string | null | undefined,
  input: string
): Promise<CredentialVerification> {
  if (!stored) return { valid: false, upgradable: false };

  if (stored.startsWith(`${PBKDF2_PREFIX}$`)) {
    const [, iterStr, salt, hash] = stored.split('$');
    const iterations = Number(iterStr);
    if (!Number.isInteger(iterations) || iterations < 1 || !salt || !/^[0-9a-f]+$/.test(salt) || !hash) {
      return { valid: false, upgradable: false };
    }
    const computed = await pbkdf2Hex(input, salt, iterations);
    const valid = safeEqual(computed, hash);
    return { valid, upgradable: valid && iterations < PBKDF2_ITERATIONS };
  }

  if (stored.startsWith(`${SHA_PREFIX}$`)) {
    const [prefix, salt, hash] = stored.split('$');
    if (prefix !== SHA_PREFIX || !salt || !hash) return { valid: false, upgradable: false };
    const valid = safeEqual(await sha256Hex(salt + input), hash);
    return { valid, upgradable: true };
  }

  if (HEX64_RE.test(stored)) {
    const valid = safeEqual(await sha256Hex(input + LEGACY_APP_SALT), stored);
    return { valid, upgradable: true };
  }

  if (FALLBACK_RE.test(stored)) {
    return { valid: legacyFallbackHash(input + LEGACY_APP_SALT) === stored, upgradable: true };
  }

  return { valid: safeEqual(stored, input), upgradable: true };
}

export function isUpgradable(stored: string | null | undefined): boolean {
  if (!stored) return false;
  return !isNewFormat(stored);
}
