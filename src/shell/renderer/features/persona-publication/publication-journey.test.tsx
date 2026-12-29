import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@nimiplatform/kit/ui';
import { StudioTestProviders } from '../../../../test/studio-scope.js';
import { StudioNavigationGuardProvider } from '../../app-shell/studio-navigation-guard.js';
import { ensureStudioI18nInitialized } from '../../i18n/studio-i18n.js';
import { PublicationWorkspace } from './publication-page.js';
import { transferReviewedFile } from './publication-commands.js';
import { readDraft, readReviewFile, saveDraft, workFolder, writePublicationRecord } from './publication-files.js';
import { planFrom } from './publication-model.js';
import { publicationFixture } from './publication-test-fixture.js';

async function mount(withoutMedia = false, published = false, prepared?: Awaited<ReturnType<typeof publicationFixture>>) {
  const fixture = prepared ?? await publicationFixture(withoutMedia);
  if (published) fixture.edit({ visibility: 'public' });
  const shell = document.createElement('nimi-shell');
  Object.assign(shell, { bootstrap: { carrier: 'managed-web' }, requireRuntime: () => ({ ok: true, scope: fixture.scope }) });
  document.body.prepend(shell);
  const router = createMemoryRouter([{ path: '/', element:
    <StudioNavigationGuardProvider><PublicationWorkspace personaId={fixture.id}/></StudioNavigationGuardProvider> }]);
  render(<StudioTestProviders scope={fixture.scope}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider><RouterProvider router={router}/></TooltipProvider>
  </QueryClientProvider></StudioTestProviders>);
  await screen.findByRole('button', { name: 'Check again' });
  return fixture;
}

beforeEach(async () => {
  await ensureStudioI18nInitialized().changeLanguage('en');
  const originals = new Map<Blob, string>();
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL(blob: Blob) {
      if (!originals.has(blob)) originals.set(blob, 'blob:verified-' + originals.size);
      return originals.get(blob)!;
    }
    static override revokeObjectURL() {}
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  document.querySelector('nimi-shell')?.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const active = async () => waitFor(() => expect(button('Check again').disabled).toBe(false));

it('a preview on a carrier without media operations can be saved locally and has no working public submit', async () => {
  const fixture = await mount(true);
  click('Public');
  expect(fixture.replace).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Tone of voice' }), {target:{value:'Bright and soft.'}});
  click('Save local edition');
  await screen.findByRole('button',{name:'Edition saved on this PC'});
  expect(button('Publish profile').disabled).toBe(true);
  expect(fixture.storeMedia).not.toHaveBeenCalled();
  expect(fixture.setAccess).not.toHaveBeenCalled();
  expect(fixture.replace).not.toHaveBeenCalled();
});

it('never uploads or publishes on selection, confirms the file and confirms visibility again', async () => {
  const f = await mount();
  click('Public');
  fireEvent.click(screen.getByRole('checkbox', {name:'Use this local file · Cover'}));
  fireEvent.click(screen.getByRole('checkbox', {name:'Use this local file · Voice sample'}));
  expect(f.storeMedia).not.toHaveBeenCalled();
  click('Save local edition');
  await screen.findByRole('button',{name:'Edition saved on this PC'});
  expect(button('Publish profile').disabled).toBe(true);
  const confirm = async (name:string, rights=false, cancel=false) => {
    click(name);
    const popup = within(await screen.findByRole('dialog'));
    const submit = popup.getByRole('button', { name }) as HTMLButtonElement;
    if (rights) {
      expect(submit.disabled).toBe(true);
      fireEvent.click(popup.getByRole('checkbox'));
    }
    fireEvent.click(cancel ? popup.getByRole('button',{name:'Cancel'}) : submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await active();
  };
  await confirm('Upload privately',false,true);
  expect(f.storeMedia).not.toHaveBeenCalled();
  await confirm('Upload privately');
  expect(f.storeMedia.mock.calls.filter(c => c[0].action === 'upload')).toHaveLength(1);
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Make file public' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Check earlier public files' })).toBeNull();
  expect(f.replace).not.toHaveBeenCalled();
  await confirm('Publish profile',true);
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(f.replace).toHaveBeenCalledOnce();
  expect(f.replace.mock.calls[0]?.[0].profile.assets.resourceRefs).toEqual([{kind:'avatar', refId:'resource-1'}]);
  expect(screen.getByText(/Verified Realm revision 4/)).toBeTruthy();
}, 15000);

