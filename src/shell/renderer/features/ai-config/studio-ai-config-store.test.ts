import { deferred, studioTestScope } from '../../../../test/studio-scope.js';
import { describe, expect, it, vi } from 'vitest';
import type {
  NimiAIConfigEffectiveSelection,
  NimiAIConfigQuery,
  NimiAIConfigSnapshot,
  NimiPortableAppAIConfig,
  NimiPortableAppAIConfigIntent,
} from '@nimiplatform/sdk/ai';
import {
  STUDIO_DECLARED_AI_SLOTS,
  loadStudioAIConfig,
  openStudioAIConfigurationInDesktop,
  requireStudioAIConfigOwner,
  type StudioAIConfigClient,
} from './studio-ai-config-store.js';

const STUDIO_OWNER = {
  owner: { oneofKind: 'app' as const, app: { appId: 'nimi.realm-persona-studio' } },
};

function studioConfig(...capabilities: NimiPortableAppAIConfigIntent[]): NimiPortableAppAIConfig {
  return { owner: STUDIO_OWNER, capabilities };
}

function fakeClient(input: {
  get: (query?: NimiAIConfigQuery) => Promise<NimiAIConfigSnapshot>;
}): StudioAIConfigClient {
  return {
    aiConfig: {
      get: input.get,
      overwrite: vi.fn(),
      listOptions: vi.fn(),
    },
  };
}

function readySelection(capabilityContract: string): NimiAIConfigEffectiveSelection {
  return {
    capabilityContract,
    state: 'ready',
    resource: null,
    reasons: [],
  };
}

