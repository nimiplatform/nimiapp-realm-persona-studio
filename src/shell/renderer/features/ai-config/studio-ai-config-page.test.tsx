import { renderStudio as render } from '../../../../test/studio-scope.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NimiAIConfigSnapshot } from '@nimiplatform/sdk/ai';
import { StudioAIConfigPage } from './studio-ai-config-page.js';

const { loadStudioAIConfigMock, openStudioAIConfigurationInDesktopMock } = vi.hoisted(() => ({
  loadStudioAIConfigMock: vi.fn<() => Promise<NimiAIConfigSnapshot>>(),
  openStudioAIConfigurationInDesktopMock: vi.fn(),
}));

vi.mock('./studio-ai-config-store.js', () => ({
  loadStudioAIConfig: loadStudioAIConfigMock,
  openStudioAIConfigurationInDesktop: openStudioAIConfigurationInDesktopMock,
}));

describe('Studio AIConfig self-owner page', () => {
  beforeEach(() => {
    loadStudioAIConfigMock.mockReset();
    openStudioAIConfigurationInDesktopMock.mockReset();
    loadStudioAIConfigMock.mockResolvedValue({
      config: {
        owner: {
          owner: {
            oneofKind: 'app',
            app: { appId: 'nimi.realm-persona-studio' },
          },
        },
        capabilities: [{
          capabilityContract: 'text.generate',
          requiredFeatures: [],
          route: { oneofKind: 'local', local: {} },
        }],
      },
      revision: '1',
      effectiveSelections: [{
        capabilityContract: 'text.generate',
        state: 'ready',
        resource: {
          oneofKind: 'local',
          local: {
            loadoutRef: 'text-local',
            label: 'Text local',
            capabilityContract: 'text.generate',
            implementation: { implementationId: 'text-local', driverId: 'local', driverDialect: 'test/local/v1' },
            implementationSupportedFeatures: [],
            configuredFeatures: [],
            state: 'ready',
            reasons: [],
          },
        },
        reasons: [],
      }],
    });
  });

  afterEach(cleanup);

  it('keeps a persistent refresh path and renders app-shell model pills for all declared slots', async () => {
    renderPage();

    await screen.findByTestId('studio-ai-slot-grid');
    expect(screen.getByText('Text Generation')).toBeTruthy();
    expect(screen.getByText('Image Generation')).toBeTruthy();
    expect(screen.getByText('Speech Synthesis')).toBeTruthy();
    expect(document.querySelector('nimi-model-pill[slot-id="main"]')).toBeTruthy();
    expect(document.querySelector('nimi-model-pill[slot-id="image"]')).toBeTruthy();
    expect(document.querySelector('nimi-model-pill[slot-id="voice"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(loadStudioAIConfigMock).toHaveBeenCalledTimes(2));
  });

  it('shows accepted feedback after a direct AI models handoff', async () => {
    openStudioAIConfigurationInDesktopMock.mockResolvedValue(undefined);
    renderPage();

    await screen.findByTestId('studio-ai-slot-grid');
    fireEvent.click(screen.getByRole('button', { name: 'Open in Nimi Desktop' }));

    await screen.findByText('Navigation request accepted. Check AI models in Nimi Desktop, then return here and refresh.');
  });

  it('shows Desktop navigation rejection with typed copy and clipboard diagnostics', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    openStudioAIConfigurationInDesktopMock.mockRejectedValue(Object.assign(
      new Error('Desktop is not ready.'),
      {
        reasonCode: 'desktop-open-desktop-not-ready',
        actionHint: 'wait_for_desktop_ready',
      },
    ));
    renderPage();

    await screen.findByTestId('studio-ai-slot-grid');
    fireEvent.click(screen.getByRole('button', { name: 'Open in Nimi Desktop' }));

    await screen.findByText(/Could not open AI models\. In Nimi Desktop/u);
    expect(document.querySelector('details')?.open).toBe(false);
    expect(screen.getByRole('button', { name: 'Copy diagnostics' })).not.toBeVisible();
    fireEvent.click(screen.getByText('Troubleshooting details'));

    fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostics' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const payload = String(writeText.mock.calls[0]?.[0]);
    expect(payload).toContain('desktop-open-desktop-not-ready');
    expect(payload).toContain('wait_for_desktop_ready');
  });

  it('shows one recovery path without mounting slot controls on an initial read failure', async () => {
    loadStudioAIConfigMock.mockRejectedValue(new Error('Runtime unavailable'));
    renderPage();

    await screen.findByRole('heading', { name: 'Unable to load AI configuration' });
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    expect(screen.queryByTestId('studio-ai-slot-grid')).toBeNull();
    expect(document.querySelector('details')?.open).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(loadStudioAIConfigMock).toHaveBeenCalledTimes(2));
  });
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <StudioAIConfigPage />
    </QueryClientProvider>,
  );
}