it('requires an explicit choice after a concurrent save and never persists the choice itself', async () => {
  const f = await mount();
  const field = () => screen.getByRole('textbox', { name: 'Tone of voice' }) as HTMLTextAreaElement;
  fireEvent.change(field(), { target: { value: 'My pending take.' } });
  const original = await f.read();
  const other = await saveDraft(f.scope, original, { ...planFrom(original), tone: 'Their tone.' });
  click('Check again');
  await screen.findByText('Another window saved this edition');
  expect(field().value).toBe('My pending take.');
  expect(button('Save local edition').disabled).toBe(true);
  click('Check again');
  await active();
  expect(button('Save local edition').disabled).toBe(true);
  click('Keep editing this one');
  expect((await readDraft(f.scope, f.id))?.etag).toBe(other.etag);
  expect(field().value).toBe('My pending take.');
  click('Save these edits locally');
  await screen.findByRole('button', { name: 'Edition saved on this PC' });
  expect((await readDraft(f.scope, f.id))?.value.plan.tone).toBe('My pending take.');
  expect(f.replace).not.toHaveBeenCalled();
});

it('can restrict a shared edition immediately without publishing local notes or invoking any media operation', async () => {
  const f = await mount(true, true);
  const field = () => screen.getByRole('textbox', { name: 'Tone of voice' }) as HTMLTextAreaElement;
  fireEvent.change(field(), { target: { value: 'Unreviewed edits' } });
  click('Make current profile private');
  let dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(f.replace).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  click('Make current profile private');
  dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Make current profile private' }));
  await screen.findByText(/Verified revision 4 is private/);
  expect(f.replace).toHaveBeenCalledOnce();
  expect(f.replace.mock.calls[0]![0].visibility).toBe('private');
  expect(f.replace.mock.calls[0]![0].profile.interactionProfile.tone).not.toBe('Unreviewed edits');
  expect(field().value).toBe('Unreviewed edits');
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(f.storeMedia).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Make current profile private' })).toBeNull();
});

it('changing the same selection back does not leave a phantom edit', async () => {
  await mount(true);
  click('Save local edition');
  await screen.findByRole('button',{name:'Edition saved on this PC'});
  const avatar = screen.getByRole('checkbox', {name: 'Use this local file · Avatar'});
  fireEvent.click(avatar);
  expect(button('Save local edition').disabled).toBe(false);
  fireEvent.click(avatar);
  expect(button('Edition saved on this PC').disabled).toBe(true);
});

it('refreshes a queued file without resetting unsaved edits, uploading again or changing public access', async () => {
  const f = await mount();
  f.state.pending = true;
  const field = () => screen.getByRole('textbox', { name: 'Tone of voice' }) as HTMLTextAreaElement;
  fireEvent.click(screen.getAllByRole('button', {name: 'Upload privately'})[0]!);
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', {name: 'Upload privately'}));
  await screen.findByText(/Checking delivery briefly/);
  fireEvent.change(field(), { target: { value: 'Still writing' } });
  const receipt = f.files.get('resource-1')!;
  Object.assign(receipt, {ready: true, publicationGeneration: 1, deliveryState: 'READY', uploadState: 'COMMITTED'});
  await screen.findByText(/File status updated/, undefined, { timeout: 6000 });
  expect(field().value).toBe('Still writing');
  expect(f.storeMedia.mock.calls.filter(([call])=>call.action==='upload')).toHaveLength(1);
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
}, 12000);

async function reviewAfterWriting(tone?: string) {
  const f = await publicationFixture();
  f.data.clear();
  f.chosen.clear();
  f.edit({ visibility: 'public' });
  const base = await f.read();
  const settings = planFrom(base);
  const saved = await saveDraft(f.scope, base, tone ? { ...settings, tone } : settings);
  f.edit({ contentRevision: 4, contentHash: 'd'.repeat(64),
    profile: { ...base.persona.profile, interactionProfile: { ...base.persona.profile.interactionProfile, greeting: 'Back already?' } } });
  await mount(false, false, f);
  return { f, saved };
}

