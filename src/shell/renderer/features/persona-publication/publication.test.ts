import { describe, expect, it } from 'vitest';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import { commitReviewedPublication, restrictReviewedSource, resourceBlockers, transferAction, transferReviewedFile } from './publication-commands.js';
import { localOriginal, readDraft, readReviewFile, readIntent, saveDraft } from './publication-files.js';
import { differences, mergePublication, planFrom, roleOf } from './publication-model.js';
import { awaitingDelivery, hasPendingDelivery, observeDeliveries } from './publication-delivery.js';
import { publicationFixture } from './publication-test-fixture.js';

const noop = () => {};

describe('owner edition and current media', () => {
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

  it('does not bind a pending transfer or substitute a newer generation for the one reviewed', async () => {
    const f = await publicationFixture();
    const initial = await f.read(), file = initial.files[0]!;
    const ready = await transferReviewedFile(f.scope, initial, file, 'prepare', noop);
    const review = await f.read();
    const plan = { ...planFrom(review), audience: 'public' as const, selected: [file.key] };
    const saved = await saveDraft(f.scope, review, plan);
    const record = f.files.get(ready.resourceId)!;
    record.publicationGeneration = 3;
    await expect(commitReviewedPublication(f.scope, review, plan, saved.etag, noop)).rejects.toThrow('changed');
    Object.assign(record, { ready: false, publicationGeneration: null, deliveryState: 'PUBLISHING' });
    expect(resourceBlockers(await f.read(), plan)).toEqual([file.key]);
    await expect(f.saveAndCommit(plan)).rejects.toThrow('notReady');
    expect(f.replace).not.toHaveBeenCalled();
  });

  it('leaves a staged file restricted and the draft intact after a failed publication', async () => {
    const f = await publicationFixture();
    const original = await f.read(), file = original.files[0]!;
    await transferReviewedFile(f.scope, original, file, 'prepare', noop);
    const plan = { ...planFrom(original), selected:[file.key], audience:'public' as const, cadence:'Pause after greetings' };
    f.replace.mockRejectedValueOnce({ reasonCode:'content-conflict' });
    await expect(f.saveAndCommit(plan)).rejects.toThrow('conflict');
    expect((await readDraft(f.scope,f.id))?.value.plan).toEqual(plan);
    expect((await f.read()).states.get(file.key)?.receipt).toMatchObject({publicationGeneration:1,deliveryAccess:'SIGNED'});
    expect(f.setAccess).not.toHaveBeenCalled();
    expect(f.replace).toHaveBeenCalledOnce();
  });

  it('never sends a stale upload request after a text edit, even if the hash changed back', async () => {
    const f = await publicationFixture();
    const before = await f.read(), file = before.files[0]!;
    await transferReviewedFile(f.scope, before, file, 'prepare', noop);
    const previous = (await readIntent(f.scope, file))!.value;
    f.storeMedia.mockClear();
    f.edit({ contentRevision: before.persona.contentRevision + 2 });
    const after = await f.read();
    expect(f.storeMedia).not.toHaveBeenCalled();
    expect(transferAction(after, file)).toBe('restart');
    await transferReviewedFile(f.scope, after, file, 'restart', noop);
    expect(f.storeMedia.mock.calls[0]![0].requestId).not.toBe(previous.requestId);
    expect((await readIntent(f.scope, file))!.value.resourceId).not.toBe(previous.resourceId);
  });

  it('recovers a lost preparation response using the original request in the same account only', async () => {
    const f = await publicationFixture();
    const before = await f.read(), file = before.files[0]!;
    f.storeMedia.mockRejectedValueOnce(new Error('lost'));
    await expect(transferReviewedFile(f.scope, before, file, 'prepare', noop)).rejects.toThrow('lost');
    const first = (await readIntent(f.scope, file))!.value.requestId;
    const reopened = await f.read();
    expect(transferAction(reopened, file)).toBe('resume');
    await transferReviewedFile(f.scope, reopened, file, 'resume', noop);
    expect(new Set(f.storeMedia.mock.calls.map(([req]) => req.requestId))).toEqual(new Set([first]));
    const other = await publicationFixture();
    await expect(transferReviewedFile(other.scope, await f.read(), file, 'resume', noop)).rejects.toThrow('changed');
    expect(other.storeMedia).not.toHaveBeenCalled();
    const separate = await other.read();
    expect(transferAction(separate, file)).toBe('prepare');
    await transferReviewedFile(other.scope, separate, file, 'prepare', noop);
    expect(other.storeMedia.mock.calls[0]![0].requestId).not.toBe(first);
  });

  it('stops an in-flight upload on account loss without finalizing or replaying', async () => {
    const f = await publicationFixture();
    const start = await f.read(), file = start.files[0]!;
    const store = f.storeMedia.getMockImplementation()!;
    f.storeMedia.mockImplementation(async input => {
      if (input.action === 'upload') throw { reasonCode: 'LOCAL_APP_ACCOUNT_CHANGED' };
      return store(input);
    });
    await expect(transferReviewedFile(f.scope, start, file, 'prepare', noop)).rejects.toThrow('accountChanged');
    expect(f.storeMedia.mock.calls.map(([input]) => input.action)).toEqual(['prepare', 'upload']);
    expect((await readIntent(f.scope, file))?.value.phase).toBe('sending');
  });

  it('uses the formal cover purpose and preserves a named reference image slot', () => {
    expect(roleOf({ kind: 'IMAGE', purpose: 'profileCover' })).toBe('profileCover');
    expect(roleOf({ kind: 'cover' })).toBeNull();
    expect(roleOf({ kind: 'image', purpose: 'cover' })).toBeNull();
    expect(roleOf({ kind: 'referenceImage', purpose: 'pose' })).toBe('referenceImage');
  });

  it('retains an AAC audition locally but does not create an invalid upload', async () => {
    const f = await publicationFixture();
    await f.choose('voice', 3, 'audio/aac');
    const review = await f.read(), audio = review.files.find(file => file.role === 'voiceSample')!;
    expect(review.states.get(audio.key)?.error?.problem).toBe('fileFormat');
    expect(transferAction(review, audio)).toBeNull();
    expect(f.storeMedia).not.toHaveBeenCalled();
    expect(await readIntent(f.scope, audio)).toBeNull();
  });

  it('an unavailable status can only check the existing request, never send its bytes again', async () => {
    const f = await publicationFixture();
    const initial = await f.read(), file = initial.files[0]!;
    const stored = await transferReviewedFile(f.scope, initial, file, 'prepare', noop);
    const requestId = f.storeMedia.mock.calls[0]![0].requestId;
    f.storeMedia.mockClear();
    f.storeMedia.mockRejectedValueOnce(new Error('status unavailable'));
    const unknown = await f.read();
    expect(transferAction(unknown, file)).toBe('check');
    const checked = await transferReviewedFile(f.scope, unknown, file, 'check', noop);
    expect(checked.resourceId).toBe(stored.resourceId);
    for (const [call] of f.storeMedia.mock.calls) expect(call).toMatchObject({ action: 'status', requestId });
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

  it('publishes the reviewed files with the source, restricts and reopens them, and supports avatar A → B → A', async () => {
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
    expect(resourceBlockers(await f.read(), publicPlan)).toEqual([]);
    const published = await f.saveAndCommit(publicPlan);
    expect(published.persona.visibility).toBe('public');
    expect(published.live.discoveryBlockers).toEqual([]);
    await f.choose('portrait', 4);
    const edition = await f.read();
    const replacement = edition.files.find(file => file.role === 'avatar')!;
    const newPlan = { ...planFrom(edition), selected: [replacement.key] };
    const newFile = await transferReviewedFile(f.scope, edition, replacement, 'prepare', noop);
    const changed = await f.saveAndCommit(newPlan);
    expect(changed.persona.profile.presentation.avatarResourceRef).toBe(newFile.resourceId);
    const other = (p: OwnerPersonaCharacter) => p.profile.assets.resourceRefs.filter(ref => roleOf(ref) !== 'avatar');
    expect(changed.persona.profile.assets.resourceRefs.map(ref => ref.kind)).toEqual(['profileCover','voiceSample','avatar']);
    expect(other(changed.persona)).toEqual(other(published.persona));
    expect(changed.persona.profile.interactionProfile).toEqual(published.persona.profile.interactionProfile);
    expect(changed.persona.profile.interactionProfile).toMatchObject({ meetingScenes });
    expect(changed.persona.profile.interactionProfile.greeting).toBe(greeting);
    expect(changed.persona.lorebookDeclaration).toEqual(before.persona.lorebookDeclaration);
    const closed = await f.saveAndCommit({ ...planFrom(await f.read()), audience: 'private' });
    expect(closed.live.discoveryBlockers).toEqual(['source_not_public']);
    expect(f.files.get(newFile.resourceId)?.deliveryAccess).toBe('SIGNED');
    const reopened = await f.saveAndCommit({ ...planFrom(await f.read()), audience: 'public' });
    expect(reopened.live.publicMediaIssues).toEqual([]);
    f.storeMedia.mockClear();
    f.inspectMedia.mockClear();
    await f.choose('portrait', 1);
    const again = await f.read(), first = again.files.find(item => item.role === 'avatar')!;
    expect(transferAction(again, first)).toBe('restart');
    expect(f.storeMedia).not.toHaveBeenCalled();
    const fresh = await transferReviewedFile(f.scope, again, first, 'restart', noop);
    expect(fresh.resourceId).not.toBe('resource-1');
    await f.saveAndCommit({ ...planFrom(again), selected: [first.key] });
    const result = await f.read();
    expect(result.persona.profile.presentation.avatarResourceRef).toBe(fresh.resourceId);
    expect(transferAction(result, first)).toBeNull();
    expect(f.inspectMedia.mock.calls.some(([input]) => input.resourceId === 'resource-1')).toBe(false);
    expect(f.setAccess).not.toHaveBeenCalled();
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

  it('saves and reopens local drafts on a carrier without media operations without making an upstream request', async () => {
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
    for (const uploadState of ['CANCELED', 'FAILED', 'PREPARED'] as const) {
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

  it('stops before uploading when the SDK rejects a media receipt', async () => {
    const f = await publicationFixture();
    const desk = await f.read(), file = desk.files[0]!;
    f.storeMedia.mockRejectedValueOnce({ reasonCode: 'SDK_LOCAL_APP_PROJECTION_INVALID' });
    await expect(transferReviewedFile(f.scope, desk, file, 'prepare', noop))
      .rejects.toMatchObject({ problem: 'invalidReceipt' });
    expect(f.storeMedia.mock.calls.map(([input]) => input.action)).toEqual(['prepare']);
    expect(f.replace).not.toHaveBeenCalled();
  });
});
