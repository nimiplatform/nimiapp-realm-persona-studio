import { expect, vi } from 'vitest';
import { createStudioTestScope } from '../../../../test/studio-scope.js';
import { persona, world } from '../portfolio/portfolio-client.test-helpers.js';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import { selectionAssetPath, type StudioSelection } from '../portfolio/studio-identity.js';
import { commitReviewedPublication } from './publication-commands.js';
import { readPublication, type Transfer } from './publication-client.js';
import { readDraft, saveDraft } from './publication-files.js';
import type { MediaReceipt, Plan } from './publication-model.js';

const noop = () => {};
async function hash(body: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(body));
  return 'sha256:' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

export async function publicationFixture(withoutMedia = false) {
  let source: OwnerPersonaCharacter = { ...persona, visibility: 'private', contentRevision: 3 };
  const id = source.id;
  const data = new Map<string, { body: Uint8Array; mediaType: string; sha256: string }>();
  const chosen = new Map<string, StudioSelection>();
  const files = new Map<string, MediaReceipt>();
  const sessions = new Map<string, string>();
  let serial = 0;
  async function choose(role: StudioSelection['role'], seed: number) {
    const bytes = Uint8Array.of(seed, 2, 3);
    const mime = role === 'voice' ? 'audio/wav' : 'image/png';
    const selected: StudioSelection = {
      role, personaId: id, historyId: '01J0000000000000000000000' + seed, artifactId: 'local-asset-' + seed,
      sourceContentHash: source.contentHash, selectedAt: '2026-12-23T01:00:00Z', sha256: await hash(bytes), mime,
      ...(role === 'voice' ? { voiceChoice: { name: 'Named', voiceId: 'preset-one', model: 'speaker', modelKey: 'private-route' } } : {}),
    };
    chosen.set(role, selected);
    data.set(await selectionAssetPath(selected), { body: bytes, mediaType: mime, sha256: selected.sha256 });
  }
  await choose('portrait', 1);
  await choose('cover', 2);
  await choose('voice', 3);
  const list = vi.fn(async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
    const found = Array.from(data.entries()).filter(([path]) => path.startsWith(prefix));
    const start = Number(cursor ?? 0);
    return { assets: found.slice(start, start + 2).map(([relativePath, record]) => ({
      relativePath, mediaType: record.mediaType, sizeBytes: record.body.length, sha256: record.sha256,
    })), nextCursor: start + 2 < found.length ? String(start + 2) : '' };
  });
  const assets = {
    list,
    async read({ relativePath }: { relativePath: string }) {
      const item = data.get(relativePath);
      if (!item) throw { code: 'not-found' };
      return { asset: { relativePath, sizeBytes: item.body.length, sha256: item.sha256, mediaType: item.mediaType }, body: [item.body] };
    },
    async write({ relativePath, body, expectedSha256, overwrite, mediaType }: { relativePath: string; body: Uint8Array; mediaType: string; expectedSha256?: string; overwrite?: boolean }) {
      const before = data.get(relativePath);
      if (before && (overwrite === false || before.sha256 !== expectedSha256)) throw { code: 'APP_STORAGE_CONTENT_CONFLICT' };
      const sha256 = await hash(body);
      data.set(relativePath, { body, mediaType, sha256 });
      return { relativePath, sha256, mediaType, sizeBytes: body.byteLength };
    },
  };
  const state = { world: 'public', stale: false, losePut: false, loseFinalize: false, pending: false, invalidReceipt: false };
  const getReadiness = vi.fn(async () => ({
    personaCharacterId: id, worldId: source.worldId, sourceHash: source.sourceHash,
    contentHash: source.contentHash, contentRevision: source.contentRevision + (state.stale ? 1 : 0),
    validityStatus: source.validity.status, coverageStatus: source.materializationReadiness.status,
    publicMediaIssues: source.profile.assets.resourceRefs.filter(r => files.get(r.refId)?.deliveryAccess !== 'PUBLIC')
      .map(r => ({ refId: r.refId, code: 'resource_not_public', path: 'assets.resourceRefs' })),
    discoveryBlockers: [...(state.world === 'public' ? [] : ['world_not_public']), ...(source.visibility === 'public' ? [] : ['source_not_public'])],
    packetBlockers: source.profile.assets.resourceRefs.length ? [] : ['profile_incomplete'],
  }));
  const replace = vi.fn(async input => {
    expect(input.baseContentHash).toBe(source.contentHash);
    expect(input.baseContentRevision).toBe(source.contentRevision);
    expect(input.worldId).toBe(source.worldId);
    expect(input.lorebookDeclaration).toEqual(source.lorebookDeclaration);
    expect(input.origin).toEqual(source.origin);
    expect(JSON.stringify(input)).not.toMatch(/local-asset|preset-one|private-route|identity\/|profileHash|profileCoverage|requestId/);
    source = { ...source, visibility: input.visibility, profile: { ...source.profile, ...input.profile },
      contentHash: (source.contentRevision + 1).toString(16).repeat(64), contentRevision: source.contentRevision + 1 };
    return source;
  });
  const storeMedia = vi.fn(async (input: Transfer) => {
    expect(input.baseContentRevision).toBe(source.contentRevision);
    if (input.action === 'prepare' && !sessions.has(input.requestId)) {
      const resourceId = 'resource-' + ++serial;
      sessions.set(input.requestId, resourceId);
      files.set(resourceId, { resourceId, role: input.role, ready: false, publicationGeneration: null, deliveryAccess: 'SIGNED', deliveryState: 'PROCESSING',
        uploadState: 'PREPARED', mediaType: input.mediaType, sha256: input.sha256, failureCode: '', revocationNotBefore: '',
        putConfirmed: false, expiresAt: '2099-01-01T00:00:00.000Z', sizeBytes: input.sizeBytes });
    }
    const resourceId = sessions.get(input.requestId)!;
    expect(input.resourceId ?? resourceId).toBe(resourceId);
    const record = files.get(resourceId)!;
    if (input.action === 'upload') {
      if (state.losePut) throw Error('network');
      return { ...record, putConfirmed: true };
    }
    if (input.action === 'finalize') {
      if (state.loseFinalize) throw Error('network');
      Object.assign(record, state.pending ? { uploadState: 'QUEUED' } : { ready: true, publicationGeneration: 1, deliveryState: 'READY', uploadState: 'COMMITTED' });
    }
    if (input.action === 'cancel') record.uploadState = 'CANCELED';
    return { ...record, ...(state.invalidReceipt ? { sha256: 'wrong' } : {}) };
  });
  const inspectMedia = vi.fn(async input => ({ ...files.get(input.resourceId)! }));
  const setAccess = vi.fn(async input => {
    expect(Object.keys(input).sort()).toEqual(['baseContentHash','baseContentRevision','confirmed','deliveryAccess','expectedAccess','expectedPublicationGeneration','personaCharacterId','resourceId','role','sha256']);
    const r = files.get(input.resourceId)!;
    expect(input.confirmed).toBe(true);
    expect(input.expectedAccess).toBe(r.deliveryAccess);
    expect(input.sha256).toBe(r.sha256);
    expect(r.ready).toBe(true);
    expect(input.expectedPublicationGeneration).toBe(r.publicationGeneration);
    r.deliveryAccess = input.deliveryAccess;
    r.publicationGeneration = r.publicationGeneration! + 1;
    return { ...r };
  });
  const scope = createStudioTestScope({
    auth: {}, realm: { worldCore: { get: async () => ({ ...world, visibility: state.world }) },
      personaCharacter: { getOwned: async () => source, replace,
        toProfileInput: ({profileHash: _one,profileCoverage: _two,...rest}: OwnerPersonaCharacter['profile']) => rest,
        ...(!withoutMedia && { getReadiness }) },
      ...(!withoutMedia && { personaMedia: { inspectMedia, setAccess, storeMedia } }) },
    storage: { assets, readJson: async (path: string) => {
      const selected = chosen.get(path.split('/').at(-1)!.split('.')[0]!);
      if (!selected) throw {code:'not-found'};
      return { value: selected };
    } },
  });
  async function removeDraftBasis(field: 'source' | 'contentHash' | 'revision' | 'foreign' = 'revision') {
    const item = [...data.entries()].find(([path]) => path.endsWith('/review.json'))?.[1];
    if (!item) throw new Error('No stored edition');
    const draft = JSON.parse(new TextDecoder().decode(item.body));
    if (field === 'source') delete draft.source;
    else if (field === 'foreign') draft.source.id = 'other';
    else delete draft.source[field];
    item.body = new TextEncoder().encode(JSON.stringify(draft));
    item.sha256 = await hash(item.body);
    return item.sha256;
  }
  const read = () => readPublication(scope, id);
  async function saveAndCommit(plan: Plan) {
    const current = await read();
    const latest = await readDraft(scope, id);
    const saved = await saveDraft(scope, current, plan, latest?.etag);
    return commitReviewedPublication(scope, current, plan, saved.etag, noop);
  }
  return { id, read, state, files, data, chosen, scope, list, inspectMedia, removeDraftBasis, choose, replace, storeMedia, setAccess, getReadiness, saveAndCommit,
    edit: (changes: Partial<OwnerPersonaCharacter>) => { source = { ...source, ...changes }; } };
}
