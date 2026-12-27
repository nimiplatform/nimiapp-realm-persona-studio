import type { StudioScope } from '../../app-shell/studio-scope.js';
import { getStudioClient } from '../../app-shell/studio-platform.js';
import { activeSpeechModel, matchedVoice, reusableVoice, validVoiceChoice, type VoiceChoice } from '../portfolio/voice-choice.js';
import { validOwnerVersion } from '../portfolio/portfolio-settings-client.js';
import { inspectFile, type Desk } from './publication-client.js';
import { readPublicationRecord, workFolder, writePublicationRecord } from './publication-files.js';
import { delivered, PublicationError, revision, roleOf, sameSource, type MediaReceipt, type Revision } from './publication-model.js';

// A personal note about one reviewed original. Never a license, an upload
// decision, a route override or a claim of provider provenance.
export type PresetNote = {
  schema: 'studio.sample-preset/v1';
  source: Revision;
  resourceId: string;
  sha256: string;
  sizeBytes: number;
  mediaType: string;
  publicationGeneration: number;
  voice: VoiceChoice;
};

export function cloudVoiceModel(key: string) {
  try {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== 'cloud' ||
      !parts.every((value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 512
        && value.trim() === value && !/[\p{Cc}]/u.test(value))) return null;
    return { provider: String(parts[1]), dialect: String(parts[2]), model: String(parts[3]) };
  } catch { return null; }
}

const notePath = async (id: string) => await workFolder(id) + '/sample-preset.json';

function validNote(note: PresetNote, id: string) {
  return note?.schema === 'studio.sample-preset/v1' && note.source?.id === id
    && validOwnerVersion(note.source.contentHash, note.source.revision) && !!note.source.worldId
    && typeof note.resourceId === 'string' && !!note.resourceId && /^sha256:[a-f0-9]{64}$/u.test(note.sha256)
    && Number.isSafeInteger(note.publicationGeneration) && note.publicationGeneration > 0 && note.publicationGeneration <= 2147483647
    && Number.isSafeInteger(note.sizeBytes) && note.sizeBytes > 0 && note.mediaType?.startsWith('audio/')
    && validVoiceChoice(note.voice) && reusableVoice(note.voice) && cloudVoiceModel(note.voice.modelKey)?.model === note.voice.model;
}

export async function readPresetNote(scope: StudioScope, id: string) {
  return readPublicationRecord<PresetNote>(scope, await notePath(id), note => validNote(note, id));
}

export function sameVoiceSample(note: PresetNote, receipt: MediaReceipt) {
  return delivered(receipt) && receipt.role === 'voiceSample' && receipt.resourceId === note.resourceId
    && receipt.sha256 === note.sha256 && receipt.publicationGeneration === note.publicationGeneration
    && receipt.mediaType === note.mediaType && receipt.sizeBytes === note.sizeBytes;
}

async function currentSample(scope: StudioScope, note: PresetNote, requireSameRevision: boolean) {
  const source = await getStudioClient(scope).realm.personaCharacter.getOwned(note.source.id);
  scope.signal.throwIfAborted();
  const refs = source.profile.assets.resourceRefs.filter(ref => roleOf(ref) === 'voiceSample');
  if (source.id !== note.source.id || source.worldId !== note.source.worldId || source.visibility === 'system'
    || (requireSameRevision && !sameSource(note.source, source)) || refs.length !== 1 || refs[0]?.refId !== note.resourceId) return false;
  const current = await inspectFile(scope, source, { role: 'voiceSample', resourceId: note.resourceId });
  return sameVoiceSample(note, current);
}

// Check again on every new audition. Text-only edits can keep the same
// recorded preset, but changing the bound resource invalidates it.
export async function preferredSampleVoice(scope: StudioScope, personaId: string) {
  const saved = await readPresetNote(scope, personaId);
  return saved && await currentSample(scope, saved.value, false) ? saved : undefined;
}

// The catalogue and the bound sample may both have changed since opening
// the editor. A new revision must never be substituted into this request.
export async function verifyAudition(scope: StudioScope, choice: VoiceChoice, expectedRevision: string,
  note?: { personaId: string; etag: string }) {
  if (note) {
    const current = await preferredSampleVoice(scope, note.personaId);
    if (!current || current.etag !== note.etag || current.value.voice.modelKey !== choice.modelKey ||
      current.value.voice.voiceId !== choice.voiceId) throw new PublicationError('changed');
  }
  const catalog = await getStudioClient(scope).aiConfig.listOptions({ kind: 'preset-voices', slotId: 'voice' });
  scope.signal.throwIfAborted();
  const matches = catalog.kind === 'preset-voices' ? catalog.options.filter(v => v.voiceId === choice.voiceId) : [];
  const model = await activeSpeechModel(scope);
  if (model.revision !== expectedRevision || model.key !== choice.modelKey ||
    matches.length !== 1 || matches[0]?.name !== choice.name) throw new PublicationError('changed');
}

export async function recordSampleVoice(scope: StudioScope, desk: Desk, input: {
  choice: VoiceChoice; configRevision: string; previousEtag?: string;
}) {
  scope.signal.throwIfAborted();
  const samples = desk.official.filter(v => v.role === 'voiceSample');
  const receipt = samples[0]?.receipt;
  if (desk.service !== 'available' || samples.length !== 1 || !delivered(receipt)
    || receipt.role !== 'voiceSample' || receipt.resourceId !== samples[0]?.refId) throw new PublicationError('notReady');
  const file = desk.originals?.get(receipt.resourceId);
  if (!file || file.size !== receipt.sizeBytes || file.type !== receipt.mediaType) throw new PublicationError('fileUnreadable');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
    n => n.toString(16).padStart(2, '0')).join('');
  if (receipt.sha256 !== 'sha256:' + digest) throw new PublicationError('invalidReceipt');
  const note: PresetNote = {
    schema: 'studio.sample-preset/v1', source: revision(desk.persona),
    resourceId: receipt.resourceId, sha256: receipt.sha256, sizeBytes: receipt.sizeBytes, mediaType: receipt.mediaType,
    publicationGeneration: receipt.publicationGeneration, voice: input.choice,
  };
  if (!validNote(note, desk.persona.id)) throw new PublicationError('invalid');
  const model = await activeSpeechModel(scope);
  if (model.revision !== input.configRevision || model.key !== input.choice.modelKey) throw new PublicationError('changed');
  const options = await getStudioClient(scope).aiConfig.listOptions({ kind: 'preset-voices', slotId: 'voice' });
  if (options.kind !== 'preset-voices' || !matchedVoice(input.choice, model, options.options)
    || options.options.find(v => v.voiceId === input.choice.voiceId)?.name !== input.choice.name
    || !await currentSample(scope, note, true)) throw new PublicationError('changed');
  const latest = await activeSpeechModel(scope);
  if (latest.key !== model.key || latest.revision !== model.revision) throw new PublicationError('changed');
  scope.signal.throwIfAborted();
  return writePublicationRecord(scope, await notePath(note.source.id), note, input.previousEtag);
}
