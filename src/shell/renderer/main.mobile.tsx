import type { NimiRemoteAppConfig } from '@nimiplatform/app-shell';
import { createMobileNimiAppSession, ensureNimiShellMounted } from '@nimiplatform/app-shell/mobile';
import { mountStudio } from './mount-studio.js';

declare const __NIMI_APP_MOBILE_CONFIG__: Omit<NimiRemoteAppConfig, 'fetch' | 'credentialMode'>;
// @nimi-authority: rule.realm-persona-studio.core.r015
const shell = ensureNimiShellMounted();
if (!shell) throw new Error('Studio requires a mounted document.');
const session = createMobileNimiAppSession(__NIMI_APP_MOBILE_CONFIG__);
shell.attachSession(session, { autoStart: false });
const dispose = mountStudio(session);
if (import.meta.hot) import.meta.hot.dispose(dispose);
