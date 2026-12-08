import { readFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vite';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { NimiDeclaredAiSlot, NimiShellBootstrap } from '@nimiplatform/app-shell';
import base from './vite.config.js';
import { mobileAccess } from './capacitor.config.js';

function loadMobileShellBootstrap(): NimiShellBootstrap {
  const manifest = parseYaml(readFileSync(path.resolve(import.meta.dirname, 'nimi.app.yaml'), 'utf8')) as {
    app_id?: string;
    public_slug?: string;
    surface_tone?: 'light' | 'dark' | 'auto';
    access_mode?: 'auth-required' | 'guest-preview';
    locales?: { en?: { display_name?: string; summary?: string } };
    ai_slots?: Array<{
      slot_id: string;
      capability_contract: string;
      label?: string;
      description?: string;
      required?: boolean;
      local_only?: boolean;
      allowed_routes?: Array<'local' | 'external' | 'cloud'>;
      required_features?: string[];
    }>;
  };
  const aiSlots: NimiDeclaredAiSlot[] = (manifest.ai_slots ?? []).map((slot) => ({
    slotId: slot.slot_id,
    capabilityContract: slot.capability_contract,
    ...(slot.label ? { label: slot.label } : {}),
    ...(slot.description ? { description: slot.description } : {}),
    ...(slot.required !== undefined ? { required: slot.required } : {}),
    ...(slot.local_only !== undefined ? { localOnly: slot.local_only } : {}),
    ...(slot.allowed_routes ? { allowedRoutes: slot.allowed_routes } : {}),
    ...(slot.required_features ? { requiredFeatures: slot.required_features } : {}),
  }));
  return {
    appId: manifest.app_id ?? mobileAccess.appId,
    ...(manifest.public_slug ? { slug: manifest.public_slug } : {}),
    ...(manifest.locales?.en?.display_name ? { displayName: manifest.locales.en.display_name } : {}),
    ...(manifest.locales?.en?.summary ? { description: manifest.locales.en.summary } : {}),
    accessMode: manifest.access_mode ?? 'auth-required',
    surfaceTone: manifest.surface_tone ?? 'auto',
    aiSlots,
    carrier: 'mobile',
  };
}

function serializeBootstrapJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/&/gu, '\\u0026')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
}

export default defineConfig(async (environment) => {
  const config = typeof base === 'function' ? await base(environment) : await base;
  const mobileBootstrap = loadMobileShellBootstrap();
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
          const bootstrapTag = `<script type="application/json" id="nimi-shell-bootstrap">${serializeBootstrapJson(mobileBootstrap)}</script>`;
          return withEntry.replace(/<head(?:\s[^>]*)?>/iu, (match) => `${match}\n    ${bootstrapTag}`);
        },
      },
    }],
    define: { __NIMI_APP_MOBILE_CONFIG__: JSON.stringify(mobileAccess) },
    build: { outDir: path.resolve(import.meta.dirname, 'dist-mobile') },
  });
});
