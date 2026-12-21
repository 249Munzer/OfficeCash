/**
 * Toast Container - حاوية عرض الإشعارات
 * تعرض جميع الإشعارات النشطة أعلى منتصف الشاشة
 */

import { AnimatePresence } from 'motion/react';
import { useToast } from './useToast';
import { ToastItem } from './ToastItem';

export function ToastContainer() {
  const { toasts, removeToast } = useToast();

  return (
    // أعلى منتصف الشاشة: بعيداً عن أزرار الحفظ أسفل النوافذ حتى لا يغطيها الإشعار
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] flex flex-col items-center gap-2 pointer-events-none">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => (
          <div key={toast.id} className="pointer-events-auto">
            <ToastItem toast={toast} onRemove={removeToast} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}