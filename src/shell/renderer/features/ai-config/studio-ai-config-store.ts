import { type StudioScope } from '@renderer/app-shell/studio-scope.js';
import type { NimiAIConfigSnapshot, NimiPortableAppAIConfig } from '@nimiplatform/sdk/ai';
import type { NimiAppRuntimeClient } from '@nimiplatform/sdk/app';
import { openDesktopIntent } from '@nimiplatform/kit/shell/renderer/bridge';
import { REALM_PERSONA_STUDIO_APP_ID } from '../../../app-identity.js';
import { getStudioClient } from '@renderer/app-shell/studio-platform.js';

/**
 * Studio App AIConfig access on the Nimi App Access contract. The covered
 * self-owner manager is canonical and the screen edits it through the shared
 * Kit surface; Desktop handoff remains optional resource-management UI.
 */

export const STUDIO_DECLARED_AI_SLOTS = [
  { slotId: 'main', capabilityContract: 'text.generate' },
  { slotId: 'image', capabilityContract: 'image.generate' },
  { slotId: 'voice', capabilityContract: 'audio.synthesize' },
] as const;

export type StudioAiSlotId = (typeof STUDIO_DECLARED_AI_SLOTS)[number]['slotId'];

export type StudioAIConfigClient = {
  readonly aiConfig: Pick<NimiAppRuntimeClient['aiConfig'], 'get' | 'overwrite' | 'listOptions'>;
};
export type StudioDesktopIntentOpener = typeof openDesktopIntent;

export function getStudioAIConfigManager(scope: StudioScope,
  client: StudioAIConfigClient = getStudioClient(scope),
): StudioAIConfigClient['aiConfig'] {
  return client.aiConfig;
}

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r011
export async function loadStudioAIConfig(scope: StudioScope,
  client: StudioAIConfigClient = getStudioClient(scope),
): Promise<NimiAIConfigSnapshot> {
  const entries = await Promise.all(
    STUDIO_DECLARED_AI_SLOTS.map(async (slot) => {
      const snapshot = await client.aiConfig.get({ slotId: slot.slotId });
      if (snapshot.config) requireStudioAIConfigOwner(snapshot.config);
      return { slot, snapshot };
    }),
  );
  scope.signal.throwIfAborted();

  const firstConfig = entries.find((entry) => entry.snapshot.config !== null)?.snapshot.config ?? null;
  const capabilities = entries.flatMap(({ slot, snapshot }) =>
    (snapshot.config?.capabilities ?? []).filter(
      (intent) => intent.capabilityContract === slot.capabilityContract,
    ));
  const effectiveSelections = entries.flatMap(({ slot, snapshot }) =>
    snapshot.effectiveSelections.filter(
      (selection) => selection.capabilityContract === slot.capabilityContract,
    ));

  return {
    config: firstConfig ? { owner: firstConfig.owner, capabilities } : null,
    revision: entries[0]?.snapshot.revision ?? '0',
    effectiveSelections,
  };
}

export async function openStudioAIConfigurationInDesktop(
  openIntent: StudioDesktopIntentOpener = openDesktopIntent,
): Promise<void> {
  const result = await openIntent({
    intent: {
      kind: 'open-apps',
      appId: REALM_PERSONA_STUDIO_APP_ID,
      section: 'ai-models',
    },
  });
  if (result.status === 'rejected') {
    throw Object.assign(
      new Error(`Nimi Desktop rejected opening the Studio AI models surface (${result.reasonCode}).`),
      {
        reasonCode: result.reasonCode,
        actionHint: result.actionHint,
      },
    );
  }
}

export function requireStudioAIConfigOwner(config: NimiPortableAppAIConfig): NimiPortableAppAIConfig {
  const owner = config.owner?.owner;
  if (!owner || owner.oneofKind !== 'app' || !('app' in owner) || owner.app.appId !== REALM_PERSONA_STUDIO_APP_ID) {
    throw new Error(`Studio AIConfig owner must be the exact ${REALM_PERSONA_STUDIO_APP_ID} App.`);
  }
  return config;
}
