import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@nimiplatform/kit/ui';
import { StudioTestProviders, createStudioTestScope } from '../../../../../test/studio-scope.js';
import { StudioNavigationGuardProvider } from '../../../app-shell/studio-navigation-guard.js';
import { ensureStudioI18nInitialized } from '../../../i18n/studio-i18n.js';
import { PersonaListPage } from '../../persona-list/persona-list-page.js';
import { PersonaCreatePage } from '../../persona-create/persona-create-page.js';
import { persona, world } from '../portfolio-client.test-helpers.js';
import { getCreationDraftStoragePath, persistCreationDraft } from '../creation-draft-store.js';
import { CREATION_DRAFT_HISTORY_STORAGE_PATH, upsertCreationDraftHistoryEntry } from '../creation-draft-history.js';
import { createEmptyDraft } from './draft-utils.js';

const key = '01J00000000000000000000001';
const draft = {
  ...createEmptyDraft(), displayName: 'Mira', handle: 'mira', concept: 'A midnight bookseller',
  description: 'Meet the night bookseller', greeting: 'One more page?', ruleText: 'Listen first.',
  speechSupplement: 'Use short sentences.', boundarySupplement: 'Never pry.',
  personaArchetype: 'CARING' as const, selectedWorldId: world.id,
};
function setup() {
  const docs = new Map<string, unknown>();
  const listOwned = vi.fn().mockResolvedValue({ items: [] });
  const create = vi.fn().mockResolvedValue({ ...persona, visibility: 'private' });
  const getOwned = vi.fn().mockResolvedValue({ ...persona, visibility: 'private' });
  const getWorld = vi.fn().mockResolvedValue(world);
  const scope = createStudioTestScope({
    realm: {
      personaCharacter: { listOwned, create, getOwned },
      worldCore: { list: async () => [world], get: getWorld },
    },
    storage: {
      readJson: async (path: string) => {
        if (!docs.has(path)) throw { code: 'not-found' };
        return { value: docs.get(path) };
      },
      writeJson: async (path: string, value: unknown) => { docs.set(path, value); return { value }; },
      removeJson: async (path: string) => docs.delete(path),
    },
  });
  async function saveDraft() {
    const result = await persistCreationDraft(scope, key, draft);
    if (!result.ok) throw new Error('Draft was not persisted.');
    await upsertCreationDraftHistoryEntry(scope, { draftKey: key, displayName: draft.displayName, updatedAt: result.record.updatedAt });
  }
  function open(path = '/portfolio') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const route = (element: React.ReactNode) => <StudioNavigationGuardProvider>{element}</StudioNavigationGuardProvider>;
    const router = createMemoryRouter([
      { path: '/portfolio', element: route(<PersonaListPage />) },
      { path: '/portfolio/create', element: route(<PersonaCreatePage />) },
      { path: '/portfolio/id/:personaId', element: <div>Canonical detail</div> },
    ], { initialEntries: [path] });
    render(<StudioTestProviders scope={scope}><QueryClientProvider client={client}>
      <TooltipProvider><RouterProvider router={router} /></TooltipProvider>
    </QueryClientProvider></StudioTestProviders>);
    return router;
  }
  return { docs, listOwned, create, getOwned, getWorld, saveDraft, open };
}
const finish = () => fireEvent.click(screen.getByRole('tab', { name: /Ready to create/ }));
const createButton = () => screen.getByRole('button', { name: 'Create in Realm' }) as HTMLButtonElement;
beforeEach(async () => { await ensureStudioI18nInitialized().changeLanguage('en'); });
afterEach(cleanup);

it('takes a starter into writing without publishing it, retains multiline input and directs unresolved fields to their editor', async () => {
  const { open, create } = setup();
  open();
  fireEvent.click(await screen.findByRole('button', { name: /The midnight bookseller/ }));
  const idea = await screen.findByDisplayValue(/opens only after midnight/);
  fireEvent.click(screen.getByRole('button', { name: 'Speaking style' }));
  const speaking = screen.getByRole('textbox', { name: 'Speaking style' }) as HTMLTextAreaElement;
  fireEvent.change(speaking, { target: { value: 'Slowly.\n' } });
  expect(speaking.value).toBe('Slowly.\n');
  fireEvent.click(screen.getByRole('button', { name: /fill it in myself/ }));
  const intro = screen.getByRole('textbox', { name: 'Public introduction' }) as HTMLTextAreaElement;
  expect(intro.value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Use as introduction' }));
  expect(intro.value).toBe((idea as HTMLTextAreaElement).value);
  expect(screen.queryByRole('button', { name: 'Use as introduction' })).toBeNull();
  finish();
  expect(createButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /How they act/ }));
  const behavior = await screen.findByRole('textbox', { name: /How they act/ });
  await waitFor(() => expect(document.activeElement === behavior).toBe(true));
  expect(create).not.toHaveBeenCalled();
});

