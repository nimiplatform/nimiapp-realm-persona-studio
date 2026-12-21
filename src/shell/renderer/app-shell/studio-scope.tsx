import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSession,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
  type NimiShellEvents,
} from '@nimiplatform/app-shell';
import type { RemoteRuntimeAppConnection } from '@nimiplatform/sdk/runtime/remote';

export type StudioScope = NimiAppScope;

export type StudioShellContextValue = {
  readonly shell: NimiShellElement | null;
  readonly session: NimiAppSession | null;
  readonly snapshot: NimiAppSessionSnapshot;
  readonly scope: StudioScope | null;
  readonly viewKey: string | null;
  readonly connected: boolean;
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

type MobileAdmission = { identityKey: string; viewKey: string };

function isRevocationSnapshot(snapshot: NimiAppSessionSnapshot): boolean {
  return snapshot.pendingRevocation || REVOCATION_REASON_CODES.has(snapshot.issue?.reasonCode ?? '');
}

function isExplicitSignOutSnapshot(snapshot: NimiAppSessionSnapshot): boolean {
  return (
    snapshot.identity.status === 'signed-out'
    && snapshot.runtime.status === 'disconnected'
    && snapshot.runtime.reason === 'signed-out'
    && !isRevocationSnapshot(snapshot)
  );
}

function isManualDisconnectSnapshot(snapshot: NimiAppSessionSnapshot): boolean {
  return (
    snapshot.runtime.status === 'disconnected'
    && snapshot.runtime.reason === 'manual-disconnect'
  );
}

function isMobileCarrier(
  shell: NimiShellElement | null,
  session: NimiAppSession | undefined,
): boolean {
  return shell?.bootstrap.carrier === 'mobile'
    || (Boolean(session) && session?.account.kind === 'app-session');
}

function isMobileTransientDisconnectSnapshot(
  snapshot: NimiAppSessionSnapshot,
  isMobile: boolean,
): boolean {
  if (!isMobile || snapshot.webView !== null || isRevocationSnapshot(snapshot)) return false;
  if (snapshot.identity.status !== 'signed-in') return false;
  if (snapshot.runtime.status === 'disconnected') return !snapshot.runtime.reason;
  return snapshot.runtime.status === 'recovering' || snapshot.runtime.status === 'connecting';
}

function syncRevocationAndDisconnectFromSnapshot(
  snapshot: NimiAppSessionSnapshot,
  setRevoked: (value: boolean) => void,
  setNonRetainedDisconnect: (value: boolean) => void,
): void {
  if (isRevocationSnapshot(snapshot)) {
    setRevoked(true);
    setNonRetainedDisconnect(true);
    return;
  }
  if (isExplicitSignOutSnapshot(snapshot)) {
    setRevoked(false);
    setNonRetainedDisconnect(false);
    return;
  }
  if (snapshot.identity.status === 'signed-in' && snapshot.runtime.status === 'connected') {
    setRevoked(false);
    setNonRetainedDisconnect(false);
    return;
  }
  if (isManualDisconnectSnapshot(snapshot)) {
    setNonRetainedDisconnect(true);
  }
}

function applyScopeChangeDetail(
  detail: NimiShellEvents['nimi:scope-change']['detail'] | undefined,
  snapshot: NimiAppSessionSnapshot,
  isMobile: boolean,
  setRevoked: (value: boolean) => void,
  setNonRetainedDisconnect: (value: boolean) => void,
): void {
  if (!detail) {
    syncRevocationAndDisconnectFromSnapshot(snapshot, setRevoked, setNonRetainedDisconnect);
    return;
  }
  if (detail.reason === 'revoked') {
    setRevoked(true);
    setNonRetainedDisconnect(true);
    return;
  }
  if (detail.reason === 'signed-out') {
    if (!isRevocationSnapshot(snapshot)) {
      setRevoked(false);
    }
    setNonRetainedDisconnect(false);
    return;
  }
  if (detail.reason === 'manual-disconnect') {
    setNonRetainedDisconnect(true);
    return;
  }
  if (!detail.retained && detail.reason === 'session-changed') {
    setNonRetainedDisconnect(!isMobileTransientDisconnectSnapshot(snapshot, isMobile));
    return;
  }
  if (detail.reason === 'transient-disconnect') {
    setNonRetainedDisconnect(!detail.retained);
    return;
  }
  if (detail.reason === 'connected') {
    if (!isRevocationSnapshot(snapshot)) {
      setRevoked(false);
    }
    setNonRetainedDisconnect(false);
    return;
  }
  syncRevocationAndDisconnectFromSnapshot(snapshot, setRevoked, setNonRetainedDisconnect);
}

function mobileAdmission(snapshot: NimiAppSessionSnapshot): MobileAdmission | null {
  if (snapshot.identity.status !== 'signed-in' || snapshot.runtime.status !== 'connected') return null;
  const remote: StudioScope['client'] & Partial<Pick<RemoteRuntimeAppConnection, 'primary' | 'sourceRevision'>> = snapshot.runtime.scope.client;
  const bindingId = remote.primary?.bindingId;
  const revision = remote.sourceRevision;
  if (typeof bindingId !== 'string' || !bindingId.trim() || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return null;
  const identityKey = snapshot.identity.viewKey;
  return { identityKey, viewKey: JSON.stringify([identityKey, bindingId, revision]) };
}

function resolveSessionView(
  snapshot: NimiAppSessionSnapshot,
  options: {
    readonly isMobile: boolean;
    readonly revoked: boolean;
    readonly nonRetainedDisconnect: boolean;
    readonly admission: MobileAdmission | null;
  },
): { readonly scope: StudioScope | null; readonly viewKey: string | null; readonly connected: boolean } {
  if (
    options.revoked
    || isRevocationSnapshot(snapshot)
    || snapshot.identity.status !== 'signed-in'
    || isExplicitSignOutSnapshot(snapshot)
    || isManualDisconnectSnapshot(snapshot)
    || (options.nonRetainedDisconnect && snapshot.runtime.status !== 'connected')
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
    const identityKey = snapshot.identity.viewKey;
    const viewKey = options.admission?.identityKey === identityKey
      ? options.admission.viewKey
      : scope ? JSON.stringify([identityKey, scope.viewKey]) : null;
    return { scope, viewKey, connected: Boolean(scope) };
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
  const [nonRetainedDisconnect, setNonRetainedDisconnect] = useState(false);

  useEffect(() => {
    if (explicitSession) {
      const initial = explicitSession.getSnapshot();
      setRevoked(false);
      setNonRetainedDisconnect(false);
      syncRevocationAndDisconnectFromSnapshot(initial, setRevoked, setNonRetainedDisconnect);
      setSnapshot(initial);
      const currentShell = getNimiShell();
      let cleanupShell: (() => void) | undefined;
      if (currentShell) {
        setShell(currentShell);
        const onRevoked = () => {
          setRevoked(true);
          setNonRetainedDisconnect(true);
        };
        const onScopeChange = (event: NimiShellEvents['nimi:scope-change']) => {
          const next = explicitSession.getSnapshot();
          applyScopeChangeDetail(
            event.detail,
            next,
            isMobileCarrier(currentShell, explicitSession),
            setRevoked,
            setNonRetainedDisconnect,
          );
          setSnapshot(next);
        };
        currentShell.addEventListener('nimi:revoked', onRevoked);
        currentShell.addEventListener('nimi:scope-change', onScopeChange);
        cleanupShell = () => {
          currentShell.removeEventListener('nimi:revoked', onRevoked);
          currentShell.removeEventListener('nimi:scope-change', onScopeChange);
        };
      }
      const unsubscribe = explicitSession.subscribe(() => {
        const next = explicitSession.getSnapshot();
        syncRevocationAndDisconnectFromSnapshot(next, setRevoked, setNonRetainedDisconnect);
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
      const initial = target.snapshot;
      syncRevocationAndDisconnectFromSnapshot(initial, setRevoked, setNonRetainedDisconnect);
      setSnapshot(initial);
      const sync = () => {
        const next = target.snapshot;
        syncRevocationAndDisconnectFromSnapshot(next, setRevoked, setNonRetainedDisconnect);
        setSnapshot(next);
      };
      const onScopeChange = (event: NimiShellEvents['nimi:scope-change']) => {
        const next = target.snapshot;
        applyScopeChangeDetail(
          event.detail,
          next,
          isMobileCarrier(target, explicitSession),
          setRevoked,
          setNonRetainedDisconnect,
        );
        setSnapshot(next);
      };
      const onRevoked = () => {
        setRevoked(true);
        setNonRetainedDisconnect(true);
        setSnapshot(target.snapshot);
      };
      target.addEventListener('nimi:ready', sync);
      target.addEventListener('nimi:state-change', sync);
      target.addEventListener('nimi:scope-change', onScopeChange);
      target.addEventListener('nimi:revoked', onRevoked);
      cleanupListeners = () => {
        target.removeEventListener('nimi:ready', sync);
        target.removeEventListener('nimi:state-change', sync);
        target.removeEventListener('nimi:scope-change', onScopeChange);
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

  const isMobile = isMobileCarrier(shell, explicitSession);

  const retainedMobile = useRef<MobileAdmission | null>(null);
  const admission = isMobile && !snapshot.webView && snapshot.runtime.status === 'connected'
    ? mobileAdmission(snapshot)
    : retainedMobile.current;
  const value = useMemo<StudioShellContextValue>(() => {
    const resolved = resolveSessionView(snapshot, {
      isMobile,
      revoked,
      nonRetainedDisconnect,
      admission,
    });
    return {
      shell,
      session: explicitSession ?? shell?.session ?? null,
      snapshot,
      scope: resolved.scope,
      viewKey: resolved.viewKey,
      connected: resolved.connected,
    };
  }, [explicitSession, shell, snapshot, isMobile, revoked, nonRetainedDisconnect, admission]);
  useLayoutEffect(() => {
    retainedMobile.current = isMobile && !snapshot.webView && value.viewKey ? admission : null;
  }, [admission, isMobile, snapshot.webView, value.viewKey]);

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
