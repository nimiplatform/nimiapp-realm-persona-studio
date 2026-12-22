import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSession,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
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

const EMPTY_SNAPSHOT: NimiAppSessionSnapshot = Object.freeze({
  identity: { status: 'checking' as const },
  runtime: { status: 'disconnected' as const },
  busy: 'none' as const,
  issue: null,
  pendingRevocation: false,
  revoked: false,
  view: null,
  webView: null,
});

type MobileAdmission = { identityKey: string; viewKey: string };

function isMobileCarrier(
  shell: NimiShellElement | null,
  session: NimiAppSession | undefined,
): boolean {
  return shell?.bootstrap.carrier === 'mobile'
    || (Boolean(session) && session?.account.kind === 'app-session');
}

function mobileAdmission(snapshot: NimiAppSessionSnapshot): MobileAdmission | null {
  if (snapshot.identity.status !== 'signed-in' || !snapshot.view?.scope) return null;
  const remote: StudioScope['client'] & Partial<Pick<RemoteRuntimeAppConnection, 'primary' | 'sourceRevision'>> = snapshot.view.scope.client;
  const bindingId = remote.primary?.bindingId;
  const revision = remote.sourceRevision;
  if (typeof bindingId !== 'string' || !bindingId.trim() || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return null;
  const identityKey = snapshot.identity.viewKey;
  return { identityKey, viewKey: JSON.stringify([identityKey, bindingId, revision]) };
}

function resolveSessionView(snapshot: NimiAppSessionSnapshot, admission: MobileAdmission | null) {
  const { identity, runtime, view } = snapshot;
  if (snapshot.revoked || identity.status !== 'signed-in') {
    return { scope: null, viewKey: null, connected: false };
  }
  if (view) {
    return { scope: view.scope, viewKey: admission?.viewKey ?? view.viewKey, connected: Boolean(view.scope) };
  }
  // Android suspends the transport in the background. Only park a previously
  // admitted editor, and never carry a connection into the suspended state.
  const suspended = runtime.status === 'recovering' || runtime.status === 'connecting'
    || (runtime.status === 'disconnected' && !runtime.reason);
  const viewKey = suspended && admission?.identityKey === identity.viewKey ? admission.viewKey : null;
  return { scope: null, viewKey, connected: false };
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

  useEffect(() => {
    if (explicitSession) {
      const sync = () => setSnapshot(explicitSession.getSnapshot());
      const unsubscribe = explicitSession.subscribe(sync);
      sync();
      return unsubscribe;
    }

    const controller = new AbortController();
    let cleanupListeners: (() => void) | undefined;

    const bindShell = (target: NimiShellElement) => {
      if (controller.signal.aborted) return;
      setShell(target);
      const sync = () => setSnapshot(target.snapshot);
      sync();
      target.addEventListener('nimi:ready', sync);
      target.addEventListener('nimi:state-change', sync);
      cleanupListeners = () => {
        target.removeEventListener('nimi:ready', sync);
        target.removeEventListener('nimi:state-change', sync);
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
  const admission = isMobile
    ? snapshot.view ? mobileAdmission(snapshot) : retainedMobile.current
    : null;
  const value = useMemo<StudioShellContextValue>(() => {
    const resolved = resolveSessionView(snapshot, admission);
    return {
      shell,
      session: explicitSession ?? shell?.session ?? null,
      snapshot,
      scope: resolved.scope,
      viewKey: resolved.viewKey,
      connected: resolved.connected,
    };
  }, [explicitSession, shell, snapshot, admission]);
  useLayoutEffect(() => {
    retainedMobile.current = value.viewKey ? admission : null;
  }, [admission, value.viewKey]);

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