it('reviews identical choices once after a writing edit and only updates the local edition', async () => {
  const { f, saved } = await reviewAfterWriting();
  expect(screen.getByText(/Realm has revision 4.*reviewed against revision 3/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Keep my notes' })).toBeNull();
  expect((await readDraft(f.scope, f.id))?.etag).toBe(saved.etag);
  click('Confirm and update local edition only');
  await screen.findByRole('button', { name: 'Edition saved on this PC' });
  const current = await readDraft(f.scope, f.id);
  expect(current?.value.plan).toEqual(saved.value.plan);
  expect(current?.value.source.revision).toBe(4);
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.storeMedia).not.toHaveBeenCalled();
  expect(f.setAccess).not.toHaveBeenCalled();
});

it('will not adopt an unseen revision during a local writing review', async () => {
  const { f, saved } = await reviewAfterWriting();
  f.edit({ contentRevision: 5 });
  click('Confirm and update local edition only');
  await active();
  expect((await readDraft(f.scope, f.id))?.etag).toBe(saved.etag);
  expect(f.replace).not.toHaveBeenCalled();
});

it('keeps the two real choices when a local voice note is different', async () => {
  const { f, saved } = await reviewAfterWriting('A quiet aside.');
  expect(screen.queryByRole('button', { name: 'Confirm and update local edition only' })).toBeNull();
  expect(button('Keep my notes')).toBeTruthy();
  expect((await readDraft(f.scope, f.id))?.etag).toBe(saved.etag);
});

it('opens notes without an edition basis for explicit review and never silently stamps the latest revision', async () => {
  const f = await publicationFixture();
  const initial = await f.read();
  await saveDraft(f.scope, initial, { ...planFrom(initial), tone:'Waiting for an owner review.' });
  const originalHash = await f.removeDraftBasis();
  f.edit({contentRevision: 6});
  await mount(false, false, f);
  expect(screen.getByText(/original version of this local edition is unknown/)).toBeTruthy();
  expect(button('Save local edition').disabled).toBe(true);
  expect(screen.queryByRole('button',{name:'Upload privately'})).toBeNull();
  expect((await readReviewFile(f.scope,f.id))?.value.source).toBeNull();
  await expect(readDraft(f.scope,f.id)).rejects.toThrow('changed');
  click('Check again'); await active();
  expect(button('Save local edition').disabled).toBe(true);
  click('Keep my notes');
  expect((await readReviewFile(f.scope,f.id))?.etag).toBe(originalHash);
  expect((screen.getByRole('textbox',{name:'Tone of voice'}) as HTMLTextAreaElement).value).toBe('Waiting for an owner review.');
  click('Save local edition');
  await screen.findByRole('button',{name:'Edition saved on this PC'});
  expect((await readDraft(f.scope,f.id))?.value.source).toMatchObject({revision:6,contentHash:initial.persona.contentHash});
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.setAccess).not.toHaveBeenCalled();
});

async function reviewOneFile() {
  const f = await publicationFixture();
  const initial = await f.read();
  const file = initial.files[0]!;
  const receipt = await transferReviewedFile(f.scope, initial, file, 'prepare', () => {});
  const desk = await f.read();
  await saveDraft(f.scope, desk, { ...planFrom(desk), selected:[file.key], audience:'public' });
  await mount(false,false,f);
  return { f, record:f.files.get(receipt.resourceId)! };
}
async function confirmPublish(name = 'Publish profile') {
  click(name);
  const popup = within(await screen.findByRole('dialog'));
  const submit = popup.getByRole('button',{name}) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(popup.getByRole('checkbox'));
  fireEvent.click(submit);
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  await active();
}

async function withGallery(...roles: ('portrait' | 'referenceImage')[]) {
  const f = await publicationFixture();
  const avatar = f.chosen.get('portrait')!;
  const items = [];
  for (const [i, role] of roles.entries()) {
    await f.choose('portrait', i + 4);
    items.push({ role, selection: f.chosen.get('portrait')! });
  }
  f.chosen.set('portrait', avatar);
  await writePublicationRecord(f.scope, await workFolder(f.id) + '/gallery.json', { personaId: f.id, items });
  return f;
}

