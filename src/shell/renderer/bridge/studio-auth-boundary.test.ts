import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import { ensureNimiShellMounted, getNimiShell } from '@nimiplatform/app-shell/mobile';

// Public-entry checks complement shared app-shell lifecycle tests; they are not
// evidence of a live Host or an admitted website.
describe('Studio delegates identity and transport to @nimiplatform/app-shell', () => {
  it('keeps Desktop bridge setup separate from the hosted Web and mobile entries', () => {
    const read = (file: string) => readFileSync(join(process.cwd(), 'src/shell/renderer', file), 'utf8');
    const native = read('main.tsx');
    const web = read('main.web.tsx');
    const mobile = read('main.mobile.tsx');
    const scope = read('app-shell/studio-scope.tsx');
    const platform = read('app-shell/studio-platform.ts');
    assert.match(native, /installNimiShellRuntimeBridge/);
    assert.match(native, /mountStudio\(\)/);
    assert.match(web, /mountStudio\(\)/);
    assert.match(mobile, /ensureNimiShellMounted/);
    assert.match(mobile, /createMobileNimiAppSession/);
    assert.match(mobile, /attachSession/);
    assert.match(scope, /@nimiplatform\/app-shell/);
    assert.doesNotMatch(web, /installNimiShellRuntimeBridge|createNimiLocalAppStandardShellSurface/);
    assert.doesNotMatch(native + web + mobile + scope + platform, /@nimiplatform\/app-shell\/runtime/);
    assert.doesNotMatch(native + web + platform, /oauthLogin|tokenExchange|accessToken|refreshToken|sessionProof|launchNonce/);
    assert.doesNotMatch(platform, /createRuntimeAccountMediatedRealmTransport|createRealmFetchTransport/);
  });

  it('registers, mounts, and wires <nimi-shell> via @nimiplatform/app-shell/mobile without deadlocking', ({ onTestFinished }) => {
    // jsdom exposes the dialog element but omits native modal methods.
    const dialogProto = HTMLDialogElement.prototype;
    const missing = (['showModal', 'close'] as const).filter(name => !(name in dialogProto));
    onTestFinished(() => {
      document.body.replaceChildren();
      for (const name of missing) Reflect.deleteProperty(dialogProto, name);
    });
    for (const name of missing) {
      Object.defineProperty(dialogProto, name, {
        configurable: true,
        value(this: HTMLDialogElement) { this.open = name === 'showModal'; },
      });
    }
    document.body.innerHTML = '<div id="root"></div>';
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
    const listeners = new Set<() => void>();
    const fakeSession = {
      getSnapshot: () => currentSnapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      start: async () => {},
      dispose: () => {},
      account: {
        kind: 'app-session',
        signIn: async () => {},
        signOut: async () => {},
      },
    } as unknown as NimiAppSession;

    const shell = ensureNimiShellMounted();
    expect(shell).not.toBeNull();
    expect(customElements.get('nimi-shell')).toBeDefined();
    expect(getNimiShell()).toBe(shell);

    shell!.attachSession(fakeSession, { autoStart: false });
    expect(shell!.session).toBe(fakeSession);
    expect(shell!.shadowRoot?.querySelector('[data-shell-part="gate-card"]')).not.toBeNull();
    expect(document.getElementById('root')?.hasAttribute('inert')).toBe(true);

    const controller = new AbortController();
    const scope = {
          client: {} as never,
          features: { modelSettings: true, localAgents: false, agentManagement: false },
          signal: controller.signal,
          viewKey: 'view-1',
        };
    currentSnapshot = {
      identity: {
        status: 'signed-in',
        user: { accountId: 'acct-1', handle: 'owner', displayName: 'Owner', avatarUrl: null },
        viewKey: 'view-1',
        signal: controller.signal,
      },
      runtime: {
        status: 'connected',
        scope,
      },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      revoked: false,
      view: { viewKey: scope.viewKey, scope },
      webView: null,
    };
    for (const listener of listeners) listener();

    expect(shell!.shadowRoot?.querySelector('[data-shell-part="gate-card"]')).toBeNull();
    expect(document.getElementById('root')?.hasAttribute('inert')).toBe(false);

    const trigger = () => shell!.shadowRoot?.querySelector<HTMLButtonElement>('[data-shell-part="dock-trigger"]');
    expect(trigger()?.getAttribute('aria-expanded')).toBe('false');
    trigger()!.click();
    expect(trigger()?.getAttribute('aria-expanded')).toBe('true');
    const center = shell!.shadowRoot!.querySelector('dialog')!;
    expect(center.open).toBe(true);
    center.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(center.open).toBe(false);
    expect(trigger()?.getAttribute('aria-expanded')).toBe('false');
  });
});
