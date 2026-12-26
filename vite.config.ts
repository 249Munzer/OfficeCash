import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

// سياسة أمان المحتوى (CSP) تُحقن في نسخة الإنتاج فقط: خادم التطوير يحتاج سكربتات inline لـ HMR.
// تمنع تحميل أو تنفيذ أي سكربت من خارج التطبيق (حماية من حقن الشيفرة في نافذة لها صلاحية القاعدة).
const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  // معاينة التقرير: ملف PDF يصل من العملية الرئيسية ويُعرض من الذاكرة. لا إطارات من أي مصدر آخر.
  "frame-src blob:",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'officecash-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`
      );
    },
  };
}

export default defineConfig(() => {
  return {
    // Use relative paths for production builds so assets load correctly
    // when Electron loads the HTML file via file:// protocol
    base: './',
    plugins: [react(), tailwindcss(), cspPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify: file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-dom/client', 'scheduler'],
            'motion': ['motion'],
            'lucide': ['lucide-react'],
          },
        },
      },
    },
  };
});
