/**
 * عرض مبلغ منسّق: الرقم بطل، والعملة أصغر وأهدأ بجانبه.
 * المبلغ كله معزول اتجاهياً (bdi) وفي سطر واحد، حتى لا تلتصق "ر.س" بالكلمة التالية
 * ولا ينقلب ترتيب الرقم والعملة داخل نص عربي.
 * @component
 */
import React from 'react';

interface MoneyProps {
  /** النص المنسّق كاملاً، مثل "2.99 مليون ر.س" أو "450 ر.س" */
  text: string;
  /** رمز العملة الموجود في آخر النص */
  currency: string;
  className?: string;
}

export const Money: React.FC<MoneyProps> = ({ text, currency, className = '' }) => {
  const suffix = ` ${currency}`;
  const hasSuffix = !!currency && text.endsWith(suffix);
  const amount = hasSuffix ? text.slice(0, -suffix.length) : text;
  return (
    <bdi className={`whitespace-nowrap ${className}`}>
      {amount}
      {hasSuffix && (
        <>
          {' '}
          <span className="text-[0.55em] font-bold text-slate-400 align-baseline">{currency}</span>
        </>
      )}
    </bdi>
  );
};
