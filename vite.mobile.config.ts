import { readFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vite';
import path from 'node:path';
import { parseAppManifestV2, projectShellBootstrapFromManifest, serializeSafeJsonForScript } from '@nimiplatform/app-tools/vite';
import base from './vite.config.js';
import { mobileAccess } from './capacitor.config.js';

const manifest = parseAppManifestV2(readFileSync(new URL('./nimi.app.yaml', import.meta.url), 'utf8'));
const bootstrap = projectShellBootstrapFromManifest(manifest, {
  carrier: 'mobile',
  officialWebBaseUrl: mobileAccess.officialWebBaseUrl,
});
const mobileShellBootstrapHtml = `<script type="application/json" id="nimi-shell-bootstrap">${serializeSafeJsonForScript(bootstrap)}</script>`;

export default defineConfig(async (environment) => {
  const config = typeof base === 'function' ? await base(environment) : await base;
  return mergeConfig(config, {
    envPrefix: ['VITE_'],
    plugins: [{
      name: 'studio-mobile-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html: string) => {
          const withEntry = html.replace('/main.tsx', '/main.mobile.tsx');
          if (/id=["']nimi-shell-bootstrap["']/iu.test(withEntry)) {
            return withEntry;
          }
          return withEntry.replace(/<head(?:\s[^>]*)?>/iu, (match) => `${match}\n    ${mobileShellBootstrapHtml}`);
        },
      },
    }],
    define: { __NIMI_APP_MOBILE_CONFIG__: JSON.stringify({ ...mobileAccess, appId: bootstrap.appId }) },
    build: { outDir: path.resolve(import.meta.dirname, 'dist-mobile') },
  });
});
