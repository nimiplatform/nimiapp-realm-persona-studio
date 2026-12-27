import { validOwnerVersion } from '../portfolio/portfolio-settings-client.js';
import { reviewedMedia } from '../persona-casting/reviewed-media.js';
import { retainStudioMedia, type StudioSelection } from '../portfolio/studio-identity.js';
import type { StudioScope } from '../../app-shell/studio-scope.js';
import { personaStorageKey } from '../../app-shell/persona-storage-key.js';
import { createAppUlid, isAppUlid } from '../../app-shell/app-ulid.js';
import { isNimiStorageAlreadyExistsError, isNimiStorageConflictError, isNimiStorageNotFoundError } from '@nimiplatform/sdk/app';
import { PublicationError, assertPlan, fingerprint, revision, type Plan, type PublicationDraft, type Review, type Role, type StudioFile, type MediaReceipt } from './publication-model.js';

export type Saved<T> = { etag: string; value: T };
export type UploadIntent = {
  requestId: string; resourceId?: string; historyId?: string;
  phase: 'started' | 'prepared' | 'sending' | 'uploaded' | 'submitted' | 'canceled' | 'failed';
  sha256: string;
};

export const workFolder = async (id: string) => 'publication/' + await personaStorageKey(id);
const draftPath = async (id: string) => await workFolder(id) + '/review.json';
const transferPath = async (id: string, role: Role, sha256: string) => await workFolder(id) + '/' + role + '/' + sha256.slice(7) + '.json';
const intentPath = (file: StudioFile) => transferPath(file.selection.personaId, file.role, file.selection.sha256);

export async function readPublicationRecord<T>(scope: StudioScope, path: string, validate: (value: T) => boolean): Promise<Saved<T> | null> {
  scope.signal.throwIfAborted();
  try {
    const { asset, body } = await scope.client.storage.assets.read({ relativePath: path });
    if (asset.relativePath !== path || asset.mediaType !== 'application/json' || !Number.isSafeInteger(asset.sizeBytes)
        || asset.sizeBytes < 1 || asset.sizeBytes > 256 * 1024) throw new PublicationError('storage');
    const bytes = new Uint8Array(asset.sizeBytes);
    let index = 0;
    for await (const part of body) {
      scope.signal.throwIfAborted();
      bytes.set(part, index);
      index += part.length;
    }
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
    if (asset.sha256 !== 'sha256:' + digest || index !== bytes.length) throw new PublicationError('storage');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!validate(value)) throw new PublicationError('storage');
    scope.signal.throwIfAborted();
    return { etag: asset.sha256, value };
  } catch (error) {
    scope.signal.throwIfAborted();
    if (isNimiStorageNotFoundError(error)) return null;
    throw new PublicationError('storage');
  }
}

export async function writePublicationRecord<T>(scope: StudioScope, path: string, value: T, etag?: string): Promise<Saved<T>> {
  const body = new TextEncoder().encode(JSON.stringify(value));
  if (body.byteLength > 256 * 1024) throw new PublicationError('storage');
  scope.signal.throwIfAborted();
  try {
    const entry = await scope.client.storage.assets.write({ relativePath: path, body, mediaType: 'application/json',
      ...(etag ? { expectedSha256: etag } : { overwrite: false }) });
    scope.signal.throwIfAborted();
    const saved = await readPublicationRecord<T>(scope, path, v => JSON.stringify(v) === JSON.stringify(value));
    if (!saved || saved.etag !== entry.sha256) throw new PublicationError('storage');
    return saved;
  } catch (error) {
    scope.signal.throwIfAborted();
    if (isNimiStorageAlreadyExistsError(error) || isNimiStorageConflictError(error)) throw new PublicationError('conflict');
    throw new PublicationError('storage');
  }
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 1024 &&
  v.every(item => typeof item === 'string' && item.length > 0 && item.length <= 512);
// Unbased notes can be compared with a fresh owner read. They cannot be
// passed to a write as an edition, even if their content looks identical.
type NotesForReview = Pick<PublicationDraft, 'savedAt' | 'plan'> & { source: null };
export type ReviewFile = Saved<PublicationDraft | NotesForReview>;
export async function readReviewFile(scope: StudioScope, id: string): Promise<ReviewFile | null> {
  const record = await readPublicationRecord<PublicationDraft>(scope, await draftPath(id), value => {
    const plan = value?.plan;
    return value?.schema === 'studio.publication/v1' && (value.source == null || value.source.id === id)
      && typeof value.savedAt === 'string' && Number.isFinite(Date.parse(value.savedAt))
      && ['private', 'unlisted', 'public'].includes(plan?.audience)
      && [plan.bodyDescription, plan.tone, plan.cadence].every(s => typeof s === 'string' && s.length <= 2048)
      && strings(plan.selected) && strings(plan.remove) && new Set(plan.selected).size === plan.selected.length
      && new Set(plan.remove).size === plan.remove.length;
  });
  if (!record) return null;
  const { source, savedAt, plan, fingerprint } = record.value;
  if (!source || !validOwnerVersion(source.contentHash, source.revision) || !source.worldId || !source.sourceHash || !source.visibility ||
      !fingerprint || !Object.values(fingerprint).every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))) {
    return { etag: record.etag, value: { savedAt, plan, source: null } };
  }
  return record;
}

