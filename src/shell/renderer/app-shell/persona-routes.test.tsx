import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@nimiplatform/kit/ui';
import { StudioTestProviders, createStudioTestScope } from '../../../test/studio-scope.js';
import { persona, world } from '../features/portfolio/portfolio-client.test-helpers.js';
import { ensureStudioI18nInitialized } from '../i18n/studio-i18n.js';
import { AppRoutes } from './routes.js';
import { StudioNavigationGuardProvider } from './studio-navigation-guard.js';

vi.mock('../features/persona-detail/persona-shell.js', async original => {
  const shell = await original<typeof import('../features/persona-detail/persona-shell.js')>();
  return {
    ...shell,
    PersonaShell: ({ personaId, current }: { personaId: string; current: import('../features/persona-detail/persona-shell.js').PersonaShellTabKey }) =>
      <section><p>{current}:{personaId}</p><shell.PersonaTabBar personaId={personaId} current={current} /></section>,
  };
});

beforeEach(async () => { await ensureStudioI18nInitialized().changeLanguage('en'); });
afterEach(cleanup);

it.each(['create', 'P#2', 'P?2', 'P/2', '文字%2F#/?+%'])('opens the exact persona %s through settings and publication', async id => {
  const scope = createStudioTestScope({
    realm: {
      personaCharacter: { listOwned: async () => ({ items: [{ ...persona, id }] }) },
      worldCore: { get: async () => world },
    },
    storage: { readJson: async () => { throw { code: 'not-found' }; } },
  });
  const router = createMemoryRouter([
    { path: '*', element: <StudioNavigationGuardProvider><AppRoutes /></StudioNavigationGuardProvider> },
  ], { initialEntries: ['/portfolio'] });
  render(<StudioTestProviders scope={scope}><QueryClientProvider client={new QueryClient()}>
    <TooltipProvider><RouterProvider router={router} /></TooltipProvider>
  </QueryClientProvider></StudioTestProviders>);

  fireEvent.click(await screen.findByRole('button', { name: /Mira/ }));
  expect(router.state.location).toMatchObject({ pathname: '/portfolio/id/' + encodeURIComponent(id), hash: '', search: '' });
  const overview = await screen.findByText('overview:' + id);
  fireEvent.click(within(overview.parentElement!).getByText('Persona settings'));
  const settings = await screen.findByText('settings:' + id);
  fireEvent.click(within(settings.parentElement!).getByText('Publish & maintain'));
  await screen.findByText('publication:' + id);
});
