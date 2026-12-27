import { describe, expect, it, vi } from 'vitest';
import { Blob as NativeBlob } from 'node:buffer';
import { createStudioTestScope } from '../../../../test/studio-scope-context.js';
import { transferReviewedFile } from './publication-commands.js';
import { planFrom } from './publication-model.js';
import { preferredSampleVoice, readPresetNote, recordSampleVoice, verifyAudition } from './publication-voice.js';
import { publicationFixture } from './publication-test-fixture.js';

const target = { provider: 'vendor', wireDialect: 'vendor.tts', modelId: 'speech-model' };
const choice = { modelKey: JSON.stringify(['cloud', target.provider, target.wireDialect, target.modelId]),
  model: target.modelId, name: 'Harbor', voiceId: 'harbor' };
const selection = { choice, configRevision: '13' };

async function boundSample() {
  const f = await publicationFixture();
  const before = await f.read();
  const voice = before.files.find(file => file.role === 'voiceSample')!;
  await transferReviewedFile(f.scope, before, voice, 'prepare', () => {});
  await f.saveAndCommit({ ...planFrom(before), selected: [voice.key] });
  const desk = await f.read();
  const receipt = desk.official.find(r => r.role === 'voiceSample')!.receipt!;
  const original = f.data.get([...f.data.keys()].find(key => key.endsWith('.wav'))!)!;
  desk.originals = new Map([[receipt.resourceId, new NativeBlob([Uint8Array.from(original.body)], { type: original.mediaType }) as unknown as Blob]]);
  const config = { record: { revision: '13' }, effectiveSelections: [{ state:'ready', capabilityContract:'audio.synthesize',
    resource: { oneofKind:'cloud', cloud: { target: { target: { ...target } } } } }] };
  const get = vi.fn(async () => config);
  const listOptions = vi.fn(async () => ({ kind: 'preset-voices', options: [{ name:choice.name, voiceId:choice.voiceId }] }));
  const scope = createStudioTestScope({ ...f.scope.client, aiConfig: { get, listOptions } });
  f.storeMedia.mockClear();
  f.replace.mockClear();
  return { f, desk, scope, receipt, get, config, listOptions };
}

describe('local author record for a bound voice sample', () => {
  it('checks the original bytes and current model without requesting audio, access or publication', async () => {
    const { f, desk, scope, get, listOptions } = await boundSample();
    const saved = await recordSampleVoice(scope, desk, selection);
    expect(get).toHaveBeenCalledTimes(2);
    expect(listOptions).toHaveBeenCalledWith({ kind:'preset-voices', slotId:'voice' });
    expect((await preferredSampleVoice(scope, f.id))?.value.voice).toEqual(choice);
    expect(await readPresetNote(scope, 'another-character')).toBeNull();
    f.edit({ contentRevision: desk.persona.contentRevision + 1 });
    expect((await preferredSampleVoice(scope, f.id))?.value.voice).toEqual(choice);
    await expect(recordSampleVoice(scope, desk, { ...selection, previousEtag: saved.etag })).rejects.toThrow('changed');
    expect((await readPresetNote(scope, f.id))?.etag).toBe(saved.etag);
    expect(f.storeMedia).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
    expect(f.setAccess).not.toHaveBeenCalled();
    expect(JSON.stringify(saved.value)).not.toMatch(/grant|authorization|connector|filePath|audioBytes|originalUrl|apiKey/i);
  });

  it('rechecks the reviewed sample and the exact voice before requesting synthesis', async () => {
    const { f, desk, scope, receipt, listOptions } = await boundSample();
    const saved = await recordSampleVoice(scope, desk, selection);
    const note = { personaId: f.id, etag: saved.etag };
    await verifyAudition(scope, choice, selection.configRevision, note);
    await expect(verifyAudition(scope, choice, '12', note)).rejects.toThrow('changed');
    await expect(verifyAudition(scope, choice, '13', { ...note, etag: 'older' })).rejects.toThrow('changed');
    const same = { name: choice.name, voiceId: choice.voiceId };
    listOptions.mockResolvedValueOnce({ kind: 'preset-voices', options: [same, same] });
    await expect(verifyAudition(scope, choice, '13', note)).rejects.toThrow('changed');
    f.files.get(receipt.resourceId)!.publicationGeneration = 3;
    await expect(verifyAudition(scope, choice, '13', note)).rejects.toThrow('changed');
    await verifyAudition(scope, choice, '13'); // Explicit manual choice, independent of the sample.
  });

  it('keeps the last record on a conflicting save and stops matching a new delivery generation', async () => {
    const { f, desk, scope, receipt } = await boundSample();
    const saved = await recordSampleVoice(scope, desk, selection);
    await expect(recordSampleVoice(scope, desk, selection)).rejects.toThrow('conflict');
    f.files.get(receipt.resourceId)!.publicationGeneration = 3;
    expect(await preferredSampleVoice(scope, f.id)).toBeUndefined();
    await expect(recordSampleVoice(scope, desk, { ...selection, previousEtag: saved.etag })).rejects.toThrow('changed');
    expect((await readPresetNote(scope, f.id))?.etag).toBe(saved.etag);
  });

  it('refuses another model with the same named preset, an ambiguous catalog and a late configuration change', async () => {
    const { f, desk, scope, get, config, listOptions } = await boundSample();
    await expect(recordSampleVoice(scope, desk, {
      ...selection, choice: { ...choice, modelKey: JSON.stringify(['cloud','different','vendor.tts',target.modelId]) },
    })).rejects.toThrow('changed');
    const same = { name: choice.name, voiceId: choice.voiceId };
    listOptions.mockResolvedValueOnce({ kind:'preset-voices', options: [same, same] });
    await expect(recordSampleVoice(scope, desk, selection)).rejects.toThrow('changed');
    get.mockResolvedValueOnce(config).mockResolvedValueOnce({ ...config, record: { revision:'14' } });
    await expect(recordSampleVoice(scope, desk, selection)).rejects.toThrow('changed');
    expect(await readPresetNote(scope, f.id)).toBeNull();
  });

  it('rejects a different local original of the same length and refuses multiple samples', async () => {
    const { f, desk, scope, receipt } = await boundSample();
    desk.originals!.set(receipt.resourceId, new NativeBlob([Uint8Array.of(4, 2, 3)], { type: 'audio/wav' }) as unknown as Blob);
    await expect(recordSampleVoice(scope, desk, selection)).rejects.toThrow('invalidReceipt');
    desk.official.push({ refId: 'extra-voice', role: 'voiceSample' });
    await expect(recordSampleVoice(scope, desk, selection)).rejects.toThrow('notReady');
    expect(await readPresetNote(scope, f.id)).toBeNull();
  });
});