export async function readDraft(scope: StudioScope, id: string): Promise<Saved<PublicationDraft> | null> {
  const file = await readReviewFile(scope, id);
  if (!file) return null;
  if (file.value.source === null) throw new PublicationError('changed');
  return { etag: file.etag, value: file.value };
}

// @nimi-authority: rule.realm-persona-studio.asset.release-review
// This saves a local review only. Public permissions and confirmations are
// never persisted as part of the draft and cannot be replayed on reopening.
export async function saveDraft(scope: StudioScope, review: Review, plan: Plan, expected?: string) {
  assertPlan(review, plan);
  const value: PublicationDraft = {
    schema: 'studio.publication/v1', source: revision(review.persona), savedAt: new Date().toISOString(),
    fingerprint: await fingerprint(review.persona, review.files),
    plan: { audience: plan.audience, selected: [...plan.selected], remove: [...plan.remove],
      bodyDescription: plan.bodyDescription, tone: plan.tone, cadence: plan.cadence },
  };
  return writePublicationRecord(scope, await draftPath(review.persona.id), value, expected);
}

function readTransfer(scope: StudioScope, path: string, hash: string) {
  return readPublicationRecord<UploadIntent>(scope, path, item => item?.sha256 === hash
    && (item.historyId === undefined || isAppUlid(item.historyId)) && isAppUlid(item.requestId) && ['started','prepared','sending','uploaded','submitted','canceled','failed'].includes(item.phase)
    && (item.resourceId === undefined ? item.phase === 'started' : /^[a-zA-Z0-9_-]{1,128}$/.test(item.resourceId)));
}

export async function readIntent(scope: StudioScope, file: StudioFile) {
  return readTransfer(scope, await intentPath(file), file.selection.sha256);
}

// Find the exact local original for a known server receipt. Never open a
// file by a server-supplied path, a character name or a replacement choice.
export async function localOriginal(scope: StudioScope, personaId: string, receipt: MediaReceipt) {
  if (!/^sha256:[a-f0-9]{64}$/.test(receipt.sha256)) return;
  try {
    const { role, sha256, mediaType: mime } = receipt;
    const saved = await readTransfer(scope, await transferPath(personaId, role, sha256), sha256);
    if (!saved?.value.historyId || saved.value.resourceId !== receipt.resourceId) return;
    const { content } = await reviewedMedia(scope, { personaId, historyId: saved.value.historyId, sha256, mime });
    if (content.byteLength === receipt.sizeBytes) return new Blob([content.buffer], { type: mime });
  } catch { scope.signal.throwIfAborted(); }
  return undefined;
}

// Only this account's Studio journal for the selected character. It is
// an index for rechecking individual receipts, never evidence of access.
export async function transferHistory(scope: StudioScope, personaId: string) {
  const prefix = await workFolder(personaId) + '/';
  const entries: { role: Role; resourceId: string; sha256: string }[] = [];
  const seen = new Set<string>();
  let cursor = '', unreadable = 0;
  do {
    scope.signal.throwIfAborted();
    if (seen.has(cursor)) throw new PublicationError('storage');
    seen.add(cursor);
    const page = await scope.client.storage.assets.list({ prefix, pageSize: 100, ...(cursor ? { cursor } : {}) });
    for (const asset of page.assets) {
      const path = asset.relativePath;
      if (!path.startsWith(prefix)) continue;
      const match = /^(avatar|portrait|profileCover|referenceImage|voiceSample)\/([a-f0-9]{64})\.json$/.exec(path.slice(prefix.length));
      if (!match) continue;
      try {
        const saved = await readTransfer(scope, path, 'sha256:' + match[2]);
        if (!saved || saved.etag !== asset.sha256) { unreadable++; continue; }
        const { resourceId, sha256, phase } = saved.value;
        if (resourceId && phase !== 'canceled' && phase !== 'failed') {
          entries.push({ role: match[1] as Role, resourceId, sha256 });
        }
      } catch { scope.signal.throwIfAborted(); unreadable++; }
    }
    cursor = page.nextCursor ?? '';
  } while (cursor);
  return { entries, unreadable };
}