describe('studio App AIConfig store on the Nimi App Access contract', () => {
  it('queries all three declared ai_slots (main, image, voice) in parallel and aggregates each slot snapshot', async () => {
    const requestedSlotIds: Array<string | undefined> = [];
    const pendingBySlot = {
      main: deferred<NimiAIConfigSnapshot>(),
      image: deferred<NimiAIConfigSnapshot>(),
      voice: deferred<NimiAIConfigSnapshot>(),
    };

    const client = fakeClient({
      get: (query) => {
        requestedSlotIds.push(query?.slotId);
        const slotId = query?.slotId as keyof typeof pendingBySlot;
        return pendingBySlot[slotId].promise;
      },
    });

    const loadPromise = loadStudioAIConfig(studioTestScope, client);

    // All three declared slot reads must be initiated concurrently before any resolves.
    expect(requestedSlotIds).toEqual(STUDIO_DECLARED_AI_SLOTS.map((slot) => slot.slotId));
    expect(requestedSlotIds).toEqual(['main', 'image', 'voice']);

    const textIntent: NimiPortableAppAIConfigIntent = {
      capabilityContract: 'text.generate',
      requiredFeatures: [],
      route: { oneofKind: 'local', local: {} },
    };
    const imageIntent: NimiPortableAppAIConfigIntent = {
      capabilityContract: 'image.generate',
      requiredFeatures: [],
      route: { oneofKind: 'local', local: {} },
    };
    const voiceIntent: NimiPortableAppAIConfigIntent = {
      capabilityContract: 'audio.synthesize',
      requiredFeatures: [],
      route: { oneofKind: 'local', local: {} },
    };
    const textSelection = readySelection('text.generate');
    const imageSelection = readySelection('image.generate');
    const voiceSelection = readySelection('audio.synthesize');

    // Resolve out-of-order to verify parallel aggregation preserves declared slot data.
    pendingBySlot.voice.resolve({
      config: studioConfig(voiceIntent),
      revision: '3',
      effectiveSelections: [voiceSelection],
    });
    pendingBySlot.image.resolve({
      config: studioConfig(imageIntent),
      revision: '2',
      effectiveSelections: [imageSelection],
    });
    pendingBySlot.main.resolve({
      config: studioConfig(textIntent),
      revision: '1',
      effectiveSelections: [textSelection],
    });

    await expect(loadPromise).resolves.toEqual({
      config: studioConfig(textIntent, imageIntent, voiceIntent),
      revision: '1',
      effectiveSelections: [textSelection, imageSelection, voiceSelection],
    });
  });

  it('aggregates configured non-main slots even when the main slot is unconfigured', async () => {
    const imageIntent: NimiPortableAppAIConfigIntent = {
      capabilityContract: 'image.generate',
      requiredFeatures: [],
      route: { oneofKind: 'local', local: {} },
    };
    const imageSelection = readySelection('image.generate');

    const get = vi.fn(async (query?: NimiAIConfigQuery): Promise<NimiAIConfigSnapshot> => {
      if (query?.slotId === 'image') {
        return {
          config: studioConfig(imageIntent),
          revision: '4',
          effectiveSelections: [imageSelection],
        };
      }
      return { config: null, revision: '0', effectiveSelections: [] };
    });

    await expect(loadStudioAIConfig(studioTestScope, fakeClient({ get }))).resolves.toEqual({
      config: studioConfig(imageIntent),
      revision: '0',
      effectiveSelections: [imageSelection],
    });
    expect(get).toHaveBeenCalledTimes(3);
    expect(get).toHaveBeenCalledWith({ slotId: 'main' });
    expect(get).toHaveBeenCalledWith({ slotId: 'image' });
    expect(get).toHaveBeenCalledWith({ slotId: 'voice' });
  });

  it('treats a null canonical snapshot as unconfigured without swallowing transport failure', async () => {
    const getNull = vi.fn(async () => ({ config: null, revision: '0', effectiveSelections: [] }));
    await expect(loadStudioAIConfig(studioTestScope, fakeClient({
      get: getNull,
    }))).resolves.toEqual({ config: null, revision: '0', effectiveSelections: [] });
    expect(getNull).toHaveBeenCalledTimes(3);

    await expect(loadStudioAIConfig(studioTestScope, fakeClient({
      async get(query) {
        if (query?.slotId === 'voice') {
          throw { reasonCode: 'AI_CONFIG_PERSISTENCE_UNAVAILABLE' };
        }
        return { config: null, revision: '0', effectiveSelections: [] };
      },
    }))).rejects.toMatchObject({ reasonCode: 'AI_CONFIG_PERSISTENCE_UNAVAILABLE' });
  });

  it('rejects any AIConfig projection not owned by the exact nimi.realm-persona-studio App', async () => {
    expect(() => requireStudioAIConfigOwner({
      owner: { owner: { oneofKind: 'app', app: { appId: 'other.app' } } },
      capabilities: [],
    })).toThrow(/exact nimi\.realm-persona-studio App/u);

    const client = fakeClient({
      get: async (query) => (query?.slotId === 'image'
        ? {
            config: {
              owner: { owner: { oneofKind: 'app', app: { appId: 'other.app' } } },
              capabilities: [],
            },
            revision: '1',
            effectiveSelections: [],
          }
        : { config: null, revision: '0', effectiveSelections: [] }),
    });
    await expect(loadStudioAIConfig(studioTestScope, client))
      .rejects.toThrow(/exact nimi\.realm-persona-studio App/u);
  });

  it('asks Nimi Desktop to open Studio in the AI models section', async () => {
    const openDesktop = vi.fn(async () => ({
      status: 'accepted' as const,
      confirmation: 'desktop-accepted' as const,
      bridgeId: 'desktop-open-bridge-1',
      requestId: 'desktop-open-request-1',
      appliedTarget: 'open-apps' as const,
    }));

    await expect(openStudioAIConfigurationInDesktop(openDesktop)).resolves.toBeUndefined();
    expect(openDesktop).toHaveBeenCalledWith({
      intent: {
        kind: 'open-apps',
        appId: 'nimi.realm-persona-studio',
        section: 'ai-models',
      },
    });
  });

  it('fails closed when Nimi Desktop rejects the owner configuration handoff', async () => {
    const openDesktop = vi.fn(async () => ({
      status: 'rejected' as const,
      reasonCode: 'desktop-open-desktop-not-ready' as const,
      actionHint: 'wait_for_desktop_ready' as const,
    }));

    await expect(openStudioAIConfigurationInDesktop(openDesktop)).rejects.toMatchObject({
      reasonCode: 'desktop-open-desktop-not-ready',
      actionHint: 'wait_for_desktop_ready',
    });
  });
});
