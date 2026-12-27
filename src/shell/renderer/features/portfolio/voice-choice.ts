import type { StudioScope } from '../../app-shell/studio-scope.js';
import { getStudioClient } from '../../app-shell/studio-platform.js';

export type VoiceChoice = { modelKey: string; model: string; voiceId: string; name: string };
export type SpeechModel = { key: string; name: string; revision: string };

export function validVoiceChoice(value: unknown): value is VoiceChoice {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 4 && ['modelKey', 'model', 'voiceId', 'name'].every((key) =>
    typeof v[key] === 'string' && v[key].trim() && v[key].length <= 1024);
}

export function reusableVoice(choice: VoiceChoice): boolean {
  return !/^(?:default|user-custom|auto|random|默认音色|默认)$/i.test(choice.voiceId.trim())
    && !/^(?:default|user custom voice|默认音色|默认)$/i.test(choice.name.trim());
}

export async function activeSpeechModel(scope: StudioScope): Promise<SpeechModel> {
  const snapshot = await getStudioClient(scope).aiConfig.get({ slotId: 'voice' });
  scope.signal.throwIfAborted();
  const selected = snapshot.effectiveSelections.find((item) => item.capabilityContract === 'audio.synthesize');
  const resource = selected?.resource;
  const revision = snapshot.record?.revision;
  if (!resource || selected?.state !== 'ready' || !revision) throw new Error('Speech selection unavailable');
  switch (resource.oneofKind) {
    case 'cloud': {
      const { provider, wireDialect, modelId } = resource.cloud.target.target;
      return { key: JSON.stringify(['cloud', provider, wireDialect, modelId]), name: modelId, revision };
    }
    case 'local':
      return { key: JSON.stringify(['local', resource.local.loadoutRef, resource.local.implementation.implementationId]), name: resource.local.label, revision };
    case 'external':
      return { key: JSON.stringify(['external', resource.external.target.executorRef, resource.external.target.targetRef]), name: resource.external.target.displayName, revision };
  }
}

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r014
export function matchedVoice(choice: VoiceChoice, model: SpeechModel, options: readonly { voiceId: string }[]) {
  return reusableVoice(choice) && choice.modelKey === model.key && options.filter((v) => v.voiceId === choice.voiceId).length === 1;
}