it('resumes a real stored draft, requires an owner check, commits once and reads the new canonical detail', async () => {
  const { open, create, saveDraft, getOwned, docs } = setup();
  await saveDraft();
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Continue writing' }));
  await screen.findByDisplayValue(draft.greeting);
  finish();
  await waitFor(() => expect(createButton().disabled).toBe(false));
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(createButton());
  await screen.findByText('Canonical detail');
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]![0]).toMatchObject({
    visibility: 'private', worldId: world.id,
    lorebookDeclaration: { speaking: [draft.speechSupplement], immutableBoundaries: [draft.boundarySupplement] },
    profile: { interactionProfile: { greeting: draft.greeting } },
  });
  expect(getOwned).toHaveBeenCalledWith(persona.id);
  expect(docs.has(CREATION_DRAFT_HISTORY_STORAGE_PATH)).toBe(false);
});

it('blocks creation until retry resolves the saved world and keeps the draft intact', async () => {
  const { open, saveDraft, getWorld, create } = setup();
  await saveDraft();
  getWorld.mockRejectedValueOnce({ reasonCode: 'realm-unavailable' });
  open('/portfolio/create?draft=' + key);
  await screen.findByText('Unique in your list');
  finish();
  expect(screen.getByText(/Worlds could not be loaded/)).toBeTruthy();
  expect(createButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(createButton().disabled).toBe(false));
  expect(getWorld).toHaveBeenLastCalledWith(world.id);
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: /Introduction/ }));
  expect(screen.getByDisplayValue(draft.greeting)).toBeTruthy();
});

it('blocks a duplicate, clears stale checks during ID edits and recovers after a failed check', async () => {
  const { open, saveDraft, listOwned, create } = setup();
  await saveDraft();
  listOwned.mockResolvedValueOnce({ items: [persona] }).mockRejectedValueOnce({ reasonCode: 'realm-unavailable' });
  open('/portfolio/create?draft=' + key);
  await screen.findByText('Taken');
  finish();
  expect(createButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /already exists/ }));
  const handle = screen.getByRole('textbox', { name: 'Character ID' });
  for (const value of ['a', 'ab', 'abc']) fireEvent.change(handle, { target: { value } });
  finish();
  expect(createButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: /Introduction/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await screen.findByText('Unique in your list');
  expect(listOwned).toHaveBeenCalledTimes(3);
  finish();
  expect(createButton().disabled).toBe(false);
  expect(create).not.toHaveBeenCalled();
});

it('does not offer to resume an unreadable draft as an empty one', async () => {
  const { open, docs, saveDraft } = setup();
  await saveDraft();
  docs.delete(getCreationDraftStoragePath(key));
  open();
  fireEvent.click(await screen.findByRole('tab', { name: 'Local drafts' }));
  await screen.findByText(/Some drafts could not be opened/);
  expect(screen.queryByRole('button', { name: 'Continue editing' })).toBeNull();
});

it('starts a new draft from inside the editor without reopening or overwriting the old one', async () => {
  const { open, saveDraft, docs } = setup();
  await saveDraft();
  const router = open('/portfolio/create?draft=' + key);
  await screen.findByDisplayValue(draft.greeting);
  await act(async () => { await router.navigate('/portfolio/create'); });
  await screen.findByRole('textbox', { name: 'Briefly describe this character' });
  const next = new URLSearchParams(router.state.location.search).get('draft');
  expect(next).toBeTruthy();
  expect(next).not.toBe(key);
  expect(docs.get(getCreationDraftStoragePath(key))).toMatchObject({ greeting: draft.greeting });
});

it('uses the actual saved opening for a persona without a portrait and enters the correct one', async () => {
  const { open, listOwned } = setup();
  listOwned.mockResolvedValue({ items: [persona] });
  const router = open();
  const greeting = await screen.findByText('Welcome in.');
  const card = greeting.closest('article');
  expect(card?.querySelector('img')).toBeNull();
  const enter = card?.querySelector('button');
  if (!enter) throw new Error('Missing profile control');
  fireEvent.click(enter);
  await screen.findByText('Canonical detail');
  expect(router.state.location.pathname).toBe('/portfolio/id/' + persona.id);
});
