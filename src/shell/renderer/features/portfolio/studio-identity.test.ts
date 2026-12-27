import { describe, expect, it, vi } from 'vitest';
import { createStudioTestScope } from '../../../../test/studio-scope.js';
import { clearStudioMedia, readSelection, readSelectionMedia, selectStudioMedia } from './studio-identity.js';
import { activeSpeechModel, matchedVoice, reusableVoice, type VoiceChoice } from './voice-choice.js';
import { CREATIVE_ASSET_HISTORY_STORAGE_PATH } from './creative-asset-history.js';

const historyId = '01J00000000000000000000002';
const otherId = '01J00000000000000000000003';
const owner = 'author/character';
const saved = {
  id: historyId, personaId: owner, kind: 'runtime-image-candidate', label: 'Portrait',
  sourceContentHash: 'hash', sourceKind: 'generated', reviewState: 'candidate-only',
  artifactIds: ['source-1'], createdAt: '2026-09-01T12:00:00.000Z', source: 'Runtime',
  detail: 'A drawing.', publicTruth: false,
};
function environment() {
  const docs = new Map<string, unknown>([[CREATIVE_ASSET_HISTORY_STORAGE_PATH, [saved]]]);
  const media = new Map<string, object>();
  const readJson = vi.fn(async (path: string) => {
    if (!docs.has(path)) throw { code: 'not-found' };
    return { value: docs.get(path) };
  });
  const writeJson = vi.fn(async (path: string, value: unknown) => { docs.set(path, value); });
  const bytes = new Uint8Array([1, 2, 3]);
  let mime = 'image/png';
  const adoptArtifact = vi.fn(async ({ relativePath }: { relativePath: string }) => {
    if (media.has(relativePath)) throw { code: 'already-exists' };
    const record = { relativePath, sha256: 'sha256:' + 'a'.repeat(64), mediaType: mime, sizeBytes: bytes.length };
    media.set(relativePath, record);
    return record;
  });
  const read = vi.fn(async ({ relativePath }: { relativePath: string }) => ({
    asset: media.get(relativePath), body: [bytes],
  }));
  const target = { provider: 'cloud-provider', wireDialect: 'speech', modelId: 'reader' };
  const get = vi.fn(async () => ({ record: { revision: 'r1' }, effectiveSelections: [
    { capabilityContract: 'audio.synthesize', state: 'ready', resource: { oneofKind: 'cloud', cloud: { target: { target } } } },
  ] }));
  const options = [{ voiceId: 'speaker', name: 'Speaker' }];
  const scope = createStudioTestScope({
    storage: {
      readJson, writeJson, removeJson: async (path: string) => docs.delete(path),
      assets: { adoptArtifact, read, stat: async (path: string) => media.get(path) },
    },
    ai: { artifacts: { read: async () => ({ bytes, mimeType: mime, sizeBytes: bytes.length }) } },
    aiConfig: { get, listOptions: async () => ({ kind: 'preset-voices', options }) },
  });
  async function addVoice() {
    mime = 'audio/wav';
    const model = await activeSpeechModel(scope);
    const choice: VoiceChoice = { ...options[0]!, modelKey: model.key, model: model.name };
    docs.set(CREATIVE_ASSET_HISTORY_STORAGE_PATH, [{ ...saved, kind: 'voice-demo-candidate', voiceChoice: choice }]);
    return choice;
  }
  return { scope, addVoice, docs, adoptArtifact, read, writeJson, options, target };
}

describe('private Studio artwork', () => {
  it('adopts a typed image, keeps it independent from bounded history and only clears the requested role', async () => {
    const { scope, docs, adoptArtifact } = environment();
    const original = await selectStudioMedia(scope, owner, 'portrait', historyId);
    expect(adoptArtifact).toHaveBeenCalledWith(expect.objectContaining({ relativePath: expect.stringMatching(/\.png$/), overwrite: false }));
    await selectStudioMedia(scope, owner, 'cover', historyId);
    docs.set(CREATIVE_ASSET_HISTORY_STORAGE_PATH, []);
    const current = await readSelection(scope, owner, 'portrait');
    expect(current).toEqual(original.selection);
    expect((await readSelectionMedia(scope, current!)).size).toBe(3);
    expect(await readSelection(scope, 'someone-else', 'portrait')).toBeNull();
    await clearStudioMedia(scope, owner, 'cover');
    expect(await readSelection(scope, owner, 'cover')).toBeNull();
    expect(await readSelection(scope, owner, 'portrait')).toEqual(current);
  });
  it('rejects foreign candidates, wrong media and tampered metadata', async () => {
    const { scope, docs, adoptArtifact } = environment();
    await expect(selectStudioMedia(scope, 'unknown', 'cover', historyId)).rejects.toThrow();
    await expect(selectStudioMedia(scope, owner, 'voice', historyId)).rejects.toThrow();
    expect(adoptArtifact).not.toHaveBeenCalled();
    const { selection } = await selectStudioMedia(scope, owner, 'portrait', historyId);
    const key = [...docs.keys()].find((p) => p.endsWith('portrait.json'))!;
    docs.set(key, { ...selection, personaId: 'other' });
    await expect(readSelection(scope, owner, 'portrait')).rejects.toThrow();
  });
  it('preserves the existing choice if adopted media cannot be re-read completely', async () => {
    const { scope, docs, read } = environment();
    await selectStudioMedia(scope, owner, 'cover', historyId);
    docs.set(CREATIVE_ASSET_HISTORY_STORAGE_PATH, [{ ...saved, id: otherId }]);
    read.mockImplementationOnce(async () => { throw Error('Media offline'); });
    await expect(selectStudioMedia(scope, owner, 'cover', otherId)).rejects.toThrow('Media offline');
    expect((await readSelection(scope, owner, 'cover'))?.historyId).toBe(historyId);
  });
});

describe('named speech preferences', () => {
  it('checks the model identity and preset, independently of display name or config revision', async () => {
    const { scope, addVoice, target, options } = environment();
    const choice = await addVoice();
    const { selection } = await selectStudioMedia(scope, owner, 'voice', historyId);
    expect(selection.voiceChoice).toEqual(choice);
    const model = await activeSpeechModel(scope);
    expect(matchedVoice(choice, { ...model, revision: 'another' }, options)).toBe(true);
    expect(matchedVoice(choice, model, [...options, ...options])).toBe(false);
    expect(matchedVoice(choice, model, [{ voiceId: 'another' }])).toBe(false);
    target.provider = 'another-provider';
    expect(matchedVoice(choice, await activeSpeechModel(scope), options)).toBe(false);
    await expect(selectStudioMedia(scope, owner, 'voice', historyId)).rejects.toThrow();
    expect((await readSelection(scope, owner, 'voice'))?.voiceChoice).toEqual(choice);
  });
  it.each(['default', 'Default', 'user-custom', 'random'])('does not describe %s as a repeatable speaker', async (voiceId) => {
    const { addVoice } = environment();
    expect(reusableVoice({ ...await addVoice(), voiceId })).toBe(false);
  });
});
