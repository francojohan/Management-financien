import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const isStandaloneOnly = process.env.VITE_STANDALONE_ONLY === 'true';
  let appVersion = '0.0.0';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'),
    ) as { version?: string };
    appVersion = pkg.version || '0.0.0';
  } catch {
    appVersion = '0.0.0';
  }
  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(isStandaloneOnly
        ? [
            {
              name: 'standalone-offline-build',
              resolveId(source: string) {
                if (source.endsWith('/FirebaseFinanceProvider') || source === './FirebaseFinanceProvider') {
                  return '\0standalone-no-firebase';
                }
                return null;
              },
              load(id: string) {
                if (id === '\0standalone-no-firebase') {
                  return 'export default function FirebaseFinanceProvider() { return null; }';
                }
                return null;
              },
              transformIndexHtml(html: string) {
                return html
                  .replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/gi, '')
                  .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/gi, '');
              },
            },
          ]
        : []),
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1600,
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
