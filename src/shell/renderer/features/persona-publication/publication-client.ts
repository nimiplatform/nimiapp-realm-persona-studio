import { extractNimiErrorFields } from '@nimiplatform/sdk';
import type { NimiAppRuntimeClient } from '@nimiplatform/sdk/app';
import type { StudioScope } from '../../app-shell/studio-scope.js';
import { studioWorldCardPresentation } from '../../data/studio-world-core.js';
import { readPersonaCandidate, voiceSampleScript } from '../portfolio/creative-asset-history.js';
import { readSelection, selectionAssetPath, type IdentityRole, type StudioSelection } from '../portfolio/studio-identity.js';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import { ownerConditions } from '../portfolio/portfolio-settings-client.js';
import { reviewedMedia } from '../persona-casting/reviewed-media.js';
import { localOriginal, readGallery, readOriginals, readIntent, type Saved, type UploadIntent } from './publication-files.js';
import { PublicationError, roleOf, type Access, type LiveCheck, type MediaReceipt, type Official, type Review,
  type Role, type StudioFile } from './publication-model.js';

type Base = { personaCharacterId: string; baseContentHash: string; baseContentRevision: number };
type Target = Base & { role: Role; resourceId: string };
export type Transfer = Base & {
  role: Role; relativePath: string; sizeBytes: number; sha256: string; mediaType: string; requestId: string;
} & ({ action: 'prepare'; resourceId?: never } | { action: 'upload' | 'finalize' | 'status' | 'cancel'; resourceId: string });
type NativePublication = NimiAppRuntimeClient & {
  realm: {
    personaCharacter: { getReadiness(id: string): Promise<LiveCheck> };
    personaMedia: {
      inspectMedia(target: Target): Promise<MediaReceipt>;
      setAccess(input: Target & { sha256: string; expectedAccess: Access; deliveryAccess: Access; expectedPublicationGeneration: number; confirmed: true }): Promise<MediaReceipt>;
      storeMedia(input: Transfer): Promise<MediaReceipt>;
    };
  };
};

// The only source is the App Shell's current SDK client. Older registered
// packages omit all or part of these protected operations. Never issue a
// raw command or silently substitute a profile or visibility write.
function supportsPublication(client: NimiAppRuntimeClient): client is NativePublication {
  if (!('auth' in client) || !('getReadiness' in client.realm.personaCharacter)
    || typeof client.realm.personaCharacter.getReadiness !== 'function' || !('personaMedia' in client.realm)) return false;
  const api = client.realm.personaMedia;
  return Boolean(api && typeof api === 'object' && 'inspectMedia' in api && typeof api.inspectMedia === 'function'
    && 'setAccess' in api && typeof api.setAccess === 'function' && 'storeMedia' in api && typeof api.storeMedia === 'function');
}
export function publisher(scope: StudioScope) {
  scope.signal.throwIfAborted();
  const client = scope.client;
  if (!supportsPublication(client)) throw new PublicationError('unsupported');
  return client.realm;
}
export function sourceInput(p: OwnerPersonaCharacter): Base {
  return { personaCharacterId: p.id, ...ownerConditions(p) };
}
export function publicationFailure(error: unknown) {
  if (error instanceof PublicationError) return error;
  const { reasonCode, code } = extractNimiErrorFields(error);
  const reason = String(reasonCode || code || '').toLowerCase().replaceAll('_', '-');
  if (reason.endsWith('account-changed') || reason === 'auth-account-context-changed' || reason === 'session-invalid') return new PublicationError('accountChanged');
  if (reason === 'resource-access-version-conflict') return new PublicationError('accessChanged');
  if (reason.includes('conflict') || reason.includes('aborted')) return new PublicationError('conflict');
  if (reason.includes('capability') || reason.includes('unimplemented') || reason.includes('unsupported')) return new PublicationError('unsupported');
  if (reason.includes('denied') || reason.includes('forbidden')) return new PublicationError('permission');
  if (reason.includes('not-found')) return new PublicationError('notFound');
  if (reason.includes('invalid')) return new PublicationError('invalid');
  return new PublicationError('unavailable');
}