it.each(['response', 'readback'])('keeps notes after a lost profile %s without reattaching or duplicating saved images', async lost => {
  const f = await withGallery('referenceImage');
  const desk = await f.read();
  const images = desk.files.filter(file => file.role !== 'voiceSample');
  for (const file of images) await transferReviewedFile(f.scope, desk, file, 'prepare', () => {});
  const draft = await saveDraft(f.scope, desk, { ...planFrom(desk), audience: 'public', tone: 'A soft voice',
    selected: images.map(file => file.key) });
  const save = f.replace.getMockImplementation()!;
  f.replace.mockImplementationOnce(async input => {
    const updated = await save(input);
    if (lost === 'response') throw Error('reply lost');
    f.getReadiness.mockRejectedValueOnce(Error('readback lost'));
    return updated;
  });
  await mount(false, false, f);
  await confirmPublish();
  expect(f.replace).toHaveBeenCalledOnce();
  expect(button('Save local edition').disabled).toBe(true);
  click('Keep my notes');
  expect((await readDraft(f.scope, f.id))?.etag).toBe(draft.etag);
  expect(button('Update public profile').disabled).toBe(true);
  const field = screen.getByRole('textbox', { name: 'Tone of voice' }) as HTMLTextAreaElement;
  expect(field.value).toBe('A soft voice');
  const detach = lost === 'response';
  if (detach) {
    const buttons = screen.getAllByRole('button', { name: 'Detach' });
    expect(buttons).toHaveLength(3);
    for (const button of buttons) fireEvent.click(button);
  }
  fireEvent.change(field, { target: { value: 'A softer voice' } });
  click('Save local edition');
  await screen.findByRole('button', { name: 'Edition saved on this PC' });
  expect((await readDraft(f.scope, f.id))?.value.plan.selected).toEqual([]);
  await confirmPublish('Update public profile');
  expect(f.replace).toHaveBeenCalledTimes(2);
  const profile = f.replace.mock.calls[1]![0].profile;
  expect(profile.assets.resourceRefs).toEqual(detach ? [] : f.replace.mock.calls[0]![0].profile.assets.resourceRefs);
  expect(profile.presentation.avatarResourceRef).toBe(detach ? undefined : 'resource-1');
  expect(profile.presentation.profileCoverResourceRef).toBe(detach ? undefined : 'resource-2');
  expect(profile.interactionProfile.tone).toBe('A softer voice');
  expect(f.storeMedia.mock.calls.filter(([call]) => call.action === 'upload')).toHaveLength(3);
  expect((await f.read()).files.map(file => file.key)).toEqual(desk.files.map(file => file.key));
});

it('keeps a new upload selected for review when only its bytes match an existing reference', async () => {
  const f = await withGallery('referenceImage');
  const desk = await f.read();
  const avatar = desk.files.find(file => file.role === 'avatar')!;
  const image = desk.files.find(file => file.role === 'referenceImage')!;
  const bound = await transferReviewedFile(f.scope, desk, avatar, 'prepare', () => {});
  const upload = await transferReviewedFile(f.scope, desk, image, 'prepare', () => {});
  await saveDraft(f.scope, desk, { ...planFrom(desk), selected: [avatar.key, image.key] });
  f.files.set('other-image', { ...upload, resourceId: 'other-image' });
  const profile = desk.persona.profile;
  f.edit({ contentRevision: 4, contentHash: '4'.repeat(64), profile: { ...profile,
    presentation: { ...profile.presentation, avatarResourceRef: bound.resourceId },
    assets: { ...profile.assets, resourceRefs: [
      { kind: 'avatar', refId: bound.resourceId }, { kind: 'referenceImage', refId: 'other-image' },
    ] },
  } });
  f.storeMedia.mockClear();
  await mount(false, false, f);
  click('Keep my notes');
  expect(button('Start again')).toBeTruthy();
  click('Save local edition');
  await screen.findByRole('button', { name: 'Edition saved on this PC' });
  expect((await readDraft(f.scope, f.id))?.value.plan.selected).toEqual([image.key]);
  expect(f.storeMedia).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
});

