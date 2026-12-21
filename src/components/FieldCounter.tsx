/**
 * عدّاد أحرف صغير تحت الحقل: يظهر عند الاقتراب من الحد (60%) حتى يعرف المستخدم
 * الحد قبل الحفظ بدل أن يكتشفه من رسالة خطأ. يتحول للكهرماني عند بلوغ الحد.
 * @component
 */
import React from 'react';

interface FieldCounterProps {
  value: string | undefined | null;
  max: number;
}

export const FieldCounter: React.FC<FieldCounterProps> = ({ value, max }) => {
  const length = (value ?? '').length;
  if (length < Math.ceil(max * 0.6)) return null;
  const atLimit = length >= max;
  return (
    <p
      className={`text-[11px] mt-1 text-left tabular-nums ${atLimit ? 'text-amber-600 font-bold' : 'text-slate-400'}`}
      aria-live="polite"
      data-testid="field-counter"
    >
      {length}/{max}
    </p>
  );
};