export async function getLiveCheck(scope: StudioScope, p: OwnerPersonaCharacter) {
  const value = await publisher(scope).personaCharacter.getReadiness(p.id);
  scope.signal.throwIfAborted();
  if (value.personaCharacterId !== p.id || value.worldId !== p.worldId || value.sourceHash !== p.sourceHash ||
      value.contentHash !== p.contentHash || value.contentRevision !== p.contentRevision ||
      value.coverageStatus !== p.materializationReadiness.status || value.validityStatus !== p.validity.status) {
    throw new PublicationError('changed');
  }
  return value;
}

async function verifiedFile(scope: StudioScope, role: Role, selection: StudioSelection): Promise<StudioFile> {
  const { content, mime } = await reviewedMedia(scope, selection);
  const key = role + '-' + selection.historyId;
  return { key, role, selection, sizeBytes: content.byteLength, blob: new Blob([content.buffer], { type: mime }) };
}

export async function inspectFile(scope: StudioScope, p: OwnerPersonaCharacter, ref: { role: Role; resourceId: string }) {
  const r = await publisher(scope).personaMedia.inspectMedia({ ...sourceInput(p), role: ref.role, resourceId: ref.resourceId });
  scope.signal.throwIfAborted();
  if (r.resourceId !== ref.resourceId || r.role !== ref.role) throw new PublicationError('invalidReceipt');
  return r;
}

export async function transferStatus(scope: StudioScope, p: OwnerPersonaCharacter, file: StudioFile, intent: UploadIntent) {
  if (!intent.resourceId || intent.sha256 !== file.selection.sha256) throw new PublicationError('invalidReceipt');
  const detail = await publisher(scope).personaMedia.storeMedia({ ...sourceInput(p), action: 'status',
    requestId: intent.requestId, resourceId: intent.resourceId, role: file.role, relativePath: await selectionAssetPath(file.selection),
    mediaType: file.selection.mime, sizeBytes: file.sizeBytes, sha256: file.selection.sha256 });
  scope.signal.throwIfAborted();
  if (detail.role !== file.role || detail.resourceId !== intent.resourceId || detail.sha256 !== intent.sha256 ||
      detail.mediaType !== file.selection.mime || detail.sizeBytes !== file.sizeBytes) throw new PublicationError('invalidReceipt');
  return detail;
}

export type FileState = { intent?: Saved<UploadIntent>; receipt?: MediaReceipt; error?: PublicationError };
export type PriorMedia = { receipts: MediaReceipt[]; unverified: number };
export type Desk = Review & { originalsEtag?: string; states: Map<string, FileState>; originals?: Map<string, Blob>; sampleScript?: string; prior?: PriorMedia };
const localRoles: [IdentityRole, Role][] = [['portrait','avatar'], ['cover','profileCover'], ['voice','voiceSample']];

async function inspectOfficial(scope: StudioScope, p: OwnerPersonaCharacter, live: boolean) {
  const rows: Official[] = [];
  for (const ref of p.profile.assets.resourceRefs) {
    const role = roleOf(ref);
    const row: Official = { role, refId: ref.refId };
    if (role && live) {
      try { row.receipt = await inspectFile(scope, p, { role, resourceId: ref.refId }); }
      catch (error) {
        scope.signal.throwIfAborted();
        const failure = publicationFailure(error);
        if (failure.problem === 'accountChanged') throw failure;
      }
    }
    rows.push(row);
  }
  return rows;
}

