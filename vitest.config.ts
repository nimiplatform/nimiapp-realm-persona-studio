import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { availableParallelism } from 'node:os';

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
    // Several full workspace renders in parallel can starve the timers
    // used by user interactions. Keep their real assertion deadlines.
    maxWorkers: Math.min(availableParallelism(), 4),
    // Use jsdom's per-window storage, not Node 24's file-backed global.
    execArgv: ['--no-experimental-webstorage'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    env: { TZ: 'UTC' },
    // Apply this app's React aliases to linked Kit's UI dependencies too.
    server: { deps: { inline: [/@radix-ui/, /motion/] } },
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'scheduler'],
    alias: [
      { find: 'react/jsx-dev-runtime', replacement: path.resolve(import.meta.dirname, 'node_modules/react/jsx-dev-runtime.js') },
      { find: 'react/jsx-runtime', replacement: path.resolve(import.meta.dirname, 'node_modules/react/jsx-runtime.js') },
      { find: 'react-dom/client', replacement: path.resolve(import.meta.dirname, 'node_modules/react-dom/client.js') },
      { find: 'react-dom', replacement: path.resolve(import.meta.dirname, 'node_modules/react-dom/index.js') },
      { find: 'react', replacement: path.resolve(import.meta.dirname, 'node_modules/react/index.js') },
      { find: '@renderer', replacement: path.resolve(import.meta.dirname, 'src/shell/renderer') },
      { find: '@tauri-apps/api/core', replacement: path.resolve(import.meta.dirname, 'node_modules/@tauri-apps/api/core.js') },
    ],
  },
});
