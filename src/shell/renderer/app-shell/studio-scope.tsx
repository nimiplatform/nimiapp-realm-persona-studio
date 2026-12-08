import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSession,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export type StudioScope = NimiAppScope;

export type StudioShellContextValue = {
  readonly shell: NimiShellElement | null;
  readonly session: NimiAppSession | null;
  readonly snapshot: NimiAppSessionSnapshot;
  readonly scope: StudioScope | null;
  readonly viewKey: string | null;
  readonly connected: boolean;
  readonly openModelDrawer: (slotId?: string) => void;
};

const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

const EMPTY_SNAPSHOT: NimiAppSessionSnapshot = Object.freeze({
  identity: { status: 'checking' as const },
  runtime: { status: 'disconnected' as const },
  busy: 'none' as const,
  issue: null,
  pendingRevocation: false,
  webView: null,
});

function resolveSessionView(
  snapshot: NimiAppSessionSnapshot,
  options: { readonly isMobile: boolean; readonly revoked: boolean },
): { readonly scope: StudioScope | null; readonly viewKey: string | null; readonly connected: boolean } {
  if (
    options.revoked
    || snapshot.pendingRevocation
    || REVOCATION_REASON_CODES.has(snapshot.issue?.reasonCode ?? '')
    || snapshot.identity.status !== 'signed-in'
  ) {
    return { scope: null, viewKey: null, connected: false };
  }
  if (snapshot.webView !== null) {
    const scope = snapshot.runtime.status === 'connected'
      ? snapshot.runtime.scope
      : snapshot.webView.scope;
    return {
      scope,
      viewKey: snapshot.webView.viewKey,
      connected: snapshot.runtime.status === 'connected' && Boolean(scope),
    };
  }
  if (options.isMobile) {
    if (snapshot.runtime.status === 'unavailable') {
      return { scope: null, viewKey: null, connected: false };
    }
    const scope = snapshot.runtime.status === 'connected' ? snapshot.runtime.scope : null;
    return {
      scope,
      viewKey: snapshot.identity.viewKey,
      connected: Boolean(scope),
    };
  }
  if (snapshot.runtime.status === 'connected') {
    const scope = snapshot.runtime.scope;
    return { scope, viewKey: scope.viewKey, connected: true };
  }
  return { scope: null, viewKey: null, connected: false };
}

const ShellContext = createContext<StudioShellContextValue | null>(null);
const ScopeContext = createContext<StudioScope | null>(null);
const ConnectedContext = createContext<boolean>(true);

export function StudioShellProvider({
  session: explicitSession,
  children,
}: {
  session?: NimiAppSession;
  children: ReactNode;
}) {
  const [shell, setShell] = useState<NimiShellElement | null>(() => getNimiShell());
  const [snapshot, setSnapshot] = useState<NimiAppSessionSnapshot>(() => {
    if (explicitSession) return explicitSession.getSnapshot();
    return getNimiShell()?.snapshot ?? EMPTY_SNAPSHOT;
  });
  const [revoked, setRevoked] = useState(false);

  useEffect(() => {
    if (explicitSession) {
      setRevoked(false);
      setSnapshot(explicitSession.getSnapshot());
      const currentShell = getNimiShell();
      let cleanupShell: (() => void) | undefined;
      if (currentShell && typeof currentShell.attachSession === 'function') {
        currentShell.attachSession(explicitSession, { autoStart: false });
        setShell(currentShell);
        const onRevoked = () => setRevoked(true);
        currentShell.addEventListener('nimi:revoked', onRevoked);
        cleanupShell = () => currentShell.removeEventListener('nimi:revoked', onRevoked);
      }
      const unsubscribe = explicitSession.subscribe(() => {
        const next = explicitSession.getSnapshot();
        if (next.runtime.status === 'connected' && next.identity.status === 'signed-in' && !next.pendingRevocation) {
          setRevoked(false);
        }
        setSnapshot(next);
      });
      return () => {
        unsubscribe();
        cleanupShell?.();
      };
    }

    const controller = new AbortController();
    let cleanupListeners: (() => void) | undefined;

    const bindShell = (target: NimiShellElement) => {
      if (controller.signal.aborted) return;
      setShell(target);
      setSnapshot(target.snapshot);
      const sync = () => {
        const next = target.snapshot;
        if (next.runtime.status === 'connected' && next.identity.status === 'signed-in' && !next.pendingRevocation) {
          setRevoked(false);
        }
        setSnapshot(next);
      };
      const onRevoked = () => {
        setRevoked(true);
        setSnapshot(target.snapshot);
      };
      target.addEventListener('nimi:ready', sync);
      target.addEventListener('nimi:state-change', sync);
      target.addEventListener('nimi:scope-change', sync);
      target.addEventListener('nimi:revoked', onRevoked);
      cleanupListeners = () => {
        target.removeEventListener('nimi:ready', sync);
        target.removeEventListener('nimi:state-change', sync);
        target.removeEventListener('nimi:scope-change', sync);
        target.removeEventListener('nimi:revoked', onRevoked);
      };
    };

    const existing = getNimiShell();
    if (existing?.ready) {
      bindShell(existing);
    } else {
      void waitForNimiShell({ signal: controller.signal })
        .then(bindShell)
        .catch(() => undefined);
    }

    return () => {
      controller.abort();
      cleanupListeners?.();
    };
  }, [explicitSession]);

  const isMobile = shell?.bootstrap.carrier === 'mobile'
    || (Boolean(explicitSession) && explicitSession?.account.kind === 'app-session');

  const value = useMemo<StudioShellContextValue>(() => {
    const resolved = resolveSessionView(snapshot, { isMobile, revoked });
    return {
      shell,
      session: explicitSession ?? shell?.session ?? null,
      snapshot,
      scope: resolved.scope,
      viewKey: resolved.viewKey,
      connected: resolved.connected,
      openModelDrawer: (slotId?: string) => {
        shell?.openModelDrawer(slotId);
      },
    };
  }, [explicitSession, shell, snapshot, isMobile, revoked]);

  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useStudioShell(): StudioShellContextValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error('StudioShellProvider is required.');
  return value;
}

export function StudioScopeProvider({
  scope,
  connected = true,
  children,
}: {
  scope: StudioScope;
  connected?: boolean;
  children: ReactNode;
}) {
  return (
    <ScopeContext.Provider value={scope}>
      <ConnectedContext.Provider value={connected}>{children}</ConnectedContext.Provider>
    </ScopeContext.Provider>
  );
}

export function useStudioScope(): StudioScope {
  const scope = useContext(ScopeContext);
  if (!scope) throw new Error('StudioScopeProvider is required.');
  return scope;
}

export function useStudioConnected(): boolean {
  return useContext(ConnectedContext);
}