export async function readPublication(scope: StudioScope, id: string, includeOriginals = true): Promise<Desk> {
  scope.signal.throwIfAborted();
  const p = await scope.client.realm.personaCharacter.getOwned(id);
  scope.signal.throwIfAborted();
  if (p.id !== id || p.visibility === 'system') throw new PublicationError('permission');
  const missing: Role[] = [];
  const [world, files] = await Promise.all([
    scope.client.realm.worldCore.get(p.worldId).catch(() => null),
    Promise.all(localRoles.map(async ([local, role]) => {
      try {
        const selection = await readSelection(scope, id, local);
        return selection ? await verifiedFile(scope, role, selection) : null;
      } catch { scope.signal.throwIfAborted(); missing.push(role); return null; }
    })),
  ]);
  scope.signal.throwIfAborted();
  const supported = supportsPublication(scope.client);
  const selected = files.filter((value): value is StudioFile => Boolean(value));
  const gallery = await readGallery(scope, id).catch(() => {
    scope.signal.throwIfAborted();
    missing.push('portrait', 'referenceImage');
    return null;
  });
  for (const { role, selection } of gallery?.value.items ?? []) {
    try { selected.push(await verifiedFile(scope, role, selection)); }
    catch { scope.signal.throwIfAborted(); missing.push(role); }
  }
  const imported = await readOriginals(scope, id);
  for (const {role, selection} of imported?.value.items ?? []) {
    if (selected.some(f => f.role === role && f.selection.sha256 === selection.sha256)) continue;
    try { selected.push({ ...await verifiedFile(scope, role, selection), imported: true }); }
    catch { scope.signal.throwIfAborted(); missing.push(role); }
  }
  const states = new Map<string, FileState>();
  let sampleScript: string | undefined;
  const sample = selected.find(file => file.role === 'voiceSample' && !file.imported);
  if (sample) {
    try {
      const take = await readPersonaCandidate(scope, id, sample.selection.historyId);
      if (take.artifactIds?.[0] === sample.selection.artifactId) sampleScript = voiceSampleScript(take);
    } catch { scope.signal.throwIfAborted(); }
  }
  const official = await inspectOfficial(scope, p, supported);
  const originals = new Map<string, Blob>();
  if (includeOriginals) for (const ref of official) {
    const receipt = ref.receipt;
    if (!receipt?.ready || !ref.role) continue;
    const current = selected.find(file => file.role === receipt.role && file.selection.sha256 === receipt.sha256
      && file.sizeBytes === receipt.sizeBytes && file.selection.mime === receipt.mediaType);
    const blob = current?.blob ?? await localOriginal(scope, p.id, receipt);
    if (blob) originals.set(ref.refId, blob);
  }
  for (const file of selected) {
    const state: FileState = {};
    try {
      state.intent = await readIntent(scope, file) ?? undefined;
      const resourceId = state.intent?.value.resourceId;
      if (resourceId && supported) {
        const saved = official.find(r => r.refId === resourceId && r.role === file.role)?.receipt;
        if (saved) state.receipt = saved;
        else {
          state.receipt = await transferStatus(scope, p, file, state.intent!.value);
        }
        if (state.receipt.sha256 !== file.selection.sha256 || state.receipt.sizeBytes !== file.sizeBytes ||
            state.receipt.mediaType !== file.selection.mime) throw new PublicationError('invalidReceipt');
      }
    } catch (error) {
      scope.signal.throwIfAborted();
      state.receipt = undefined;
      state.error = publicationFailure(error);
      if (state.error.problem === 'accountChanged') throw state.error;
    }
    states.set(file.key, state);
  }
  scope.signal.throwIfAborted();
  // Delivery can finish while a file is being inspected. Take the source
  // check last so the review never pairs a new receipt with an older verdict.
  const readiness = await getLiveCheck(scope, p).catch(error => publicationFailure(error));
  scope.signal.throwIfAborted();
  if (readiness instanceof PublicationError && readiness.problem === 'accountChanged') throw readiness;
  const live = readiness instanceof PublicationError ? undefined : readiness;
  const service: Review['service'] = readiness instanceof PublicationError
    ? readiness.problem === 'changed' ? 'stale' : readiness.problem === 'unsupported' ? 'unsupported' : 'offline' : 'available';
  return { persona: p, originalsEtag: imported?.etag, originals, files: selected, missing: [...new Set(missing)], official, live, service, states, sampleScript,
    worldName: world?.id === p.worldId ? studioWorldCardPresentation(world).worldName ?? '' : '',
    worldVisibility: world?.id === p.worldId ? world.visibility : '' };
}

// A display-only projection of media proven to belong to the current
// owner profile. A local import by itself is never a published image.
export async function readBoundDisplay(scope: StudioScope, id: string): Promise<Partial<Record<IdentityRole, Blob>> | null> {
  if (!supportsPublication(scope.client) || !(await readOriginals(scope, id))?.value.items.length) return null;
  const desk = await readPublication(scope, id);
  if (!desk.live || desk.service !== 'available') return null;
  const result: Partial<Record<IdentityRole, Blob>> = {};
  const presentation = desk.persona.profile.presentation;
  for (const [local, role] of localRoles) {
    const ref = desk.official.find(r => r.role === role && (role === 'avatar' ? r.refId === presentation.avatarResourceRef :
      role === 'profileCover' ? r.refId === presentation.profileCoverResourceRef : true));
    if (!ref?.receipt?.ready || !ref.receipt.publicationGeneration) continue;
    const original = desk.originals?.get(ref.refId);
    if (original) result[local] = original;
  }
  scope.signal.throwIfAborted();
  return result;
}
