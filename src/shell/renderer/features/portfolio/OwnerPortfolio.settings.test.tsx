import { renderStudio as render } from '../../../../test/studio-scope.js';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersonaSettingsForm } from './OwnerPortfolio.settings.js';
import { StudioNavigationGuardProvider } from '../../app-shell/studio-navigation-guard.js';
import { readPersonaSettings } from './portfolio-settings-client.js';
import { ownerPersonaDetail, persona } from './portfolio-client.test-helpers.js';
import { ensureStudioI18nInitialized } from '../../i18n/studio-i18n.js';

const { readSettings, readWorld } = vi.hoisted(() => ({
  readSettings: vi.fn(),
  readWorld: vi.fn(async (_scope: unknown, id: string) => ({ id, name: 'Selected ' + id })),
}));
vi.mock('./portfolio-client.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./portfolio-client.js')>(),
  getPortfolioPersonaSettings: readSettings,
  getSelectableWorld: readWorld,
  listSelectableWorlds: async () => [],
}));

function settings(greeting: string) {
  return readPersonaSettings({
    ...persona,
    profile: { ...persona.profile, interactionProfile: { ...persona.profile.interactionProfile, greeting } },
  });
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('owner settings editor read baseline', () => {
  it('waits for a fresh owner read on reopen and protects later owner edits from refetch', async () => {
    await ensureStudioI18nInitialized().changeLanguage('en');
    const detail = ownerPersonaDetail();
    const key = ['realm-persona-studio', 'persona-settings', detail.ownerScope, detail.id];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    queryClient.setQueryData(key, settings('Cached greeting'));
    let finishRead!: (value: ReturnType<typeof settings>) => void;
    readSettings.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    const router = createMemoryRouter([{ path: '/', element: (
      <StudioNavigationGuardProvider><PersonaSettingsForm persona={detail} onPersonaWrite={async () => {}} mode="page" /></StudioNavigationGuardProvider>
    ) }]);
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
    await waitFor(() => expect(readSettings).toHaveBeenCalledOnce());
    expect(screen.queryByDisplayValue('Cached greeting')).toBeNull();
    await act(async () => finishRead(readPersonaSettings({
      ...settings('Latest owner greeting').persona, worldId: 'fresh-world',
    })));
    expect(await screen.findByText('Selected fresh-world')).toBeTruthy();
    expect(readWorld).toHaveBeenCalledWith(expect.anything(), 'fresh-world');
    const greeting = await screen.findByDisplayValue('Latest owner greeting');
    fireEvent.change(greeting, { target: { value: 'Unsaved owner writing' } });
    readSettings.mockResolvedValueOnce(settings('New server greeting'));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: key }); });
    expect(screen.getByDisplayValue('Unsaved owner writing')).toBeTruthy();
    expect(screen.queryByDisplayValue('New server greeting')).toBeNull();
  });
});

it('shows which fields will be saved, restores the clean state, and keeps AI instructions out of profile changes', async () => {
  await ensureStudioI18nInitialized().changeLanguage('en');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  readSettings.mockResolvedValueOnce(settings('Original line'));
  const router = createMemoryRouter([{ path: '/', element: (
    <StudioNavigationGuardProvider><PersonaSettingsForm persona={ownerPersonaDetail()} onPersonaWrite={vi.fn()} mode="page" /></StudioNavigationGuardProvider>
  ) }], { initialEntries: [{ pathname: '/', state: { focusGreeting: true } }] });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const line = await screen.findByDisplayValue('Original line');
  expect(document.activeElement).toBe(line);
  const save = screen.getByRole('button', { name: 'Save changes to Realm' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(line, { target: { value: 'The fog is lifting.' } });
  expect(screen.getByText('Changes to save · 1')).toBeTruthy();
  expect(screen.getByRole('banner').textContent).toContain('Opening line');
  expect(save.disabled).toBe(false);
  fireEvent.change(line, { target: { value: 'Original line' } });
  fireEvent.click(screen.getByText('Suggest edits with AI'));
  fireEvent.change(screen.getByRole('textbox', { name: 'What would you like to change?' }), { target: { value: 'Quieter' } });
  expect(save.disabled).toBe(true);
  expect(screen.getByText(/Your editing request stays here/)).toBeTruthy();
});
