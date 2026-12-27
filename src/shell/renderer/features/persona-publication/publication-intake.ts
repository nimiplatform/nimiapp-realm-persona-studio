import type { StudioScope } from '../../app-shell/studio-scope.js';
import { createAppUlid } from '../../app-shell/app-ulid.js';
import { reviewedMedia } from '../persona-casting/reviewed-media.js';
import { selectionAssetPath, type StudioSelection } from '../portfolio/studio-identity.js';
import { type Desk } from './publication-client.js';
import { importRoles, localRole, readOriginals, rememberOriginals, type ImportRole, type PickedOriginal } from './publication-files.js';
import { PublicationError, revision, sameSource } from './publication-model.js';

const images = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const acceptImage = images.join(',');
export const acceptSample = 'audio/wav,audio/x-wav,.wav';
export const intakeLimit = 8 * 1024 * 1024;
type Mime = typeof images[number] | 'audio/wav';
export type LocalPick = { role: ImportRole; file: File; mime: Mime };

export function localPick(role: ImportRole, file: File): LocalPick {
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > intakeLimit) throw new PublicationError('fileSize');
  const type = file.type.toLowerCase();
  const mime = role === 'voiceSample'
    ? (['audio/wav', 'audio/x-wav', 'audio/wave'].includes(type) ? 'audio/wav' : undefined)
    : images.find(value => value === type);
  if (!mime || !importRoles.includes(role)) throw new PublicationError('fileFormat');
  return { role, file, mime };
}

async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  return 'sha256:' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}

// @nimi-authority: rule.realm-persona-studio.asset.r015
// The bytes come from a reviewed file input, not a previous account's
// registration, source claim or grant. Keep a local sample playback-only.
async function keepPick(scope: StudioScope, desk: Desk, choice: LocalPick): Promise<PickedOriginal> {
  const { client, signal } = scope;
  const { role, file, mime } = localPick(choice.role, choice.file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.size !== bytes.length || choice.mime !== mime) throw new PublicationError('changed');
  const sha256 = await checksum(bytes);
  signal.throwIfAborted();
  const current = desk.files.find(f => f.role === role && f.selection.sha256 === sha256 && f.selection.mime === mime);
  if (current) return { role, selection: current.selection };
  const stored = await client.ai.artifacts.uploadStream({ body: bytes, mimeType: mime, signal });
  signal.throwIfAborted();
  if (stored.sizeBytes !== bytes.length || stored.mimeType !== mime || !stored.artifactId) throw new PublicationError('invalidReceipt');
  const selection: StudioSelection = {
    role: localRole(role), personaId: desk.persona.id, historyId: createAppUlid(), artifactId: stored.artifactId,
    sourceContentHash: desk.persona.contentHash, selectedAt: new Date().toISOString(), sha256, mime,
  };
  const relativePath = await selectionAssetPath(selection);
  signal.throwIfAborted();
  const retained = await client.storage.assets.adoptArtifact({ artifactId: stored.artifactId, relativePath, overwrite: false });
  signal.throwIfAborted();
  if (retained.relativePath !== relativePath || retained.mediaType !== mime || retained.sha256 !== sha256 ||
      retained.sizeBytes !== file.size) throw new PublicationError('invalidReceipt');
  await reviewedMedia(scope, selection);
  return { role, selection };
}

export async function keepOriginals(scope: StudioScope, desk: Desk, picks: readonly LocalPick[]) {
  if (!picks.length || picks.length > importRoles.length || new Set(picks.map(pick => pick.role)).size !== picks.length) {
    throw new PublicationError('invalid');
  }
  const { client, signal } = scope;
  const id = desk.persona.id;
  const reviewed = revision(desk.persona);
  async function verify() {
    signal.throwIfAborted();
    const owner = await client.realm.personaCharacter.getOwned(id);
    signal.throwIfAborted();
    if (!sameSource(reviewed, owner)) throw new PublicationError('changed');
  }
  await verify();
  const previous = await readOriginals(scope, id);
  if (previous?.etag !== desk.originalsEtag) throw new PublicationError('changed');
  const chosen: PickedOriginal[] = [];
  for (const pick of picks) chosen.push(await keepPick(scope, desk, pick));
  await verify();
  const next = [...(previous?.value.items ?? [])];
  for (const item of chosen) {
    if (desk.files.some(f => !f.imported && f.role === item.role && f.selection.historyId === item.selection.historyId)) continue;
    const index = next.findIndex(other => other.role === item.role);
    if (index < 0) next.push(item); else next[index] = item;
  }
  if (next.length) await rememberOriginals(scope, id, next, previous?.etag);
  signal.throwIfAborted();
  return chosen;
}
