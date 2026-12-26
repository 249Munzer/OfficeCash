import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CURRENCY,
  formatCurrency,
  formatDateArabic,
  formatShortDate,
  formatTimeArabic,
  formatCompactCurrency,
  shortName,
  getDateStringFrom,
  getTodayDateString,
  getCurrentTimeString,
  getPaymentMethodLabel,
  getPaymentMethodBadgeClass,
} from './formatters';

describe('formatters', () => {
  it('exposes a unified default currency', () => {
    expect(DEFAULT_CURRENCY).toBe('ر.س');
  });

  it('formatCurrency appends currency with Arabic default', () => {
    expect(formatCurrency(100)).toContain('ر.س');
  });

  it('formatCurrency handles zero and decimal values', () => {
    expect(formatCurrency(0)).toContain('0');
    expect(formatCurrency(0)).toContain('ر.س');
    expect(formatCurrency(1.5, 'ر.س', 'en')).toContain('1.5');
  });

  it('formatCurrency supports english locale', () => {
    const out = formatCurrency(1234.5, 'SAR', 'en');
    expect(out).toContain('SAR');
  });

  it('formatDateArabic returns empty for empty input', () => {
    expect(formatDateArabic('')).toBe('');
  });

  it('formatDateArabic formats a full date', () => {
    const out = formatDateArabic('2026-01-15');
    expect(out.length).toBeGreaterThan(0);
  });

  it('formatCurrency uses Latin digits in Arabic too (no mixed numerals)', () => {
    const out = formatCurrency(2987652.75);
    expect(out).toContain('2,987,652.75');
    expect(out).not.toMatch(/[٠-٩]/);
  });

  it('formatCurrency shows three decimals for the Kuwaiti, Bahraini and Omani currencies', () => {
    for (const currency of ['د.ك', 'د.ك.', ' د. ك ', 'KWD', 'kwd', 'د.ب', 'BHD', 'Bhd.', 'ر.ع', 'ر.ع.', 'OMR']) {
      const shown = [1.234, 2.345, 0.005, 10.125, 1.234 + 2.345 + 0.005 + 10.125, 5].map((n) => formatCurrency(n, currency, 'en'));
      expect(shown).toEqual(['1.234', '2.345', '0.005', '10.125', '13.709', '5.000'].map((n) => `${n} ${currency}`));
    }
    for (const currency of ['ر.ق', 'QAR', 'ر.س', 'SAR', 'د.إ', 'AED']) {
      expect(formatCurrency(1.234, currency, 'en')).toBe(`1.23 ${currency}`);
      expect(formatCurrency(5, currency, 'en')).toBe(`5 ${currency}`);
    }
  });

  it('formatShortDate uses the written month, not 07/03', () => {
    const ar = formatShortDate('2026-03-07');
    expect(ar).toContain('مارس');
    expect(ar).toContain('2026');
    expect(ar).not.toMatch(/[٠-٩]/);
    expect(formatShortDate('2026-03-07', 'en')).toBe('March 7, 2026');
  });

  it('formatCompactCurrency abbreviates millions and thousands', () => {
    expect(formatCompactCurrency(2987652.75)).toBe('2.99 مليون ر.س');
    expect(formatCompactCurrency(250000, 'SAR', 'en')).toBe('250 K SAR');
    expect(formatCompactCurrency(1234.56, 'SAR', 'en')).toBe('1,235 SAR');
    expect(formatCompactCurrency(-1500000, 'SAR', 'en')).toBe('-1.5 M SAR');
    expect(formatCompactCurrency(0)).toBe('0 ر.س');
    expect(formatCompactCurrency(999999, 'SAR', 'en')).toBe('1 M SAR');
  });

  it('shortName keeps first and family name only', () => {
    expect(shortName('عبدالرحمن بن عبدالعزيز آل عبدالكريم القحطاني')).toBe('عبدالرحمن القحطاني');
    expect(shortName('سارة علي')).toBe('سارة علي');
    expect(shortName('  أحمد  ')).toBe('أحمد');
    expect(shortName('')).toBe('');
  });

  it('formatShortDate returns empty for empty input', () => {
    expect(formatShortDate('')).toBe('');
  });

  it('formatTimeArabic returns empty for empty input', () => {
    expect(formatTimeArabic('')).toBe('');
  });

  it('formatTimeArabic formats Arabic AM/PM', () => {
    expect(formatTimeArabic('09:30:00')).toContain('ص');
    expect(formatTimeArabic('14:15:00')).toContain('م');
  });

  it('formatTimeArabic formats English AM/PM', () => {
    expect(formatTimeArabic('09:30:00', 'en')).toContain('AM');
    expect(formatTimeArabic('23:00:00', 'en')).toContain('PM');
  });

  it('getDateStringFrom returns local YYYY-MM-DD', () => {
    expect(getDateStringFrom(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(getDateStringFrom(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('getTodayDateString returns current local date', () => {
    const expected = getDateStringFrom(new Date());
    expect(getTodayDateString()).toBe(expected);
  });

  it('getCurrentTimeString returns HH:MM:SS', () => {
    expect(getCurrentTimeString()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('getPaymentMethodLabel returns Arabic labels by default', () => {
    expect(getPaymentMethodLabel('cash')).toBe('نقداً');
    expect(getPaymentMethodLabel('card')).toBe('بطاقة (جهاز الدفع)');
    expect(getPaymentMethodLabel('transfer')).toBe('تحويل بنكي (تطبيق البنك)');
  });

  it('getPaymentMethodLabel returns English labels when lang is en', () => {
    expect(getPaymentMethodLabel('cash', 'en')).toBe('Cash');
    expect(getPaymentMethodLabel('card', 'en')).toBe('Card (payment terminal)');
    expect(getPaymentMethodLabel('transfer', 'en')).toBe('Bank transfer (banking app)');
  });

  it('getPaymentMethodBadgeClass returns a class string for every method', () => {
    expect(getPaymentMethodBadgeClass('cash')).toContain('emerald');
    expect(getPaymentMethodBadgeClass('card')).toContain('blue');
    expect(getPaymentMethodBadgeClass('transfer')).toContain('slate');
  });
});
