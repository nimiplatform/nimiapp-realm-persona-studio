import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import { StudioShellProvider, type StudioScope } from './app-shell/studio-scope.js';
import { deferred } from '../../test/studio-scope.js';

const routeMountSpy = vi.fn();
const routeUnmountSpy = vi.fn();

vi.mock('./app-shell/routes.js', async () => {
  const React = await import('react');
  return {
    AppRoutes: function MockAppRoutes() {
      React.useEffect(() => {
        routeMountSpy();
        return () => routeUnmountSpy();
      }, []);
      return <div data-testid="workspace-ready"><textarea aria-label="Draft" /></div>;
    },
  };
});

vi.mock('./app-shell/shell-layout.js', () => ({
  ShellLayout: ({ children }: { children: ReactNode }) => <div data-testid="shell-layout">{children}</div>,
}));

vi.mock('@nimiplatform/kit/ui', () => ({
  ConfirmDialog: () => null,
  LoadingSkeleton: ({ 'aria-label': ariaLabel }: { 'aria-label'?: string }) => (
    <div data-testid="loading-skeleton" aria-label={ariaLabel}>loading</div>
  ),
  NimiThemeProvider: ({ defaultScheme, children }: { defaultScheme: string; children: ReactNode }) => (
    <div data-testid="theme-provider" data-scheme={defaultScheme}>{children}</div>
  ),
  NimiToaster: () => null,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@nimiplatform/kit/telemetry/error-boundary', () => ({
  ShellErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { App } from './App.js';

function createFakeSession(initial: NimiAppSessionSnapshot): {
  session: NimiAppSession;
  setSnapshot: (next: NimiAppSessionSnapshot) => void;
} {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const session: NimiAppSession = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: async () => undefined,
    acceptCallback: async () => false,
    recheck: async () => undefined,
    connectRuntime: async () => undefined,
    cancelSignIn: () => undefined,
    disconnectRuntime: () => undefined,
    suspendRuntime: () => undefined,
    account: {
      kind: 'app-session',
      signIn: async () => undefined,
      signOut: async () => undefined,
    },
    dispose: () => undefined,
  };
  return {
    session,
    setSnapshot(next) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

describe('App reconnect recovery', () => {
  beforeEach(() => {
    routeMountSpy.mockReset();
    routeUnmountSpy.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retains Android drafts only for the verified identity, primary binding and source revision', async () => {
    const identity = {
      status: 'signed-in' as const, user: null, viewKey: 'alice', signal: new AbortController().signal,
    };
    function connected(viewKey: string, bindingId?: string, sourceRevision?: number): NimiAppSessionSnapshot {
      const scope = {
        client: { primary: { bindingId }, sourceRevision, storage: { readJson: async () => ({ value: { scheme: 'light' } }) } },
        signal: new AbortController().signal, viewKey,
      } as unknown as StudioScope;
      return { identity, runtime: { status: 'connected', scope }, busy: 'none', issue: null, pendingRevocation: false, revoked: false, view: { viewKey, scope }, webView: null };
    }
    const first = connected('connection-1', 'pc-a', 3);
    const { session, setSnapshot } = createFakeSession(first);
    const view = render(<StudioShellProvider session={session}><App /></StudioShellProvider>);
    const input = () => view.findByRole('textbox', { name: 'Draft' }) as Promise<HTMLTextAreaElement>;
    fireEvent.change(await input(), { target: { value: 'private draft' } });
    act(() => setSnapshot({ ...first, view: null, runtime: { status: 'disconnected' } }));
    act(() => setSnapshot(connected('connection-2', 'pc-a', 3)));
    expect((await input()).value).toBe('private draft');
    for (const next of [
      connected('connection-3', 'pc-b', 3),
      connected('connection-4', 'pc-b', 4),
      connected('connection-5', 'pc-b'),
      connected('connection-6', 'pc-b'),
      connected('connection-7', 'pc-b', 4),
      { ...connected('connection-8', 'pc-b', 4), identity: { ...identity, viewKey: 'bob' } },
    ]) {
      act(() => setSnapshot(next));
      const field = await input();
      expect(field.value).toBe('');
      fireEvent.change(field, { target: { value: 'new private draft' } });
    }
    act(() => setSnapshot({ ...first, pendingRevocation: true, revoked: true, view: null }));
    expect(view.queryByRole('textbox')).toBeNull();
    view.unmount();
  });

  it('recovers initial theme read after scopeA aborts mid-load and scopeB reconnects without staying stuck on skeleton', async () => {
    const readADeferred = deferred<{ value: unknown; sizeBytes: number }>();
    const readA = vi.fn(() => readADeferred.promise);
    const readB = vi.fn(async () => ({ value: { scheme: 'dark' }, sizeBytes: 18 }));

    const ctrlA = new AbortController();
    const ctrlB = new AbortController();
    const scopeA = {
      client: { storage: { readJson: readA, writeJson: vi.fn(), removeJson: vi.fn() } },
      signal: ctrlA.signal,
      viewKey: 'web-view-1',
    } as unknown as StudioScope;
    const scopeB = {
      client: { storage: { readJson: readB, writeJson: vi.fn(), removeJson: vi.fn() } },
      signal: ctrlB.signal,
      viewKey: 'web-view-1',
    } as unknown as StudioScope;

    const identity = {
      status: 'signed-in' as const,
      user: { displayName: 'Creator', accountId: 'acct-1' },
      viewKey: 'web-view-1',
      signal: new AbortController().signal,
    };

    const { session, setSnapshot } = createFakeSession({
      identity,
      runtime: { status: 'connected', scope: scopeA },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: { viewKey: 'web-view-1', scope: scopeA },
      webView: { viewKey: 'web-view-1', scope: scopeA },
    });

    const view = render(
      <StudioShellProvider session={session}>
        <App />
      </StudioShellProvider>,
    );

    // Initial load starts reading theme from scopeA and shows skeleton.
    await waitFor(() => {
      expect(readA).toHaveBeenCalledTimes(1);
    });
    expect(view.queryByTestId('loading-skeleton')).not.toBeNull();
    expect(view.queryByTestId('workspace-ready')).toBeNull();

    // Transient disconnect aborts scopeA before its theme read settles.
    act(() => {
      ctrlA.abort();
      setSnapshot({
        identity,
        runtime: { status: 'recovering' },
        busy: 'none',
        issue: null,
        pendingRevocation: false,
        revoked: false,
        view: { viewKey: 'web-view-1', scope: null },
        webView: { viewKey: 'web-view-1', scope: null },
      });
    });
    await act(async () => {
      readADeferred.resolve({ value: { scheme: 'light' }, sizeBytes: 19 });
      await Promise.resolve();
    });
    expect(view.queryByTestId('loading-skeleton')).not.toBeNull();
    expect(view.queryByTestId('workspace-ready')).toBeNull();

    // Reconnect with scopeB: initial theme read retries and mounts the workspace.
    act(() => {
      setSnapshot({
        identity,
        runtime: { status: 'connected', scope: scopeB },
        busy: 'none',
        issue: null,
        pendingRevocation: false,
        revoked: false,
        view: { viewKey: 'web-view-1', scope: scopeB },
        webView: { viewKey: 'web-view-1', scope: scopeB },
      });
    });

    await waitFor(() => {
      expect(view.queryByTestId('workspace-ready')).not.toBeNull();
    });
    expect(readB).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('theme-provider').getAttribute('data-scheme')).toBe('dark');
    expect(routeMountSpy).toHaveBeenCalledTimes(1);

    // Subsequent transient disconnect/reconnect preserves mounted workspace and router.
    act(() => {
      setSnapshot({
        identity,
        runtime: { status: 'recovering' },
        busy: 'none',
        issue: null,
        pendingRevocation: false,
        revoked: false,
        view: { viewKey: 'web-view-1', scope: null },
        webView: { viewKey: 'web-view-1', scope: null },
      });
    });
    expect(view.queryByTestId('workspace-ready')).not.toBeNull();
    expect(routeUnmountSpy).not.toHaveBeenCalled();

    view.unmount();
  });

  it('clears revoked latch on explicit signed-out, handles 0.28 retained/reason scope-change, and retires on manual-disconnect or viewKey switch', async () => {
    const createPersonaSpy = vi.fn();
    const makeScope = (viewKey: string) => ({
      client: {
        storage: { readJson: async () => ({ value: { scheme: 'light' }, sizeBytes: 18 }), writeJson: vi.fn(), removeJson: vi.fn() },
        realm: { personaCharacter: { create: createPersonaSpy } },
      },
      features: { modelSettings: true, localAgents: false, agentManagement: false },
      signal: new AbortController().signal,
      viewKey,
    }) as unknown as StudioScope;

    const aliceIdentity = {
      status: 'signed-in' as const,
      user: { displayName: 'Alice', accountId: 'acct-alice' },
      viewKey: 'alice-view',
      signal: new AbortController().signal,
    };
    const bobIdentity = {
      status: 'signed-in' as const,
      user: { displayName: 'Bob', accountId: 'acct-bob' },
      viewKey: 'bob-view',
      signal: new AbortController().signal,
    };

    const scopeAlice = makeScope('alice-view');
    let currentSnapshot: NimiAppSessionSnapshot = {
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: null,
      webView: null,
    };

    const shell = document.createElement('nimi-shell') as HTMLElement & {
      ready: boolean;
      snapshot: NimiAppSessionSnapshot;
      bootstrap: { carrier: string };
      session: null;
    };
    Object.defineProperties(shell, {
      ready: { configurable: true, get: () => true },
      snapshot: { configurable: true, get: () => currentSnapshot },
      bootstrap: { configurable: true, get: () => ({ carrier: 'hosted-web' }) },
      session: { configurable: true, get: () => null },
    });
    document.body.appendChild(shell);

    try {
      const view = render(
        <StudioShellProvider>
          <App />
        </StudioShellProvider>,
      );

      // Signed-out / canceled login keeps private workspace unmounted and never creates a Realm identity.
      expect(view.queryByTestId('workspace-ready')).toBeNull();
      expect(createPersonaSpy).not.toHaveBeenCalled();

      // Connect Alice.
      act(() => {
        currentSnapshot = {
          identity: aliceIdentity,
          runtime: { status: 'connected', scope: scopeAlice },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: { viewKey: 'alice-view', scope: scopeAlice },
          webView: { viewKey: 'alice-view', scope: scopeAlice },
        };
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: scopeAlice, viewKey: 'alice-view', retained: false, reason: 'connected' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      const draftBox = () => view.findByRole('textbox', { name: 'Draft' }) as Promise<HTMLTextAreaElement>;
      fireEvent.change(await draftBox(), { target: { value: 'Alice draft' } });

      // Transient disconnect (retained: true) keeps workspace and draft intact.
      act(() => {
        currentSnapshot = {
          identity: aliceIdentity,
          runtime: { status: 'recovering' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: { viewKey: 'alice-view', scope: null },
          webView: { viewKey: 'alice-view', scope: null },
        };
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: 'alice-view', retained: true, reason: 'transient-disconnect' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      expect((await draftBox()).value).toBe('Alice draft');

      // Revocation immediately retires the private workspace and latches revoked.
      act(() => {
        currentSnapshot = {
          identity: aliceIdentity,
          runtime: { status: 'unavailable' },
          busy: 'none',
          issue: { area: 'runtime', message: 'Paused', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' },
          pendingRevocation: false,
          revoked: true,
          view: null,
          webView: null,
        };
        shell.dispatchEvent(new CustomEvent('nimi:revoked', { detail: { reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' } }));
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      expect(view.queryByRole('textbox')).toBeNull();

      // Explicit signed-out clears the revoked latch.
      act(() => {
        currentSnapshot = {
          identity: { status: 'signed-out' },
          runtime: { status: 'disconnected', reason: 'signed-out' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: null,
          webView: null,
        };
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      expect(view.queryByRole('textbox')).toBeNull();

      // Subsequent sign-in as Bob mounts a clean private view with zero Alice draft bleed.
      const scopeBob = makeScope('bob-view');
      act(() => {
        currentSnapshot = {
          identity: bobIdentity,
          runtime: { status: 'connected', scope: scopeBob },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: { viewKey: 'bob-view', scope: scopeBob },
          webView: { viewKey: 'bob-view', scope: scopeBob },
        };
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: scopeBob, viewKey: 'bob-view', retained: false, reason: 'connected' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      expect((await draftBox()).value).toBe('');
      fireEvent.change(await draftBox(), { target: { value: 'Bob draft' } });

      // Explicit manual-disconnect (retained: false) retires the private view cleanly.
      act(() => {
        currentSnapshot = {
          identity: bobIdentity,
          runtime: { status: 'disconnected', reason: 'manual-disconnect' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: null,
          webView: null,
        };
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'manual-disconnect' },
        }));
        shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: currentSnapshot } }));
      });
      expect(view.queryByRole('textbox')).toBeNull();
      expect(createPersonaSpy).not.toHaveBeenCalled();

      view.unmount();
    } finally {
      shell.remove();
    }
  });

  it('retires mobile workspace on explicit manual-disconnect and clears revoked latch on explicit signed-out', async () => {
    const identity = {
      status: 'signed-in' as const, user: null, viewKey: 'alice', signal: new AbortController().signal,
    };
    const makeConnected = (viewKey: string): NimiAppSessionSnapshot => {
      const scope = {
          client: { primary: { bindingId: 'pc-a' }, sourceRevision: 3, storage: { readJson: async () => ({ value: { scheme: 'light' } }) } },
          signal: new AbortController().signal,
          viewKey,
        } as unknown as StudioScope;
      return { identity, runtime: { status: 'connected', scope }, busy: 'none', issue: null, pendingRevocation: false, revoked: false, view: { viewKey, scope }, webView: null };
    };

    const { session, setSnapshot } = createFakeSession(makeConnected('conn-1'));
    const view = render(<StudioShellProvider session={session}><App /></StudioShellProvider>);
    const input = () => view.findByRole('textbox', { name: 'Draft' }) as Promise<HTMLTextAreaElement>;
    fireEvent.change(await input(), { target: { value: 'mobile draft' } });

    // Explicit manual-disconnect must retire the mobile view instead of retaining the old admission.
    act(() => setSnapshot({
      identity,
      runtime: { status: 'disconnected', reason: 'manual-disconnect' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: null,
      webView: null,
    }));
    expect(view.queryByRole('textbox')).toBeNull();

    // Pending revocation followed by explicit signed-out clears latch so reconnection mounts cleanly.
    act(() => setSnapshot({ ...makeConnected('conn-2'), pendingRevocation: true, revoked: true, view: null }));
    expect(view.queryByRole('textbox')).toBeNull();
    act(() => setSnapshot({
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: null,
      webView: null,
    }));
    expect(view.queryByRole('textbox')).toBeNull();
    act(() => setSnapshot(makeConnected('conn-3')));
    expect((await input()).value).toBe('');

    view.unmount();
  });

  it('preserves unsaved Android drafts when <nimi-shell> emits session-changed on background suspend while still retiring on manual-disconnect, revoked, and signed-out', async () => {
    const identity = {
      status: 'signed-in' as const, user: null, viewKey: 'alice', signal: new AbortController().signal,
    };
    const makeConnected = (viewKey: string, bindingId = 'pc-a', sourceRevision = 3): NimiAppSessionSnapshot => {
      const scope = {
          client: { primary: { bindingId }, sourceRevision, storage: { readJson: async () => ({ value: { scheme: 'light' } }) } },
          signal: new AbortController().signal,
          viewKey,
        } as unknown as StudioScope;
      return { identity, runtime: { status: 'connected', scope }, busy: 'none', issue: null, pendingRevocation: false, revoked: false, view: { viewKey, scope }, webView: null };
    };

    const first = makeConnected('conn-1');
    const { session, setSnapshot } = createFakeSession(first);
    const shell = document.createElement('nimi-shell') as HTMLElement & {
      ready: boolean;
      snapshot: NimiAppSessionSnapshot;
      bootstrap: { carrier: string };
      session: NimiAppSession;
    };
    Object.defineProperties(shell, {
      ready: { configurable: true, get: () => true },
      snapshot: { configurable: true, get: () => session.getSnapshot() },
      bootstrap: { configurable: true, get: () => ({ carrier: 'mobile' }) },
      session: { configurable: true, get: () => session },
    });
    document.body.appendChild(shell);

    try {
      const view = render(<StudioShellProvider session={session}><App /></StudioShellProvider>);
      const input = () => view.findByRole('textbox', { name: 'Draft' }) as Promise<HTMLTextAreaElement>;
      fireEvent.change(await input(), { target: { value: 'unsaved android draft' } });

      // Android background suspend / transient peer close: webView is null so <nimi-shell> emits session-changed with retained: false.
      act(() => {
        setSnapshot({ ...first, view: null, runtime: { status: 'disconnected' } });
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'session-changed' },
        }));
      });
      expect((await input()).value).toBe('unsaved android draft');

      // Reconnecting to the same admitted PC & revision keeps the draft mounted without remounting.
      act(() => {
        const reconnected = makeConnected('conn-2', 'pc-a', 3);
        setSnapshot(reconnected);
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: {
            scope: reconnected.runtime.status === 'connected' ? reconnected.runtime.scope : null,
            viewKey: 'conn-2',
            retained: false,
            reason: 'connected',
          },
        }));
      });
      expect((await input()).value).toBe('unsaved android draft');
      expect(routeUnmountSpy).not.toHaveBeenCalled();

      // Explicit manual-disconnect still retires the mobile view.
      act(() => {
        setSnapshot({ ...first, view: null, runtime: { status: 'disconnected', reason: 'manual-disconnect' } });
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'manual-disconnect' },
        }));
      });
      expect(view.queryByRole('textbox')).toBeNull();

      // Reconnect, then test revocation -> explicit signed-out clears latch -> clean fresh mount.
      act(() => {
        const reconnected = makeConnected('conn-3', 'pc-a', 3);
        setSnapshot(reconnected);
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: {
            scope: reconnected.runtime.status === 'connected' ? reconnected.runtime.scope : null,
            viewKey: 'conn-3',
            retained: false,
            reason: 'connected',
          },
        }));
      });
      fireEvent.change(await input(), { target: { value: 'after reconnect' } });

      act(() => {
        setSnapshot({
          ...first,
          revoked: true, view: null,
          runtime: { status: 'unavailable' },
          issue: { area: 'runtime', message: 'Paused', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' },
        });
        shell.dispatchEvent(new CustomEvent('nimi:revoked', { detail: { reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' } }));
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
        }));
      });
      expect(view.queryByRole('textbox')).toBeNull();

      act(() => {
        setSnapshot({
          identity: { status: 'signed-out' },
          runtime: { status: 'disconnected', reason: 'signed-out' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          revoked: false,
          view: null,
          webView: null,
        });
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
        }));
      });
      expect(view.queryByRole('textbox')).toBeNull();

      act(() => {
        const fresh = makeConnected('conn-4', 'pc-a', 3);
        setSnapshot(fresh);
        shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
          detail: {
            scope: fresh.runtime.status === 'connected' ? fresh.runtime.scope : null,
            viewKey: 'conn-4',
            retained: false,
            reason: 'connected',
          },
        }));
      });
      expect((await input()).value).toBe('');

      view.unmount();
    } finally {
      shell.remove();
    }
  });
});
