import { describe, expect, it } from 'vitest';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import { changeReviewedAccess, commitReviewedPublication, inspectPriorMedia, restrictReviewedSource, resourceBlockers, transferAction, transferReviewedFile } from './publication-commands.js';
import { localOriginal, readDraft, readReviewFile, readIntent, saveDraft } from './publication-files.js';
import { differences, mergePublication, planFrom, roleOf } from './publication-model.js';
import { awaitingDelivery, hasPendingDelivery, observeDeliveries } from './publication-delivery.js';
import { publicationFixture } from './publication-test-fixture.js';

const noop = () => {};

describe('author edition and independently published files', () => {
  it('keeps an edit in the draft when a retained file cannot be inspected', async () => {
    const f = await publicationFixture();
    const initial = await f.read(), file = initial.files[0]!;
    await transferReviewedFile(f.scope, initial, file, 'prepare', noop);
    await f.saveAndCommit({ ...planFrom(initial), selected: [file.key] });
    f.replace.mockClear();
    f.inspectMedia.mockRejectedValue(new Error('Unavailable'));
    const current = await f.read();
    const plan = { ...planFrom(current), selected: [], tone: 'A quieter voice' };
    expect(resourceBlockers(current, plan)).toEqual([current.official[0]!.refId]);
    await expect(f.saveAndCommit(plan)).rejects.toThrow('notReady');
    expect(f.replace).not.toHaveBeenCalled();
    expect((await readDraft(f.scope, f.id))?.value.plan.tone).toBe(plan.tone);
    f.inspectMedia.mockRejectedValueOnce({ reasonCode: 'AUTH_ACCOUNT_CONTEXT_CHANGED' });
    await expect(f.read()).rejects.toThrow('accountChanged');
  });

  it('stops the review if the account changed during readiness checks', async () => {
    const f = await publicationFixture();
    f.getReadiness.mockRejectedValueOnce({ reasonCode: 'AUTH_ACCOUNT_CONTEXT_CHANGED' });
    await expect(f.read()).rejects.toThrow('accountChanged');
  });

  it('pins the exact delivery generation across public and private confirmation even after an ABA change', async () => {
    const f = await publicationFixture();
    const initial = await f.read(), file = initial.files[0]!;
    await transferReviewedFile(f.scope, initial, file, 'prepare', noop);
    const first = await f.read(), second = await f.read();
    const one = first.states.get(file.key)!.receipt!;
    const two = await changeReviewedAccess(f.scope, second, second.states.get(file.key)!.receipt!, 'PUBLIC', noop);
    const three = await changeReviewedAccess(f.scope, await f.read(), two, 'SIGNED', noop);
    expect([one.publicationGeneration, two.publicationGeneration, three.publicationGeneration]).toEqual([1,2,3]);
    expect(three.deliveryAccess).toBe(one.deliveryAccess);
    for (const target of ['PUBLIC', 'SIGNED'] as const) {
      await expect(changeReviewedAccess(f.scope, first, one, target, noop)).rejects.toThrow('accessChanged');
    }
    expect(f.setAccess.mock.calls.map(([call]) => call.expectedPublicationGeneration)).toEqual([1,2]);
    expect(f.files.get(one.resourceId)).toMatchObject({deliveryAccess:'SIGNED', publicationGeneration:3});
    const fresh = await f.read();
    await changeReviewedAccess(f.scope, fresh, fresh.states.get(file.key)!.receipt!, 'PUBLIC', noop);
    expect(f.setAccess.mock.lastCall?.[0]).toMatchObject({deliveryAccess:'PUBLIC', expectedPublicationGeneration:3});
  });

  it('never confirms or binds an undelivered file, even on restriction', async () => {
    const f = await publicationFixture();
    const original = await f.read();
    const file = original.files[0]!;
    const ready = await transferReviewedFile(f.scope, original, file, 'prepare', noop);
    const current = await f.read();
    f.setAccess.mockImplementationOnce(async () => {
      const record = f.files.get(ready.resourceId)!;
      Object.assign(record, { ready: false, publicationGeneration: null, deliveryState: 'PUBLISHING', deliveryAccess:'PUBLIC' });
      return {...record};
    });
    const pending = await changeReviewedAccess(f.scope, current, ready, 'PUBLIC', noop);
    expect(pending.publicationGeneration).toBeNull();
    const next = await f.read();
    await expect(changeReviewedAccess(f.scope, next, pending, 'SIGNED', noop)).rejects.toThrow('notReady');
    for (const value of [0,-1,1.5,2147483648,null]) {
      await expect(changeReviewedAccess(f.scope, current, {...ready,publicationGeneration:value}, 'PUBLIC', noop)).rejects.toThrow('notReady');
    }
    const candidate = {...planFrom(next), audience:'public' as const, selected:[file.key]};
    expect(resourceBlockers(next, candidate)).toEqual([file.key]);
    await expect(f.saveAndCommit(candidate)).rejects.toThrow('notReady');
    expect(f.setAccess).toHaveBeenCalledOnce();
    expect(f.replace).not.toHaveBeenCalled();
  });

  it('preserves the independently published file and draft after a failed profile PUT', async () => {
    const f = await publicationFixture();
    const original = await f.read();
    const file = original.files[0]!;
    const ready = await transferReviewedFile(f.scope, original, file, 'prepare', noop);
    await changeReviewedAccess(f.scope, await f.read(), ready, 'PUBLIC', noop);
    const plan = { ...planFrom(original), selected:[file.key], audience:'public' as const, cadence:'Pause after greetings' };
    f.replace.mockRejectedValueOnce({ reasonCode:'content-conflict' });
    await expect(f.saveAndCommit(plan)).rejects.toThrow('conflict');
    expect((await readDraft(f.scope,f.id))?.value.plan).toEqual(plan);
    expect((await f.read()).states.get(file.key)?.receipt).toMatchObject({publicationGeneration:2,deliveryAccess:'PUBLIC'});
    await f.choose('portrait', 6);
    const past = await inspectPriorMedia(f.scope, await f.read());
    expect(past.receipts).toHaveLength(1);
    expect(past.receipts[0]).toMatchObject({resourceId:ready.resourceId,publicationGeneration:2,deliveryAccess:'PUBLIC'});
    expect(f.setAccess).toHaveBeenCalledOnce();
    expect(f.replace).toHaveBeenCalledOnce();
    expect(f.storeMedia.mock.calls.filter(([req])=>req.action==='upload')).toHaveLength(1);
  });

  it('keeps a detached file visible during a pending restriction and waits for the new signed delivery', async () => {
    const f = await publicationFixture();
    const first = await f.read();
    const one = await transferReviewedFile(f.scope, first, first.files[0]!, 'prepare', noop);
    const two = await changeReviewedAccess(f.scope, await f.read(), one, 'PUBLIC', noop);
    await f.choose('portrait', 6);
    const old = await f.read();
    old.prior = await inspectPriorMedia(f.scope, old);
    const asset = f.files.get(one.resourceId)!;
    f.setAccess.mockImplementationOnce(async input => {
      expect(input.expectedPublicationGeneration).toBe(2);
      Object.assign(asset, { ready:false, deliveryState:'PUBLISHING', publicationGeneration:null, deliveryAccess:'SIGNED' });
      return { ...asset };
    });
    const pending = await changeReviewedAccess(f.scope, old, two, 'SIGNED', noop);
    expect(pending.ready).toBe(false);
    const desk = { ...await f.read(), prior: await inspectPriorMedia(f.scope, old) };
    expect(hasPendingDelivery(desk)).toBe(true);
    expect(desk.prior.receipts).toEqual([pending]);
    Object.assign(asset, {ready:true, deliveryState:'READY',publicationGeneration:3});
    const observed = await observeDeliveries(f.scope, desk, () => false);
    expect(observed?.prior?.receipts[0]).toMatchObject({deliveryAccess:'SIGNED',ready:true,publicationGeneration:3});
    expect(hasPendingDelivery(observed!)).toBe(false);
    expect(f.setAccess).toHaveBeenCalledTimes(2);
  });

  it('recovers only notes from a local file lacking a version, and refuses a different Persona', async () => {
    for (const field of ['source','contentHash','revision','foreign'] as const) {
      const f = await publicationFixture();
      const desk = await f.read();
      const plan = { ...planFrom(desk), tone: 'Do not submit automatically' };
      await saveDraft(f.scope, desk, plan);
      const digest = await f.removeDraftBasis(field);
      if (field === 'foreign') {
        await expect(readReviewFile(f.scope,f.id)).rejects.toThrow('storage');
      } else {
        expect(await readReviewFile(f.scope,f.id)).toMatchObject({etag:digest, value:{source:null, plan}});
        await expect(commitReviewedPublication(f.scope,desk,plan,digest,noop)).rejects.toThrow('changed');
      }
      expect(f.replace).not.toHaveBeenCalled();
    }
  });

  it('can save a private edition without publishing, release each file explicitly and keep the voice on a later single-image update', async () => {
    const f = await publicationFixture();
    const base = await f.read();
    const greeting = base.persona.profile.interactionProfile.greeting!;
    const meetingScenes = [{ sceneId:'opening', title:'In the shop', scenario:'At the counter.', greeting }];
    const interactionProfile = { ...base.persona.profile.interactionProfile, meetingScenes };
    f.edit({profile: { ...base.persona.profile, interactionProfile }});
    const before = await f.read();
    const plan = { ...planFrom(before), bodyDescription: 'Yellow pencil', tone: 'Warm', cadence: 'Pause.' };
    expect(plan.selected).toHaveLength(3);
    for (const file of before.files) await transferReviewedFile(f.scope, before, file, 'prepare', noop);
    expect(f.setAccess).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
    const bound = await f.saveAndCommit(plan);
    expect(bound.persona.visibility).toBe('private');
    expect(bound.persona.profile.identity.bodyDescription).toBe('Yellow pencil');
    expect(bound.live.publicMediaIssues).toHaveLength(3);
    const publicPlan = { ...planFrom(await f.read()), audience: 'public' as const };
    await expect(f.saveAndCommit(publicPlan)).rejects.toMatchObject({problem:'notReady'});
    expect(f.replace).toHaveBeenCalledOnce();
    for (const ref of (await f.read()).official) await changeReviewedAccess(f.scope, await f.read(), ref.receipt!, 'PUBLIC', noop);
    const published = await f.saveAndCommit(publicPlan);
    expect(published.persona.visibility).toBe('public');
    expect(published.live.discoveryBlockers).toEqual([]);
    await f.choose('portrait', 4);
    const edition = await f.read();
    const replacement = edition.files.find(file => file.role === 'avatar')!;
    const newPlan = { ...planFrom(edition), selected: [replacement.key] };
    const newFile = await transferReviewedFile(f.scope, edition, replacement, 'prepare', noop);
    await changeReviewedAccess(f.scope, await f.read(), newFile, 'PUBLIC', noop);
    const changed = await f.saveAndCommit(newPlan);
    expect(changed.persona.profile.presentation.avatarResourceRef).toBe(newFile.resourceId);
    const other = (p: OwnerPersonaCharacter) => p.profile.assets.resourceRefs.filter(ref => roleOf(ref) !== 'avatar');
    const afterChange = await f.read();
    const historical = await inspectPriorMedia(f.scope, afterChange);
    expect(historical.unverified).toBe(0);
    expect(historical.receipts.map(item => item.resourceId)).toEqual(['resource-1']);
    expect(f.list.mock.calls.length).toBeGreaterThan(1);
    await expect(changeReviewedAccess(f.scope, afterChange, historical.receipts[0]!, 'SIGNED', noop)).rejects.toThrow('changed');
    expect(other(changed.persona)).toEqual(other(published.persona));
    expect(changed.persona.profile.interactionProfile).toEqual(published.persona.profile.interactionProfile);
    expect(changed.persona.profile.interactionProfile).toMatchObject({ meetingScenes });
    expect(changed.persona.profile.interactionProfile.greeting).toBe(greeting);
    expect(changed.persona.lorebookDeclaration).toEqual(before.persona.lorebookDeclaration);
    const closed = await f.saveAndCommit({ ...planFrom(await f.read()), audience: 'private' });
    expect(closed.live.discoveryBlockers).toEqual(['source_not_public']);
    expect(f.setAccess).toHaveBeenCalledTimes(4);
    expect(f.files.get(newFile.resourceId)?.deliveryAccess).toBe('PUBLIC');
    await changeReviewedAccess(f.scope, await f.read(), f.files.get(newFile.resourceId)!, 'SIGNED', noop);
    expect(f.files.get(newFile.resourceId)?.deliveryAccess).toBe('SIGNED');
    const prior = await inspectPriorMedia(f.scope, await f.read());
    const reviewed = { ...await f.read(), prior };
    await changeReviewedAccess(f.scope, reviewed, prior.receipts[0]!, 'SIGNED', noop);
    expect(f.files.get('resource-1')?.deliveryAccess).toBe('SIGNED');
    expect((await inspectPriorMedia(f.scope, reviewed)).receipts).toEqual([]);
    await expect(changeReviewedAccess(f.scope, reviewed, prior.receipts[0]!, 'PUBLIC', noop)).rejects.toThrow('changed');
  });

  it('compares only the retained, verified original after a new portrait is selected', async () => {
    const f = await publicationFixture();
    const desk = await f.read();
    const old = desk.files[0]!;
    const first = await transferReviewedFile(f.scope, desk, old, 'prepare', noop);
    await f.saveAndCommit({ ...planFrom(desk), selected: [old.key] });
    await f.choose('portrait', 6);
    const replaced = await f.read();
    const previouslyBound = replaced.originals?.get(first.resourceId);
    expect(previouslyBound).toBeDefined();
    const bytes = async (blob: Blob) => Array.from(new Uint8Array(await blob.arrayBuffer()));
    expect(await bytes(previouslyBound!)).toEqual([1, 2, 3]);
    expect(await bytes(previouslyBound!)).toEqual(await bytes(old.blob));
    expect(await bytes(replaced.files[0]!.blob)).toEqual([6, 2, 3]);
    expect(await localOriginal(f.scope, f.id, { ...first, resourceId: 'other' })).toBeUndefined();
    expect(await localOriginal(f.scope, 'different-character', first)).toBeUndefined();
    const oldFile = [...f.data.values()].find(entry => entry.sha256 === first.sha256)!;
    oldFile.body[0] = 99;
    expect((await f.read()).originals?.get(first.resourceId)).toBeUndefined();
    expect(f.storeMedia.mock.calls.filter(([req]) => req.action === 'upload')).toHaveLength(1);
  });

  it('offers a private-only restriction without changing the edition, with and without media support', async () => {
    for (const withoutMedia of [true, false]) {
      const f = await publicationFixture(withoutMedia);
      f.edit({ visibility: 'unlisted' });
      const desk = await f.read();
      const draft = await saveDraft(f.scope, desk, { ...planFrom(desk), tone: 'Unfinished', audience: 'public' });
      f.edit({ contentRevision: 4 });
      await expect(restrictReviewedSource(f.scope, desk, noop)).rejects.toThrow('conflict');
      expect(f.replace).not.toHaveBeenCalled();
      const restricted = await restrictReviewedSource(f.scope, await f.read(), noop);
      expect(restricted.visibility).toBe('private');
      expect(restricted.contentRevision).toBe(5);
      expect(restricted.profile.interactionProfile.tone).not.toBe('Unfinished');
      expect((await readDraft(f.scope, f.id))?.etag).toBe(draft.etag);
      expect(f.storeMedia).not.toHaveBeenCalled();
      expect(f.setAccess).not.toHaveBeenCalled();
      expect(f.replace).toHaveBeenCalledOnce();
    }
  });

  it('saves and reopens local drafts on an older Home without making an upstream request', async () => {
    const f = await publicationFixture(true);
    const desk = await f.read();
    const draft = await saveDraft(f.scope, desk, planFrom(desk));
    expect(desk.service).toBe('unsupported');
    expect((await readDraft(f.scope, f.id))?.value).toEqual(draft.value);
    expect(f.getReadiness).not.toHaveBeenCalled();
    await expect(transferReviewedFile(f.scope, desk, desk.files[0]!, 'prepare', noop)).rejects.toMatchObject({problem:'unsupported'});
    await expect(f.saveAndCommit({...planFrom(desk), audience:'public'})).rejects.toMatchObject({problem:'unsupported'});
    expect(f.storeMedia).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
  });

  it('never equates public visibility in a system world with discovery or packet eligibility', async () => {
    const f = await publicationFixture();
    f.state.world = 'system';
    const desk = await f.read();
    const plan = { ...planFrom(desk), audience:'public' as const, selected: [] };
    const result = await f.saveAndCommit(plan);
    expect(result.live.discoveryBlockers).toEqual(['world_not_public']);
    expect(result.live.packetBlockers).toContain('profile_incomplete');
    f.state.world = 'public';
    f.state.stale = true;
    expect((await f.read()).service).toBe('stale');
    await expect(f.saveAndCommit(plan)).rejects.toMatchObject({problem:'changed'});
    expect(f.replace).toHaveBeenCalledTimes(1);
  });

  it('detects same-hash revisions, concurrent local writes and changes to the chosen take', async () => {
    const f = await publicationFixture();
    const original = await f.read();
    const draft = await saveDraft(f.scope, original, planFrom(original));
    await expect(saveDraft(f.scope, original, planFrom(original))).rejects.toMatchObject({problem:'conflict'});
    f.edit({contentRevision:4});
    expect(await differences(await f.read(), draft.value)).toContain('version');
    await expect(commitReviewedPublication(f.scope, original, draft.value.plan, draft.etag, noop)).rejects.toMatchObject({problem:'changed'});
    await f.choose('voice',5);
    expect(await differences(await f.read(),draft.value)).toContain('voiceSample');
    await expect(transferReviewedFile(f.scope,original,original.files[0]!,'prepare',noop)).rejects.toMatchObject({problem:'changed'});
    expect(f.storeMedia).not.toHaveBeenCalled();
  });

  it('a lost PUT needs an explicit retransmission decision, a confirmed PUT never repeats, and queued data is read only', async () => {
    const f = await publicationFixture();
    const desk = await f.read(), file = desk.files[0]!;
    f.state.losePut = true;
    await expect(transferReviewedFile(f.scope,desk,file,'prepare',noop)).rejects.toMatchObject({problem:'uncertain'});
    expect(transferAction(await f.read(),file)).toBe('resend');
    await expect(transferReviewedFile(f.scope,await f.read(),file,'resume',noop)).rejects.toMatchObject({problem:'changed'});
    f.state.losePut=false;f.state.loseFinalize=true;
    await expect(transferReviewedFile(f.scope,await f.read(),file,'resend',noop)).rejects.toThrow();
    expect((await readIntent(f.scope,file))?.value.phase).toBe('uploaded');
    f.state.loseFinalize=false; f.state.pending=true;
    expect((await transferReviewedFile(f.scope,await f.read(),file,'resume',noop)).ready).toBe(false);
    expect(transferAction(await f.read(),file)).toBeNull();
    expect(f.storeMedia.mock.calls.filter(([req])=>req.action==='upload')).toHaveLength(2);
    expect(f.storeMedia.mock.calls.filter(([req])=>req.action==='prepare')).toHaveLength(1);
  });

  it('observes queued or publishing transfers read-only and ignores any result after departure', async () => {
    const f = await publicationFixture();
    f.state.pending = true;
    const first = await f.read();
    const file = first.files[0]!;
    const result = await transferReviewedFile(f.scope, first, file, 'prepare', noop);
    const pending = await f.read();
    const before = f.storeMedia.mock.calls.length;
    expect(hasPendingDelivery(pending)).toBe(true);
    expect(await observeDeliveries(f.scope, pending, () => true)).toBeUndefined();
    expect(f.storeMedia.mock.calls).toHaveLength(before);
    expect(await observeDeliveries(f.scope, pending, () => false)).toBeUndefined();
    const actual = f.files.get(result.resourceId)!;
    Object.assign(actual, { uploadState: 'COMMITTED', deliveryState: 'PUBLISHING' });
    const uploading = await observeDeliveries(f.scope, pending, () => false);
    expect(uploading?.states.get(file.key)?.receipt?.ready).toBe(false);
    expect(hasPendingDelivery(uploading!)).toBe(true);
    Object.assign(actual, { ready: true, deliveryState: 'READY', publicationGeneration: 1 });
    const done = await observeDeliveries(f.scope, uploading!, () => false);
    expect(done?.states.get(file.key)?.receipt?.ready).toBe(true);
    expect(hasPendingDelivery(done!)).toBe(false);
    expect(f.storeMedia.mock.calls.slice(before).map(([call]) => call.action)).toEqual(['status','status','status']);
    expect(f.setAccess).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
    for (const uploadState of ['CANCELED', 'FAILED', 'PREPARED']) {
      expect(awaitingDelivery({ ...result, uploadState })).toBe(false);
    }
    Object.assign(actual, { deliveryAccess: 'PUBLIC' });
    await expect(observeDeliveries(f.scope, pending, () => false)).rejects.toThrow('changed');
  });

  it('can cancel an unfinished upload and only restart with a fresh request identity', async () => {
    const f = await publicationFixture();
    const desk = await f.read(), file = desk.files[0]!;
    f.state.losePut=true;
    await expect(transferReviewedFile(f.scope,desk,file,'prepare',noop)).rejects.toThrow();
    const id=(await readIntent(f.scope,file))?.value.requestId;
    expect((await transferReviewedFile(f.scope,await f.read(),file,'cancel',noop)).uploadState).toBe('CANCELED');
    f.state.losePut=false;
    await transferReviewedFile(f.scope,await f.read(),file,'restart',noop);
    expect((await readIntent(f.scope,file))?.value.requestId).not.toBe(id);
  });

  it('rejects a receipt for any other bytes and cannot attach it to a profile', async () => {
    const f = await publicationFixture();
    const desk = await f.read(), file = desk.files[0]!;
    f.state.invalidReceipt=true;
    await expect(transferReviewedFile(f.scope,desk,file,'prepare',noop)).rejects.toMatchObject({problem:'invalidReceipt'});
    expect(resourceBlockers(desk,planFrom(desk))).toHaveLength(3);
    const {profileHash: _one,profileCoverage: _two,...profile}=desk.persona.profile;
    expect(()=>mergePublication(profile,desk,planFrom(desk),new Map())).toThrow('notReady');
  });
});
