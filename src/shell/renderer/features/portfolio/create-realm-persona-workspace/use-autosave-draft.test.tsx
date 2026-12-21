import { renderStudioHook as renderHook, studioTestScope } from '../../../../../test/studio-scope.js';
import { StudioScopeProvider, type StudioScope } from '../../../app-shell/studio-scope.js';
import { act, cleanup, renderHook as rawRenderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { normalizeCreateRealmPersonaDraft, type CreateRealmPersonaDraftInput } from '../create-persona-draft.js';
import { initialReferenceImagePromptFromDraft } from '../persona-reference-image.js';
import { createEmptyDraft } from './draft-utils.js';
import { useAutosaveDraft } from './use-autosave-draft.js';
import type { StudioTranslator } from './types.js';

const storage = vi.hoisted(() => ({ persist: vi.fn(), history: vi.fn(), remove: vi.fn(), notify: vi.fn() }));
vi.mock('../creation-draft-store.js', () => ({
  CREATION_DRAFT_AUTOSAVE_DEBOUNCE_MS: 800,
  persistCreationDraft: storage.persist,
  dispatchCreationDraftHistoryUpdated: storage.notify,
}));
vi.mock('../creation-draft-history.js', () => ({ upsertCreationDraftHistoryEntry: storage.history, removeCreationDraftHistoryEntry: storage.remove }));
const t: StudioTranslator = (key) => key;
const setAutosave = vi.fn();
const draft: CreateRealmPersonaDraftInput = { ...createEmptyDraft(), displayName: 'Mira', greeting: 'One more chapter?' };
const params = {
  draftKey: '01M28SAN1W5EMEPCECY1K2T1NQ', draft, edited: true, draftLoadState: 'ready' as const,
  draftHistoryLabel: 'Mira', defaultWorldId: 'world-oasis', selectedWorldName: undefined, normalizedDraft: normalizeCreateRealmPersonaDraft(draft), t, setAutosave,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  storage.persist.mockImplementation(async (_scope, _key, value) => ({ ok: true, record: { ...value, updatedAt: '2026-09-12T00:00:00.000Z' } }));
  storage.history.mockResolvedValue({ ok: true });
  storage.remove.mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('flushes the latest writing when the owner leaves before the debounce completes', async () => {
  const hook = renderHook((input) => useAutosaveDraft(input), { initialProps: params });
  const latest = { ...draft, greeting: 'Wait—this book might be yours.' };
  hook.rerender({ ...params, draft: latest, normalizedDraft: normalizeCreateRealmPersonaDraft(latest) });
  await act(async () => { hook.unmount(); });
  expect(storage.persist).toHaveBeenCalledTimes(1);
  expect(storage.persist).toHaveBeenCalledWith(studioTestScope, params.draftKey, expect.objectContaining({ greeting: latest.greeting }));
  expect(storage.history).toHaveBeenCalledTimes(1);
});

it('flushes explicitly once without a duplicate timer write', async () => {
  const hook = renderHook(() => useAutosaveDraft(params));
  await act(async () => { expect(await hook.result.current()).toBe(true); });
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(storage.persist).toHaveBeenCalledTimes(1);
  expect(storage.notify).toHaveBeenCalledTimes(1);
});

it('reports a failed write so dependent AI cannot start with unsaved input', async () => {
  storage.persist.mockResolvedValue({ ok: false, failure: { kind: 'draft-persist-failed' } });
  const hook = renderHook(() => useAutosaveDraft(params));
  await act(async () => { expect(await hook.result.current()).toBe(false); });
  expect(storage.history).not.toHaveBeenCalled();
  expect(setAutosave).toHaveBeenLastCalledWith('failed', expect.any(String));
});

it('removes the stale history label when the last authored field is cleared', async () => {
  const hook = renderHook((input) => useAutosaveDraft(input), { initialProps: params });
  await act(async () => { await hook.result.current(); });
  const base = createEmptyDraft();
  const empty = { ...base, selectedWorldId: 'world-oasis', referenceImagePrompt: initialReferenceImagePromptFromDraft(base) };
  hook.rerender({ ...params, draft: empty, normalizedDraft: normalizeCreateRealmPersonaDraft(empty), draftHistoryLabel: '' });
  await act(async () => { expect(await hook.result.current()).toBe(true); });
  expect(storage.remove).toHaveBeenCalledWith(studioTestScope, params.draftKey);
  expect(storage.history).toHaveBeenCalledTimes(1);
  expect(storage.notify).toHaveBeenCalledTimes(2);
});

it.each([
  { greeting: 'Welcome to the bookshop.' },
  { selectedWorldId: 'another-world' },
  { visibility: 'unlisted' as const },
  { referenceImagePrompt: 'A portrait in charcoal' },
])('keeps an unnamed draft discoverable with %o', async (edit) => {
  const unnamed = { ...createEmptyDraft(), ...edit };
  const hook = renderHook(() => useAutosaveDraft({
    ...params, draft: unnamed, normalizedDraft: normalizeCreateRealmPersonaDraft(unnamed), draftHistoryLabel: '',
  }));
  await act(async () => { expect(await hook.result.current()).toBe(true); });
  expect(storage.history).toHaveBeenCalledWith(studioTestScope, expect.objectContaining({
    draftKey: params.draftKey, displayName: 'portfolio.localDrafts.untitled',
  }));
  expect(storage.remove).not.toHaveBeenCalled();
});

it('preserves a pending draft across transient disconnect and flushes automatically on reconnect without re-dirtying saved drafts', async () => {
  const disconnectedCtrl = new AbortController();
  disconnectedCtrl.abort(new DOMException('Disconnected', 'AbortError'));
  const disconnectedScope = { ...studioTestScope, signal: disconnectedCtrl.signal } as StudioScope;
  const reconnectedScope = { ...studioTestScope, signal: new AbortController().signal } as StudioScope;

  let currentScope: StudioScope = studioTestScope;
  let currentConnected = true;
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <StudioScopeProvider scope={currentScope} connected={currentConnected}>{children}</StudioScopeProvider>
  );

  const hook = rawRenderHook((input) => useAutosaveDraft(input), {
    initialProps: params,
    wrapper: Wrapper,
  });

  // Disconnect before the 800ms debounce timer completes.
  currentScope = disconnectedScope;
  currentConnected = false;
  hook.rerender(params);
  await act(async () => { vi.advanceTimersByTime(1000); });
  expect(storage.persist).not.toHaveBeenCalled();

  // Reconnect: the pending draft must flush automatically through the reconnected scope.
  currentScope = reconnectedScope;
  currentConnected = true;
  hook.rerender(params);
  await act(async () => { await Promise.resolve(); });
  expect(storage.persist).toHaveBeenCalledTimes(1);
  expect(storage.persist).toHaveBeenCalledWith(reconnectedScope, params.draftKey, params.draft);
  expect(setAutosave).toHaveBeenLastCalledWith('saved', null);

  // A subsequent transient disconnect on an already-saved draft must not re-mark it as saving.
  setAutosave.mockClear();
  currentScope = disconnectedScope;
  currentConnected = false;
  hook.rerender(params);
  expect(setAutosave).not.toHaveBeenCalled();
});
