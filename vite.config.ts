import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command }) => {
  const devEnvDefine: Record<string, string> = {};
  if (command === 'serve' && !process.env.VITE_FIREBASE_API_KEY) {
    const localCfgPath = path.resolve(rootDir, 'firebase-applet-config.json');
    if (fs.existsSync(localCfgPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(localCfgPath, 'utf8')) as Record<string, string>;
        const mapping: Record<string, string> = {
          VITE_FIREBASE_API_KEY: parsed.apiKey || '',
          VITE_FIREBASE_AUTH_DOMAIN: parsed.authDomain || '',
          VITE_FIREBASE_PROJECT_ID: parsed.projectId || '',
          VITE_FIREBASE_STORAGE_BUCKET: parsed.storageBucket || '',
          VITE_FIREBASE_MESSAGING_SENDER_ID: parsed.messagingSenderId || '',
          VITE_FIREBASE_APP_ID: parsed.appId || '',
          VITE_FIREBASE_DATABASE_ID: parsed.firestoreDatabaseId || '(default)',
        };
        for (const [key, val] of Object.entries(mapping)) {
          if (!process.env[key] && val) {
            devEnvDefine[`import.meta.env.${key}`] = JSON.stringify(val);
          }
        }
      } catch {
        // Ignore malformed local config in dev
      }
    }
  }

  return {
    base: '/',
    define: devEnvDefine,
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/jspdf') || id.includes('node_modules/html2canvas')) {
              return 'vendor-pdf';
            }
            if (id.includes('node_modules/xlsx')) {
              return 'vendor-excel';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
