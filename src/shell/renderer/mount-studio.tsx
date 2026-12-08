import { createRoot } from 'react-dom/client';
import { LoadingSkeleton, NimiThemeProvider } from '@nimiplatform/kit/ui';
import type { NimiAppSession } from '@nimiplatform/app-shell';
import { lazy, Suspense } from 'react';
import { DEFAULT_DEV_RENDERER_ENTRY_IMPORT_RETRY_DELAYS_MS, createRendererEntryModuleLoader } from '@nimiplatform/kit/shell/renderer/bootstrap';
import { StudioShellProvider } from './app-shell/studio-scope.js';
import { installStudioGlobalErrorLogging } from './infra/telemetry/renderer-log.js';
import { ensureStudioI18nInitialized, translateStudioCopy } from './i18n/studio-i18n.js';
import './styles.css';

const loader = createRendererEntryModuleLoader({ retryDelaysMs: import.meta.env.DEV ? DEFAULT_DEV_RENDERER_ENTRY_IMPORT_RETRY_DELAYS_MS : [] });
const App = lazy(async () => {
  const module = await loader.load('entry:realm-persona-studio-app', () => import('./App.js'));
  return { default: module.App };
});

export function mountStudio(session?: NimiAppSession) {
  ensureStudioI18nInitialized();
  installStudioGlobalErrorLogging();
  const element = document.getElementById('root');
  if (!element) throw new Error('REALM_PERSONA_STUDIO_ROOT_MISSING');
  const root = createRoot(element);
  root.render(
    <NimiThemeProvider defaultScheme="light" defaultDensity="compact">
      <StudioShellProvider session={session}>
        <Suspense fallback={<LoadingSkeleton lines={2} aria-label={translateStudioCopy('shell.entry.loading')} />}>
          <App />
        </Suspense>
      </StudioShellProvider>
    </NimiThemeProvider>,
  );
  if (session) void session.start();
  return () => {
    session?.dispose();
    root.unmount();
  };
}
