/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * دوال التنسيق المشتركة — عملات، تواريخ، أوقات، CSV، Strings التاريخ.
 * يستخدم `Intl.NumberFormat` و `Intl.DateTimeFormat` مع locale `ar-SA`/`en-US`.
 * يصدّر `DEFAULT_CURRENCY` للعملة الافتراضية الموحّدة.
 * @module lib/formatters
 */
import { PaymentMethod } from '../types';
import { Language } from './i18n';

/** العملة الافتراضية الموحّدة للمكتب الجديد والتنسيقات */
export const DEFAULT_CURRENCY = 'ر.س';

/**
 * locale موحّد للأرقام والتواريخ: أرقام لاتينية (0-9) في الواجهتين العربية والإنجليزية
 * حتى لا تختلط الأرقام الهندية مع اللاتينية في الشاشة نفسها، وتقويم ميلادي دائماً.
 */
export function uiLocale(lang: Language = 'ar'): string {
  return lang === 'en' ? 'en-US' : 'ar-SA-u-nu-latn-ca-gregory';
}

export function formatNumber(value: number, lang: Language = 'ar', maxFractionDigits = 2): string {
  return new Intl.NumberFormat(uiLocale(lang), {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(value || 0);
}

export function formatCurrency(amount: number, currency: string = DEFAULT_CURRENCY, lang: Language = 'ar'): string {
  return `${formatNumber(amount, lang)} ${currency}`;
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

/**
 * اسم مختصر للجداول والشرائح: الاسم الأول + اسم العائلة (آخر كلمة).
 * "عبدالرحمن بن عبدالعزيز آل عبدالكريم القحطاني" ← "عبدالرحمن القحطاني". الاسم الكامل يُعرض في title.
 */
export function formatPeriod(from: string, to: string, lang: Language = 'ar'): string {
  return from === to ? formatShortDate(to, lang) : `${formatShortDate(from, lang)} – ${formatShortDate(to, lang)}`;
}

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
  if (lang === 'en') {
    switch (method) {
      case 'cash':
        return 'Cash';
      case 'card':
        return 'Card (Mada)';
      case 'transfer':
        return 'Bank Transfer';
      default:
        return method;
    }
  }
  switch (method) {
    case 'cash':
      return 'نقد';
    case 'card':
      return 'شبكة (مدى)';
    case 'transfer':
      return 'تحويل بنكي';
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

/**
 * Downloads a CSV file with UTF-8 BOM so Microsoft Excel correctly handles Arabic text
 */
/**
 * خلية CSV آمنة: نص يبدأ برمز صيغة (= + - @) ينفّذه Excel عند فتح الملف، فنسبقه بفاصلة عليا.
 * وExcel بإعدادات تفصل بـ `;` قد يقسم الخلية من داخلها، فنحمي ما بعد الفواصل والأسطر أيضاً.
 * الأرقام لا تتغيّر حتى تبقى قابلة للجمع.
 */
export function csvCell(cell: string | number | null | undefined): string {
  let safe = String(cell ?? '');
  if (typeof cell === 'string') {
    safe = safe.replace(/([;\t\r\n][\s"']*)(?=[=+\-@])/g, "$1'");
    if (/^[\s"']*[=+\-@]|^[\t\r\n]/.test(safe)) safe = `'${safe}`;
  }
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportToCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  const bom = '\uFEFF';
  const csvContent = [
    headers.map(csvCell).join(','),
    ...rows.map(row => row.map(csvCell).join(',')),
  ].join('\n');

  const blob = new Blob([bom + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
