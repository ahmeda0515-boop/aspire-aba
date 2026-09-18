import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;
// PORT is only required for the dev/preview server, not for production builds
const port = rawPort ? Number(rawPort) : 3000;
if (rawPort && (Number.isNaN(port) || port <= 0)) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// BASE_PATH defaults to "/" for production builds (e.g. Firebase Hosting)
const basePath = process.env.BASE_PATH ?? "/";
const appOrigin = process.env.ASPIRE_APP_ORIGIN ?? "";
const e2eApiTarget = process.env.PORTIA_SITE_E2E_API_TARGET?.trim();

function resolveClerkPublishableKey(command: 'build' | 'serve'): string {
  const external = process.env.ASPIRE_CLERK_SOURCE === 'external';
  const key = external
    ? command === 'build'
      ? process.env.EXTERNAL_CLERK_LIVE_PUBLISHABLE_KEY
      : process.env.EXTERNAL_CLERK_TEST_PUBLISHABLE_KEY
    : process.env.CLERK_PUBLISHABLE_KEY;

  if (!key) {
    throw new Error(
      external
        ? `Missing external Clerk ${command === 'build' ? 'Production' : 'Development'} publishable key`
        : 'Missing CLERK_PUBLISHABLE_KEY',
    );
  }
  return key;
}

export default defineConfig(async ({ command }) => {
  const clerkPublishableKey = resolveClerkPublishableKey(command);

  return {
    base: basePath,
    define: {
      'import.meta.env.VITE_CLERK_PUBLISHABLE_KEY': JSON.stringify(
        clerkPublishableKey,
      ),
      'import.meta.env.VITE_CLERK_SOURCE': JSON.stringify(
        process.env.ASPIRE_CLERK_SOURCE === 'external'
          ? 'external'
          : 'managed',
      ),
      'import.meta.env.VITE_ASPIRE_APP_ORIGIN': JSON.stringify(appOrigin),
    },
    plugins: [
      react(),
      tailwindcss({ optimize: false }),
      runtimeErrorOverlay(),
      ...(process.env.NODE_ENV !== 'production' &&
      process.env.REPL_ID !== undefined
        ? [
            await import('@replit/vite-plugin-cartographer').then((m) =>
              m.cartographer({
                root: path.resolve(import.meta.dirname, '..'),
              }),
            ),
            await import('@replit/vite-plugin-dev-banner').then((m) =>
              m.devBanner(),
            ),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, 'src'),
        '@assets': path.resolve(
          import.meta.dirname,
          '..',
          '..',
          'attached_assets',
        ),
      },
      dedupe: ['react', 'react-dom'],
    },
    root: path.resolve(import.meta.dirname),
    build: {
      outDir: path.resolve(import.meta.dirname, 'dist/public'),
      emptyOutDir: true,
    },
    server: {
      port,
      strictPort: true,
      host: '0.0.0.0',
      allowedHosts: true,
      fs: {
        strict: true,
      },
      ...(e2eApiTarget
        ? {
            proxy: {
              '/api': {
                target: e2eApiTarget,
                changeOrigin: true,
              },
            },
          }
        : {}),
    },
    preview: {
      port,
      host: '0.0.0.0',
      allowedHosts: true,
    },
  };
});
