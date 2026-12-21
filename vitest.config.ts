import { defineConfig } from 'vitest/config';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// ملاحظة ويندوز: شغّل الاختبارات من مسار بحرف قرص كبير (F:\OfficeCash).
// التشغيل من مسار بحرف صغير (مثل f:\ في بعض طرفيات Git Bash) يحمّل وحدة vitest مرتين
// فتفشل كل الملفات بخطأ "failed to find the current suite".
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
