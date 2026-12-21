import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetThrottle } from '../lib/auth/loginThrottle';

afterEach(() => {
  cleanup();
  // عدّاد محاولات الدخول الخاطئة يُحفظ في localStorage؛ نصفّره حتى لا يتسرب بين الاختبارات
  resetThrottle();
});