it('previews a lone reference when no avatar is included, without uploading or creating another file', async () => {
  const f = await withGallery('referenceImage');
  await mount(false, false, f);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Use this local file · Avatar' }));
  expect(screen.getByRole('img', { name: 'Avatar' }).getAttribute('src'))
    .toBe(screen.getByRole('img', { name: 'Reference image' }).getAttribute('src'));
  expect(f.storeMedia).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
});

it('identifies the first external image in profile order and a linked cover without requesting either', async () => {
  const f = await publicationFixture();
  f.chosen.clear();
  const { profile } = (await f.read()).persona;
  f.edit({ profile: { ...profile, assets: { ...profile.assets, externalRefs: [
    { refId: 'reference', kind: 'referenceImage', uri: 'https://example.test/reference.png' },
    { refId: 'avatar', kind: 'avatar', uri: 'https://example.test/avatar.png' },
    { refId: 'banner', kind: 'cover', uri: 'https://example.test/banner.png' },
  ] } } });
  await mount(false, false, f);
  const card = screen.getByRole('article', { name: 'Local preview' });
  expect(within(card).getByText(/linked reference image as its avatar/)).toBeTruthy();
  expect(within(card).getByText(/linked image as its cover/)).toBeTruthy();
  expect(within(card).queryByLabelText('No artwork selected yet')).toBeNull();
  expect(card.innerHTML).not.toContain('example.test');
  expect(f.storeMedia).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
});

it('uses external artwork only after detaching native images, even if the local originals are missing', async () => {
  const f = await publicationFixture();
  const { profile } = (await f.read()).persona;
  f.edit({ profile: { ...profile, assets: { ...profile.assets, externalRefs: [
    { refId: 'portrait', kind: 'portrait', uri: 'https://example.test/portrait.png' },
    { refId: 'banner', kind: 'profileCover', uri: 'https://example.test/banner.png' },
  ] } } });
  const desk = await f.read();
  const images = desk.files.filter(file => file.role === 'avatar' || file.role === 'profileCover');
  for (const file of images) await transferReviewedFile(f.scope, desk, file, 'prepare', () => {});
  await f.saveAndCommit({ ...planFrom(desk), selected: images.map(file => file.key) });
  f.chosen.clear();
  f.data.clear();
  await mount(false, false, f);
  const preview = within(screen.getByRole('article', { name: 'Local preview' }));
  expect(preview.getByLabelText('No matching local original')).toBeTruthy();
  expect(preview.queryByText(/linked/)).toBeNull();
  const [avatar, cover] = screen.getAllByRole('button', { name: 'Detach' });
  fireEvent.click(avatar!);
  expect(preview.getByText(/linked portrait as its avatar/)).toBeTruthy();
  expect(preview.queryByText(/linked image as its cover/)).toBeNull();
  fireEvent.click(cover!);
  expect(preview.getByText(/linked image as its cover/)).toBeTruthy();
  click('Current profile');
  expect(preview.queryByText(/linked/)).toBeNull();
  expect(f.replace).toHaveBeenCalledOnce();
});

it('reports an unverifiable external image without exposing the link or substituting another image', async () => {
  const f = await publicationFixture();
  f.chosen.clear();
  const { profile } = (await f.read()).persona;
  f.edit({ profile: { ...profile, assets: { ...profile.assets, externalRefs: [
    { refId: 'avatar', kind: 'avatar', uri: 'https://example.test/sample.png?expires=100' },
    { refId: 'portrait', kind: 'portrait', uri: 'https://example.test/portrait.png' },
    { refId: 'cover', kind: 'profileCover', uri: 'http://example.test/banner.png' },
  ] } } });
  await mount(false, false, f);
  const card = screen.getByRole('article', { name: 'Local preview' });
  expect(within(card).getByText(/cannot verify.*public avatar/)).toBeTruthy();
  expect(within(card).getByText(/cannot verify.*public cover/)).toBeTruthy();
  expect(within(card).queryByText(/linked portrait/)).toBeNull();
  expect(card.innerHTML).not.toContain('example.test');
});

