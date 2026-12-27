import { isNimiStorageAlreadyExistsError } from '@nimiplatform/sdk/app';
import { isAppUlid } from '../../app-shell/app-ulid.js';
import { personaStorageKey } from '../../app-shell/persona-storage-key.js';
import type { StudioScope } from '../../app-shell/studio-scope.js';
import { getStudioProtectedJsonStorage, isStudioStorageNotFoundError } from '../../app-shell/studio-storage.js';
import { getStudioClient } from '../../app-shell/studio-platform.js';
import { readPersonaCandidate } from './creative-asset-history.js';
import { activeSpeechModel, matchedVoice, reusableVoice, validVoiceChoice, type VoiceChoice } from './voice-choice.js';

export type IdentityRole = 'portrait' | 'cover' | 'voice';
export type StudioSelection = {
  role: IdentityRole;
  personaId: string;
  historyId: string;
  artifactId: string;
  sourceContentHash: string;
  selectedAt: string;
  sha256: string;
  mime: string;
  voiceChoice?: VoiceChoice;
};

async function folder(personaId: string) {
  return 'identity/' + await personaStorageKey(personaId);
}
const suffixes: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
  'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/webm': 'webm',
};
function validMime(role: IdentityRole, mime?: string): mime is string {
  return Boolean(mime && Object.hasOwn(suffixes, mime) && mime.startsWith(role === 'voice' ? 'audio/' : 'image/'));
}

function mediaPath(directory: string, id: string, mime: string) {
  return directory + '/' + id + '.' + suffixes[mime];
}

export async function readSelection(scope: StudioScope, personaId: string, role: IdentityRole) {
  const path = (await folder(personaId)) + '/' + role + '.json';
  let value;
  try {
    value = (await getStudioProtectedJsonStorage(scope).readJson(path)).value;
  } catch (error) {
    if (isStudioStorageNotFoundError(error)) return null;
    throw error;
  }
  const item = value as Partial<StudioSelection> | null;
  if (!item || item.personaId !== personaId || item.role !== role || !isAppUlid(item.historyId)
    || typeof item.artifactId !== 'string' || !item.artifactId.trim()
    || typeof item.sourceContentHash !== 'string' || !item.sourceContentHash.trim()
    || typeof item.selectedAt !== 'string' || !Number.isFinite(Date.parse(item.selectedAt))
    || typeof item.sha256 !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(item.sha256)
    || !validMime(role, item.mime) || (role === 'voice'
      ? !validVoiceChoice(item.voiceChoice) || !reusableVoice(item.voiceChoice) : item.voiceChoice !== undefined)) {
    throw new Error('Invalid Studio selection');
  }
  return item as StudioSelection;
}

export type StoredMediaIdentity = Pick<StudioSelection, 'personaId' | 'historyId' | 'mime' | 'sha256'>;
export async function selectionAssetPath(selection: StoredMediaIdentity) {
  return mediaPath(await folder(selection.personaId), selection.historyId, selection.mime);
}

export async function readSelectionMedia(scope: StudioScope, selection: StoredMediaIdentity): Promise<Blob> {
  if (!isAppUlid(selection.historyId) || !Object.hasOwn(suffixes, selection.mime)) throw new Error('Invalid stored media identity');
  const relativePath = await selectionAssetPath(selection);
  const { asset, body } = await getStudioClient(scope).storage.assets.read({ relativePath });
  if (asset.relativePath !== relativePath || asset.sha256 !== selection.sha256 || asset.mediaType !== selection.mime
    || asset.sizeBytes === 0) throw new Error('Selected media unavailable');
  const parts: ArrayBuffer[] = [];
  for await (const part of body) {
    scope.signal.throwIfAborted();
    parts.push(new Uint8Array(part).buffer);
  }
  const blob = new Blob(parts, { type: selection.mime });
  if (blob.size !== asset.sizeBytes) throw new Error('Incomplete Studio media');
  return blob;
}

// @nimi-authority: rule.realm-persona-studio.asset.r016
// The byte copy is independent of the bounded creative-history index. Never put
// an artifact id or a session URL in the canonical Realm profile.
export async function retainStudioMedia(scope: StudioScope, personaId: string, role: IdentityRole, historyId: string) {
  const record = await readPersonaCandidate(scope, personaId, historyId);
  const artifactId = record.artifactIds?.[0];
  if (!artifactId || (role === 'voice' ? record.kind !== 'voice-demo-candidate'
    : !['runtime-image-candidate', 'local-image-edit-candidate', 'identity-resource-upload'].includes(record.kind))) {
    throw new Error('Candidate does not match requested media');
  }
  const client = getStudioClient(scope);
  if (role === 'voice') {
    const choice = record.voiceChoice;
    const model = await activeSpeechModel(scope);
    const options = await client.aiConfig.listOptions({ kind: 'preset-voices', slotId: 'voice' });
    if (!choice || options.kind !== 'preset-voices' || !matchedVoice(choice, model, options.options)
      || (await activeSpeechModel(scope)).revision !== model.revision) throw new Error('Voice no longer available');
  }
  const directory = await folder(personaId);
  // Runtime adds a media suffix when it adopts an extensionless artifact.
  // Use its actual MIME so subsequent reads and repeated selections agree.
  const source = await client.ai.artifacts.read(artifactId);
  if (!validMime(role, source.mimeType) || !source.sizeBytes) throw new Error('Unsupported candidate format');
  const relativePath = mediaPath(directory, record.id, source.mimeType);
  const assets = client.storage.assets;
  scope.signal.throwIfAborted();
  let asset;
  try {
    asset = await assets.adoptArtifact({ artifactId, relativePath, overwrite: false });
  } catch (error) {
    if (!isNimiStorageAlreadyExistsError(error)) throw error;
    asset = await assets.stat(relativePath);
  }
  if (asset.mediaType !== source.mimeType || asset.sizeBytes !== source.sizeBytes || asset.relativePath !== relativePath) throw new Error('Invalid adopted asset');
  const selection: StudioSelection = {
    role, personaId, historyId: record.id, artifactId, sourceContentHash: record.sourceContentHash,
    selectedAt: new Date().toISOString(), sha256: asset.sha256, mime: asset.mediaType,
    ...(role === 'voice' && record.voiceChoice ? { voiceChoice: record.voiceChoice } : {}),
  };
  const media = await readSelectionMedia(scope, selection);
  scope.signal.throwIfAborted();
  return { selection, media };
}

export async function selectStudioMedia(scope: StudioScope, personaId: string, role: IdentityRole, historyId: string) {
  const result = await retainStudioMedia(scope, personaId, role, historyId);
  await getStudioProtectedJsonStorage(scope).writeJson((await folder(personaId)) + '/' + role + '.json', result.selection);
  return result;
}

export async function clearStudioMedia(scope: StudioScope, personaId: string, role: IdentityRole) {
  await getStudioProtectedJsonStorage(scope).removeJson((await folder(personaId)) + '/' + role + '.json');
}
