/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * دوال التنسيق المشتركة — عملات، تواريخ، أوقات، Strings التاريخ.
 * يستخدم `Intl.NumberFormat` و `Intl.DateTimeFormat` مع locale `ar-SA`/`en-US`.
 * يصدّر `DEFAULT_CURRENCY` للعملة الافتراضية الموحّدة.
 * @module lib/formatters
 */
import { PaymentMethod } from '../types';
import { getTranslation, Language } from './i18n';

/** عملة التنسيقات، وعملة المكتب القائم الذي لم تُحفظ له عملة. لا تُغيَّر: تغييرها يبدّل عملة مكاتب قائمة */
export const DEFAULT_CURRENCY = 'ر.س';

/** عملة المكتب الجديد عند إنشائه */
export const NEW_OFFICE_CURRENCY = 'ر.ق';

/** العملات المعروضة للاختيار. القيمة المحفوظة خارجها تبقى كما هي وتُضاف خياراً في الإعدادات */
export const OFFICE_CURRENCIES = [
  { value: 'ر.ق', labelKey: 'currencyQar' },
  { value: 'ر.س', labelKey: 'currencySar' },
  { value: 'د.إ', labelKey: 'currencyAed' },
] as const;

/**
 * locale موحّد للأرقام والتواريخ: أرقام لاتينية (0-9) في الواجهتين العربية والإنجليزية
 * حتى لا تختلط الأرقام الهندية مع اللاتينية في الشاشة نفسها، وتقويم ميلادي دائماً.
 */
export function uiLocale(lang: Language = 'ar'): string {
  return lang === 'en' ? 'en-US' : 'ar-SA-u-nu-latn-ca-gregory';
}

export function formatNumber(value: number, lang: Language = 'ar', maxFractionDigits = 2, minFractionDigits = 0): string {
  return new Intl.NumberFormat(uiLocale(lang), {
    minimumFractionDigits: minFractionDigits,
    maximumFractionDigits: maxFractionDigits,
  }).format(value || 0);
}

const THREE_DECIMAL_CURRENCIES = new Set(['د.ك', 'KWD', 'د.ب', 'BHD', 'ر.ع', 'OMR']);

/** الخانات العشرية للعملة: ثلاث للدينار الكويتي والبحريني والريال العُماني، واثنتان لغيرها */
export function currencyDecimals(currency: string = DEFAULT_CURRENCY): 2 | 3 {
  return THREE_DECIMAL_CURRENCIES.has(currency.replace(/\s/g, '').replace(/\.$/, '').toUpperCase()) ? 3 : 2;
}

export function formatCurrency(amount: number, currency: string = DEFAULT_CURRENCY, lang: Language = 'ar'): string {
  const decimals = currencyDecimals(currency);
  return `${formatNumber(amount, lang, decimals, decimals === 3 ? 3 : 0)} ${currency}`;
}

/**
 * مبلغ مختصر للبطاقات: من مليون فأكثر "2.99 مليون"، ومن 100 ألف فأكثر "250 ألف"،
 * وما دون ذلك بلا كسور عشرية — حتى لا يخرج الرقم من البطاقة. القيمة الكاملة تُعرض في title.
 */
export function formatCompactCurrency(amount: number, currency: string = DEFAULT_CURRENCY, lang: Language = 'ar'): string {
  const value = amount || 0;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  // 999,999 يُقرَّب إلى "1,000 ألف" — نعرضه بالمليون بدلاً من ذلك
  if (abs >= 1_000_000 || Math.round(abs / 1_000) >= 1_000) {
    const unit = lang === 'en' ? 'M' : 'مليون';
    return `${sign}${formatNumber(abs / 1_000_000, lang, 2)} ${unit} ${currency}`;
  }
  if (abs >= 100_000) {
    const unit = lang === 'en' ? 'K' : 'ألف';
    return `${sign}${formatNumber(abs / 1_000, lang, 0)} ${unit} ${currency}`;
  }
  return `${sign}${formatNumber(abs, lang, 0)} ${currency}`;
}

export function formatDateArabic(dateStr: string, lang: Language = 'ar'): string {
  if (!dateStr) return '';
  const date = new Date(dateStr + 'T00:00:00');
  return new Intl.DateTimeFormat(uiLocale(lang), {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/** تاريخ بالشهر المكتوب بلا اسم اليوم: "21 ديسمبر 2026" */
export function formatShortDate(dateStr: string, lang: Language = 'ar'): string {
  if (!dateStr) return '';
  const date = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat(uiLocale(lang), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/** فترة بتاريخيها، أو بما حُدد منهما */
export function formatPeriod(from: string, to: string, lang: Language = 'ar'): string {
  if (!from && !to) return getTranslation(lang, 'periodUnset');
  if (!to) return getTranslation(lang, 'periodFrom', { date: formatShortDate(from, lang) });
  if (!from) return getTranslation(lang, 'periodUntil', { date: formatShortDate(to, lang) });
  return from === to ? formatShortDate(to, lang) : `${formatShortDate(from, lang)} – ${formatShortDate(to, lang)}`;
}

/**
 * اسم مختصر للجداول والشرائح: الاسم الأول + اسم العائلة (آخر كلمة).
 * "عبدالرحمن بن عبدالعزيز آل عبدالكريم القحطاني" ← "عبدالرحمن القحطاني". الاسم الكامل يُعرض في title.
 */
export function shortName(fullName: string): string {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return parts.join(' ');
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

export function formatTimeArabic(timeStr: string, lang: Language = 'ar'): string {
  if (!timeStr) return '';
  const [hours, minutes] = timeStr.split(':');
  const h = parseInt(hours, 10);
  if (lang === 'en') {
    const period = h >= 12 ? 'PM' : 'AM';
    const displayHours = h % 12 || 12;
    return `${displayHours}:${minutes} ${period}`;
  }
  const period = h >= 12 ? 'م' : 'ص';
  const displayHours = h % 12 || 12;
  return `${displayHours}:${minutes} ${period}`;
}

export function getTodayDateString(): string {
  return getDateStringFrom(new Date());
}

// إرجاع التاريخ بصيغة YYYY-MM-DD وفق التوقيت المحلي (وليس UTC)
export function getDateStringFrom(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentTimeString(): string {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

export function getPaymentMethodLabel(method: PaymentMethod, lang: Language = 'ar'): string {
  switch (method) {
    case 'cash':
      return getTranslation(lang, 'paymentCash');
    case 'card':
      return getTranslation(lang, 'paymentCard');
    case 'transfer':
      return getTranslation(lang, 'paymentTransfer');
    default:
      return method;
  }
}

export function getPaymentMethodBadgeClass(method: PaymentMethod): string {
  switch (method) {
    case 'cash':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'card':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'transfer':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-200';
  }
}
