import { describe, expect, it, vi } from 'vitest';
import { createStudioTestScope } from '../../../../test/studio-scope.js';
import { publicationFixture } from './publication-test-fixture.js';
import { keepOriginals, localPick, intakeLimit } from './publication-intake.js';
import { readOriginals } from './publication-files.js';
import { readBoundDisplay, readPublication } from './publication-client.js';
import { chooseEditionFile, planFrom, chosenFiles } from './publication-model.js';
import { transferReviewedFile } from './publication-commands.js';

const png = () => new File([Uint8Array.of(5, 1, 2)], 'new.png', { type:'image/png' });
const wav = () => new File([Uint8Array.of(6, 3, 4)], 'spoken.wav', { type:'audio/x-wav' });

async function setup() {
  const f = await publicationFixture();
  const copies = new Map<string, { body: Uint8Array; mediaType: string }>();
  const uploadStream = vi.fn(async ({ body, mimeType }: {body: Uint8Array; mimeType: string}) => {
    const artifactId = 'imported-' + (copies.size+1);
    copies.set(artifactId, {body: new Uint8Array(body), mediaType:mimeType});
    return { artifactId, mimeType, sizeBytes: body.byteLength };
  });
  const assets = f.scope.client.storage.assets;
  const adoptArtifact = vi.fn(async ({relativePath, artifactId}: {relativePath: string; artifactId: string}) => {
    const file = copies.get(artifactId)!;
    return assets.write({relativePath,body:file.body,mediaType:file.mediaType,overwrite:false});
  });
  const scope = createStudioTestScope({
    ...f.scope.client,
    storage:{...f.scope.client.storage,assets:{...assets,adoptArtifact}},
    ai:{artifacts:{uploadStream}},
  });
  return {...f, scope, uploadStream, adoptArtifact};
}

describe('local publication originals', () => {
  it('admits only the supported role, media family and size', () => {
    expect(localPick('voiceSample',wav()).mime).toBe('audio/wav');
    expect(() => localPick('avatar',wav())).toThrow('fileFormat');
    expect(() => localPick('voiceSample',png())).toThrow('fileFormat');
    expect(() => localPick('avatar',new File([], 'x.png', {type:'image/png'}))).toThrow('fileSize');
    expect(() => localPick('avatar',new File([new Uint8Array(intakeLimit+1)], 'x.png',{type:'image/png'}))).toThrow('fileSize');
  });

  it('keeps local selection separate and allows display only after the same bytes were bound', async () => {
    const f = await setup();
    const first = await f.read();
    const picks = [localPick('avatar',png()),localPick('voiceSample',wav())];
    await keepOriginals(f.scope, first, picks);
    const newDesk = await readPublication(f.scope,f.id);
    expect(newDesk.files.filter(item=>item.imported)).toHaveLength(2);
    expect(newDesk.files.find(item=>item.imported && item.role==='voiceSample')?.selection.voiceChoice).toBeUndefined();
    expect(f.chosen.get('voice')?.voiceChoice?.voiceId).toBe('preset-one');
    expect(f.storeMedia).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
    expect(f.setAccess).not.toHaveBeenCalled();
    expect(await readBoundDisplay(f.scope,f.id)).toEqual({});
    const file = newDesk.files.find(item=>item.imported && item.role==='avatar')!;
    const selected = chooseEditionFile(newDesk, planFrom(newDesk), file, true);
    expect(chosenFiles(newDesk,selected).filter(item=>item.role==='avatar')).toEqual([file]);
    await transferReviewedFile(f.scope, newDesk, file, 'prepare', () => {});
    await f.saveAndCommit({...selected,selected:[file.key]});
    const displayed = await readBoundDisplay(f.scope,f.id);
    expect(Array.from(new Uint8Array(await displayed!.portrait!.arrayBuffer()))).toEqual([5,1,2]);
    expect(displayed?.voice).toBeUndefined();
    expect(f.setAccess).not.toHaveBeenCalled();
  });

  it('does not overwrite a concurrent import or mix a different Persona into this selection', async () => {
    const f = await setup();
    const first = await f.read();
    await keepOriginals(f.scope,first,[localPick('avatar',png())]);
    const current = await readOriginals(f.scope,f.id);
    await expect(keepOriginals(f.scope,first,[localPick('voiceSample',wav())])).rejects.toThrow('changed');
    expect((await readOriginals(f.scope,f.id))?.etag).toBe(current?.etag);
    expect(await readOriginals(f.scope,'different')).toBeNull();
    f.edit({contentRevision:4});
    await expect(keepOriginals(f.scope,first,[localPick('profileCover',png())])).rejects.toThrow('changed');
    expect(f.uploadStream).toHaveBeenCalledOnce();
  });

  it('refuses an unexpected artifact digest before committing the local selection', async () => {
    const f = await setup();
    const first = await f.read();
    const adopt = f.adoptArtifact.getMockImplementation()!;
    f.adoptArtifact.mockImplementationOnce(async input => ({...await adopt(input),sha256:'sha256:'+'b'.repeat(64)}));
    await expect(keepOriginals(f.scope,first,[localPick('avatar',png())])).rejects.toThrow('invalidReceipt');
    expect(await readOriginals(f.scope,f.id)).toBeNull();
    expect(f.replace).not.toHaveBeenCalled();
  });

  it('rechecks live public conditions after an in-flight image finishes publishing', async () => {
    const f = await publicationFixture();
    const first = await f.read();
    const file = first.files[0]!;
    const receipt = await transferReviewedFile(f.scope,first,file,'prepare',()=>{});
    await f.saveAndCommit({...planFrom(first), selected:[file.key]});
    f.inspectMedia.mockImplementationOnce(async () => {
      const latest = f.files.get(receipt.resourceId)!;
      Object.assign(latest,{deliveryAccess:'PUBLIC',publicationGeneration:2});
      return {...latest};
    });
    const returned = await f.read();
    expect(returned.official[0]?.receipt).toMatchObject({publicationGeneration:2,ready:true,deliveryAccess:'PUBLIC'});
    expect(returned.live?.publicMediaIssues).toEqual([]);
  });
});
