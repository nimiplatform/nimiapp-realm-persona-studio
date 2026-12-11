import { studioTestScope } from '../../../../test/studio-scope.js';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyLocalImportMime, detectLocalAssetImportCapability, getLocalAssetImportCapability, importLocalAssetFile,
  loadLocalImportedAssetRecords, removeLocalImportedAsset, LOCAL_IMPORT_STORAGE_PATH, LOCAL_IMPORT_MAX_BYTES,
} from './local-import-store.js';
import type { StudioScope } from '../../app-shell/studio-scope.js';

function setup() {
  let value: unknown = [];
  const media = new Map<string, { bytes: Uint8Array; mimeType: string; sizeBytes: number }>();
  const uploadStream = vi.fn(async (input: { body: Uint8Array; mimeType: string }) => {
    const artifactId = 'artifact-' + media.size;
    media.set(artifactId, { bytes: input.body, mimeType: input.mimeType, sizeBytes: input.body.byteLength });
    return { artifactId, sizeBytes: input.body.byteLength, mimeType: input.mimeType };
  });
  const read = vi.fn(async (id: string) => {
    const item = media.get(id);
    if (!item) throw new Error('ARTIFACT_FORBIDDEN');
    return item;
  });
  const writeJson = vi.fn(async (_path: string, next: unknown) => { value = structuredClone(next); });
  const readJson = vi.fn(async () => ({ value: structuredClone(value) }));
  const capability = detectLocalAssetImportCapability({ ai: { artifacts: { uploadStream, read } }, storage: { readJson, writeJson } });
  const file = (name = 'portrait.png') => ({
    name, type: 'image/png', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  }) as File;
  return { capability, file, uploadStream, read, writeJson, readJson, media, value: () => value };
}