it('waits for the saved order of multiple references instead of guessing from gallery order', async () => {
  const f = await withGallery('referenceImage', 'referenceImage');
  const desk = await f.read();
  const images = desk.files.filter(file => file.role === 'referenceImage');
  await saveDraft(f.scope, desk, { ...planFrom(desk), selected: images.map(file => file.key) });
  await mount(false, false, f);
  expect(screen.queryByRole('img', { name: 'Avatar' })).toBeNull();
  expect(screen.getByText(/first saved reference image/)).toBeTruthy();
  for (const file of images.reverse()) await transferReviewedFile(f.scope, desk, file, 'prepare', () => {});
  click('Check again');
  await active();
  expect(screen.getByRole('img', { name: 'Avatar' }).getAttribute('src'))
    .toBe(screen.getAllByRole('img', { name: 'Reference image' })[1]!.getAttribute('src'));
  expect(f.replace).not.toHaveBeenCalled();
});

it('previews the first saved reference after detaching the avatar, and honors a portrait designated as avatar', async () => {
  const f = await withGallery('portrait', 'referenceImage', 'referenceImage');
  const desk = await f.read();
  const images = desk.files.filter(file => file.role === 'avatar' || file.role === 'portrait' || file.role === 'referenceImage');
  for (const file of images) await transferReviewedFile(f.scope, desk, file, 'prepare', () => {});
  const current = await f.saveAndCommit({ ...planFrom(desk), selected: images.map(file => file.key) });
  await mount(false, false, f);
  click('Keep my notes');
  const src = (name: string) => screen.getByRole('img', { name }).getAttribute('src');
  const avatar = src('Avatar');
  fireEvent.click(screen.getAllByRole('button', { name: 'Detach' })[0]!);
  expect(src('Avatar')).toBe(screen.getAllByRole('img', { name: 'Reference image' })[0]!.getAttribute('src'));
  click('Current profile');
  expect(src('Avatar')).toBe(avatar);
  const profile = current.persona.profile;
  f.edit({ profile: { ...profile, presentation: { ...profile.presentation, avatarResourceRef: 'resource-2' } },
    contentRevision: 5, contentHash: '5'.repeat(64) });
  click('Check again');
  await active();
  expect(src('Avatar')).toBe(src('Portrait'));
  expect(f.replace).toHaveBeenCalledOnce();
});

it('shows the new delivery generation for review when another author changed it before saving', async () => {
  const { f, record } = await reviewOneFile();
  record.publicationGeneration = 3;
  await confirmPublish();
  expect(screen.getByText(/The character, files or checks changed/)).toBeTruthy();
  expect(screen.getByText('File delivery generation 3')).toBeTruthy();
  expect(f.replace).not.toHaveBeenCalled();
  await confirmPublish();
  expect(f.replace).toHaveBeenCalledOnce();
  expect(screen.getByText('File delivery generation 4')).toBeTruthy();
  expect(f.setAccess).not.toHaveBeenCalled();
});

it('separates the verified profile save from pending public delivery', async () => {
  const { f, record } = await reviewOneFile();
  f.state.publishing = true;
  await confirmPublish();
  expect(screen.getByText(/Verified Realm revision 4.*Public media delivery is unverified/)).toBeTruthy();
  expect(screen.queryByText(/currently eligible for listing/)).toBeNull();
  expect(screen.getByText(/Updating public access/)).toBeTruthy();
  expect(screen.getByText(/Checking delivery briefly/)).toBeTruthy();
  Object.assign(record, { ready: true, deliveryState:'READY', publicationGeneration: 2 });
  await screen.findByText('File delivery generation 2', undefined, { timeout: 6000 });
  expect(screen.queryByText(/Public media delivery is unverified/)).toBeNull();
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(f.replace).toHaveBeenCalledOnce();
}, 12000);

it('stops on account change without replaying the publication as another caller', async () => {
  const { f } = await reviewOneFile();
  f.replace.mockRejectedValueOnce({reasonCode:'AUTH_ACCOUNT_CONTEXT_CHANGED'});
  await confirmPublish();
  expect(screen.getByText(/signed-in account changed/)).toBeTruthy();
  expect(button('Publish profile').disabled).toBe(true);
  expect(f.setAccess).not.toHaveBeenCalled();
  expect(f.replace).toHaveBeenCalledOnce();
});
