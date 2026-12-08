import { defineConfig, mergeConfig } from 'vite';
import path from 'node:path';
import base from './vite.config.js';

const webOutDir = path.resolve(import.meta.dirname, 'dist-web');

export default defineConfig(async (environment) => {
  const config = typeof base === 'function' ? await base(environment) : await base;
  return mergeConfig(config, {
    envPrefix: ['VITE_'],
    plugins: [
      {
        name: 'persona-studio-web-entry',
        transformIndexHtml: {
          order: 'pre',
          handler: (html: string) => html.replace('/main.tsx', '/main.web.tsx'),
        },
      },
    ],
    build: { outDir: webOutDir },
  });
});
