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
      return { identity, runtime: { status: 'connected', scope }, busy: 'none', issue: null, pendingRevocation: false, webView: null };
    }
    const first = connected('connection-1', 'pc-a', 3);
    const { session, setSnapshot } = createFakeSession(first);
    const view = render(<StudioShellProvider session={session}><App /></StudioShellProvider>);
    const input = () => view.findByRole('textbox', { name: 'Draft' }) as Promise<HTMLTextAreaElement>;
    fireEvent.change(await input(), { target: { value: 'private draft' } });
    act(() => setSnapshot({ ...first, runtime: { status: 'disconnected' } }));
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
    act(() => setSnapshot({ ...first, pendingRevocation: true }));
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
        webView: { viewKey: 'web-view-1', scope: null },
      });
    });
    expect(view.queryByTestId('workspace-ready')).not.toBeNull();
    expect(routeUnmountSpy).not.toHaveBeenCalled();

    view.unmount();
  });
});