export async function startIntent(scope: StudioScope, file: StudioFile, prior?: Saved<UploadIntent>) {
  return writePublicationRecord<UploadIntent>(scope, await intentPath(file), { requestId: createAppUlid(), historyId: file.selection.historyId, phase: 'started', sha256: file.selection.sha256 }, prior?.etag);
}
export async function advanceIntent(scope: StudioScope, file: StudioFile, intent: Saved<UploadIntent>, phase: UploadIntent['phase'], resourceId?: string) {
  const id = resourceId ?? intent.value.resourceId;
  if (!id || intent.value.resourceId && intent.value.resourceId !== id) throw new PublicationError('invalidReceipt');
  return writePublicationRecord<UploadIntent>(scope, await intentPath(file), { ...intent.value, phase, resourceId: id }, intent.etag);
}

export const importRoles = ['avatar', 'profileCover', 'voiceSample'] as const;
export type ImportRole = typeof importRoles[number];
export type PickedOriginal = { role: ImportRole; selection: StudioSelection };
export type Originals = { schema: 'studio.release-originals/v1'; personaId: string; items: PickedOriginal[] };
const originalsPath = async (id: string) => await workFolder(id) + '/originals.json';

export function localRole(role: ImportRole) {
  return role === 'avatar' ? 'portrait' : role === 'profileCover' ? 'cover' : 'voice';
}

export async function readOriginals(scope: StudioScope, id: string) {
  return readPublicationRecord<Originals>(scope, await originalsPath(id), value => value?.schema === 'studio.release-originals/v1'
    && value.personaId === id && Array.isArray(value.items) && value.items.length <= importRoles.length
    && new Set(value.items.map(item => item.role)).size === value.items.length
    && value.items.every(({role, selection: s}) => importRoles.includes(role) && s?.personaId === id &&
      s.role === localRole(role) && isAppUlid(s.historyId) && !s.voiceChoice && typeof s.artifactId === 'string' && !!s.artifactId
      && (role === 'voiceSample' ? s.mime === 'audio/wav' : ['image/png','image/jpeg','image/webp','image/gif'].includes(s.mime))
      && /^sha256:[a-f0-9]{64}$/.test(s.sha256) && /^[a-f0-9]{64}$/.test(s.sourceContentHash)));
}

export async function rememberOriginals(scope: StudioScope, personaId: string, items: PickedOriginal[], etag?: string) {
  return writePublicationRecord<Originals>(scope, await originalsPath(personaId), { schema: 'studio.release-originals/v1', personaId, items }, etag);
}

type GalleryItem = { role: 'portrait' | 'referenceImage'; selection: StudioSelection };
type Gallery = { personaId: string; items: GalleryItem[] };
const galleryPath = async (id: string) => await workFolder(id) + '/gallery.json';

export async function readGallery(scope: StudioScope, id: string) {
  return readPublicationRecord<Gallery>(scope, await galleryPath(id), value => value?.personaId === id && Array.isArray(value.items)
    && value.items.filter(item => item.role === 'portrait').length <= 1
    && new Set(value.items.map(item => item.selection.historyId)).size === value.items.length
    && value.items.every(({ role, selection }) => ['portrait','referenceImage'].includes(role) &&
      selection.personaId === id && selection.role === 'portrait' && isAppUlid(selection.historyId) &&
      ['image/webp','image/png','image/jpeg','image/gif'].includes(selection.mime) &&
      /^sha256:[a-f0-9]{64}$/.test(selection.sha256) && !selection.voiceChoice));
}

export async function changeGallery(scope: StudioScope, id: string, historyId: string, role: GalleryItem['role'],
  current: Saved<Gallery> | null) {
  const existing = current?.value.items ?? [];
  if (!isAppUlid(historyId) || current && current.value.personaId !== id) throw new PublicationError('invalid');
  const remove = existing.some(item => item.role === role && item.selection.historyId === historyId);
  const items = existing.filter(item => item.selection.historyId !== historyId && (role !== 'portrait' || item.role !== 'portrait'));
  if (!remove) {
    const { selection } = await retainStudioMedia(scope, id, 'portrait', historyId);
    items.push({ role, selection });
  }
  return writePublicationRecord<Gallery>(scope, await galleryPath(id), { personaId: id, items }, current?.etag);
}
