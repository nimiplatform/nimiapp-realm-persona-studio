import { useEffect, useRef, useState } from 'react';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { NimiThemeProvider, NimiToaster, TooltipProvider, LoadingSkeleton } from '@nimiplatform/kit/ui';
import { ShellErrorBoundary } from '@nimiplatform/kit/telemetry/error-boundary';
import type { NimiThemeScheme } from '@nimiplatform/kit/ui';
import { AppRoutes } from './app-shell/routes.js';
import { ShellLayout } from './app-shell/shell-layout.js';
import { StudioScopeProvider, useStudioShell, type StudioScope } from './app-shell/studio-scope.js';
import { createStudioQueryClient } from './infra/query-client.js';
import { useStudioI18n } from './i18n/use-studio-i18n.js';
import { StudioNavigationGuardProvider } from './app-shell/studio-navigation-guard.js';
import { readStoredThemeScheme } from './app-shell/theme-scheme.js';

const DISCONNECTED_SIGNAL = (() => {
  const controller = new AbortController();
  controller.abort(new DOMException('Reconnecting to Nimi Runtime', 'AbortError'));
  return controller.signal;
})();

export function App() {
  const { t } = useStudioI18n();
  return (
    <ShellErrorBoundary appName={t('app.name')} fallbackTitle={t('shell.error.title')} fallbackHint={t('shell.error.hint')}>
      <StudioAccessHost />
    </ShellErrorBoundary>
  );
}

function StudioAccessHost() {
  const { t } = useStudioI18n();
  const { scope, viewKey, connected } = useStudioShell();
  const retainedRef = useRef<{ viewKey: string; scope: StudioScope } | null>(null);
  if (viewKey && scope) {
    retainedRef.current = { viewKey, scope };
  } else if (!viewKey || retainedRef.current?.viewKey !== viewKey) {
    retainedRef.current = null;
  }
  const initialScope = viewKey && retainedRef.current?.viewKey === viewKey
    ? retainedRef.current.scope
    : null;
  if (!viewKey || !initialScope) return <LoadingSkeleton lines={2} aria-label={t('shell.entry.loading')} />;
  return (
    <ConnectedStudio
      key={viewKey}
      viewKey={viewKey}
      initialScope={initialScope}
      liveScope={scope}
      connected={connected}
    />
  );
}

function ConnectedStudio({
  viewKey,
  initialScope,
  liveScope,
  connected,
}: {
  viewKey: string;
  initialScope: StudioScope;
  liveScope: StudioScope | null;
  connected: boolean;
}) {
  const { t } = useStudioI18n();
  const liveScopeRef = useRef<StudioScope | null>(liveScope);
  liveScopeRef.current = liveScope;
  const fallbackScopeRef = useRef<StudioScope>(initialScope);
  if (liveScope) fallbackScopeRef.current = liveScope;
  const [sessionScope] = useState<StudioScope>(() => ({
    get client() {
      return (liveScopeRef.current ?? fallbackScopeRef.current).client;
    },
    get features() {
      return (liveScopeRef.current ?? fallbackScopeRef.current).features;
    },
    get signal() {
      return liveScopeRef.current ? liveScopeRef.current.signal : DISCONNECTED_SIGNAL;
    },
    viewKey,
  }));
  const [scheme, setScheme] = useState<NimiThemeScheme | null>(null);
  const [queryClient] = useState(createStudioQueryClient);
  const [router] = useState(() => createHashRouter([
    { path: '*', element: <StudioNavigationGuardProvider><ShellLayout><AppRoutes /></ShellLayout></StudioNavigationGuardProvider> },
  ]));
  useEffect(() => {
    return () => {
      void queryClient.cancelQueries();
      queryClient.clear();
      router.dispose();
      history.replaceState(history.state, '', location.pathname + location.search);
    };
  }, [queryClient, router]);
  useEffect(() => {
    if (scheme !== null || !connected || !liveScope) return;
    let live = true;
    void readStoredThemeScheme(sessionScope).then((value) => {
      if (live && !sessionScope.signal.aborted) setScheme(value ?? 'light');
    });
    return () => {
      live = false;
    };
  }, [sessionScope, liveScope, connected, scheme]);
  if (!scheme) return <LoadingSkeleton lines={2} aria-label={t('shell.entry.loading')} />;
  return (
    <StudioScopeProvider scope={sessionScope} connected={connected}>
      <NimiThemeProvider defaultScheme={scheme} defaultDensity="compact">
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <RouterProvider router={router} />
            <NimiToaster />
          </TooltipProvider>
        </QueryClientProvider>
      </NimiThemeProvider>
    </StudioScopeProvider>
  );
}