describe('protected local asset import', () => {
  it('admits only image MIME types in the installed published contract', () => {
    expect(classifyLocalImportMime(' IMAGE/PNG ')).toBe('image');
    for (const mime of ['audio/mpeg', 'image/svg+xml', 'video/mp4', 'application/pdf']) expect(classifyLocalImportMime(mime)).toBeNull();
  });
  it('rejects unavailable, empty, oversized and unsupported inputs before uploadStream', async () => {
    const s = setup();
    expect(await importLocalAssetFile(studioTestScope, s.file(), detectLocalAssetImportCapability({}))).toMatchObject({ ok: false, failure: 'capability-unavailable' });
    expect(await importLocalAssetFile(studioTestScope, { ...s.file(), type: 'audio/wav' } as File, s.capability)).toMatchObject({ ok: false, failure: 'unsupported-media-type' });
    expect(await importLocalAssetFile(studioTestScope, { ...s.file(), size: 0 } as File, s.capability)).toMatchObject({ ok: false, failure: 'unsupported-media-type' });
    expect(await importLocalAssetFile(studioTestScope, { ...s.file(), size: LOCAL_IMPORT_MAX_BYTES + 1 } as File, s.capability)).toMatchObject({ ok: false, failure: 'file-too-large' });
    expect(s.uploadStream).not.toHaveBeenCalled();
  });
  it('persists only metadata and restores the exact Runtime artifact', async () => {
    const s = setup();
    const added = await importLocalAssetFile(studioTestScope, s.file(), s.capability);
    expect(added).toMatchObject({ ok: true, record: { artifactId: 'artifact-0', previewUrl: 'data:image/png;base64,AQID' } });
    expect(s.writeJson).toHaveBeenCalledWith(LOCAL_IMPORT_STORAGE_PATH, expect.any(Array));
    expect(JSON.stringify(s.value())).not.toMatch(/data:|blob:|previewUrl|AQID/);
    const reopened = await loadLocalImportedAssetRecords(studioTestScope, s.capability);
    expect(reopened).toMatchObject({ unavailableCount: 0, failure: null, records: [added.record] });
  });
  it('retains missing artifact metadata and removes only the selected library entry', async () => {
    const s = setup();
    const first = await importLocalAssetFile(studioTestScope, s.file(), s.capability);
    const second = await importLocalAssetFile(studioTestScope, s.file('other.png'), s.capability);
    if (!first.ok || !second.ok) throw new Error('fixture import failed');
    s.media.delete(first.record.artifactId);
    expect(await loadLocalImportedAssetRecords(studioTestScope, s.capability)).toMatchObject({
      unavailableCount: 1, records: [{ id: first.record.id, previewUrl: null }, { id: second.record.id }],
    });
    expect(await removeLocalImportedAsset(studioTestScope, first.record.id, s.capability)).toEqual({ ok: true });
    expect((await loadLocalImportedAssetRecords(studioTestScope, s.capability)).records.map((item) => item.id)).toEqual([second.record.id]);
    expect(s.media.has(second.record.artifactId)).toBe(true);
  });
  it('does not report success when storage fails and serializes concurrent writes', async () => {
    const s = setup();
    s.writeJson.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await importLocalAssetFile(studioTestScope, s.file(), s.capability)).toMatchObject({ ok: false, failure: 'local-import-failed' });
    await Promise.all([importLocalAssetFile(studioTestScope, s.file('one.png'), s.capability), importLocalAssetFile(studioTestScope, s.file('two.png'), s.capability)]);
    expect((await loadLocalImportedAssetRecords(studioTestScope, s.capability)).records).toHaveLength(2);
  });
  it('rejects corrupt metadata and mismatched read responses without erasing the index', async () => {
    const s = setup();
    await importLocalAssetFile(studioTestScope, s.file(), s.capability);
    s.read.mockResolvedValueOnce({ bytes: new Uint8Array([1]), mimeType: 'audio/wav', sizeBytes: 1 });
    expect(await loadLocalImportedAssetRecords(studioTestScope, s.capability)).toMatchObject({ unavailableCount: 1 });
    s.readJson.mockResolvedValueOnce({ value: [{ broken: true }] });
    expect(await removeLocalImportedAsset(studioTestScope, '01J00000000000000000000003', s.capability)).toEqual({ ok: false, failure: 'local-import-remove-failed' });
    expect((await loadLocalImportedAssetRecords(studioTestScope, s.capability)).records).toHaveLength(1);
  });
  it('routes getLocalAssetImportCapability artifact upload/read and storage to live scopeB after reconnect', async () => {
    const setupClient = () => {
      let value: unknown = [];
      const media = new Map<string, { bytes: Uint8Array; mimeType: string; sizeBytes: number }>();
      const uploadStream = vi.fn(async (input: { body: Uint8Array; mimeType: string }) => {
        const artifactId = `artifact-${media.size}`;
        media.set(artifactId, { bytes: input.body, mimeType: input.mimeType, sizeBytes: input.body.byteLength });
        return { artifactId, sizeBytes: input.body.byteLength, mimeType: input.mimeType };
      });
      const read = vi.fn(async (id: string) => {
        const item = media.get(id);
        if (!item) throw new Error('ARTIFACT_FORBIDDEN');
        return item;
      });
      const writeJson = vi.fn(async (_path: string, next: unknown) => { value = structuredClone(next); });
      const readJson = vi.fn(async () => ({ value: structuredClone(value) }));
      const removeJson = vi.fn(async () => undefined);
      return {
        client: { ai: { artifacts: { uploadStream, read } }, storage: { readJson, writeJson, removeJson } },
        uploadStream, read, writeJson, readJson,
      };
    };
    const clientA = setupClient();
    const clientB = setupClient();
    const ctrlA = new AbortController();
    const ctrlB = new AbortController();
    let liveClient: unknown = clientA.client;
    let liveSignal = ctrlA.signal;
    const sessionScope = {
      get client() { return liveClient; },
      get signal() { return liveSignal; },
      viewKey: 'view-reconnect',
    } as StudioScope;

    // Capability obtained on scopeA before disconnect.
    const capability = getLocalAssetImportCapability(sessionScope);
    expect(capability.available).toBe(true);

    // Disconnect scopeA and reconnect to scopeB.
    ctrlA.abort();
    liveClient = clientB.client;
    liveSignal = ctrlB.signal;

    const file = {
      name: 'reconnected.png',
      type: 'image/png',
      size: 3,
      arrayBuffer: async () => new Uint8Array([4, 5, 6]).buffer,
    } as File;
    const imported = await importLocalAssetFile(sessionScope, file, capability);
    expect(imported).toMatchObject({ ok: true, record: { title: 'reconnected.png', artifactId: 'artifact-0' } });
    expect(clientA.uploadStream).not.toHaveBeenCalled();
    expect(clientA.read).not.toHaveBeenCalled();
    expect(clientA.writeJson).not.toHaveBeenCalled();
    expect(clientB.uploadStream).toHaveBeenCalledTimes(1);
    expect(clientB.read).toHaveBeenCalledTimes(1);
    expect(clientB.writeJson).toHaveBeenCalledTimes(1);
  });
});
