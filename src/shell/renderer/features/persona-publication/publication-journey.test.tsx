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
import { readDraft, readReviewFile, saveDraft } from './publication-files.js';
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
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() { return 'blob:verified'; }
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

it('a preview on an older Home can be saved locally and has no working public submit', async () => {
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
  await confirm('Make file public',true);
  expect(f.setAccess).toHaveBeenCalledOnce();
  expect(f.replace).not.toHaveBeenCalled();
  await confirm('Publish profile',true);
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
async function makePublic(generation: number) {
  click('Make file public');
  const popup = within(await screen.findByRole('dialog'));
  expect(popup.getByText(new RegExp('File delivery generation ' + generation))).toBeTruthy();
  const submit = popup.getByRole('button',{name:'Make file public'}) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(popup.getByRole('checkbox'));
  fireEvent.click(submit);
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  await active();
}
it('shows the re-read generation after an actual write conflict and requires new approval without discarding text', async () => {
  const { f, record } = await reviewOneFile();
  fireEvent.change(screen.getByRole('textbox',{name:'Tone of voice'}),{target:{value:'Draft stays here.'}});
  f.setAccess.mockImplementationOnce(async input => {
    expect(input.expectedPublicationGeneration).toBe(1);
    record.publicationGeneration=3;
    throw {reasonCode:'RESOURCE_ACCESS_VERSION_CONFLICT'};
  });
  await makePublic(1);
  expect(screen.getByText(/The file delivery or its access changed/)).toBeTruthy();
  expect(screen.getByText('File delivery generation 3')).toBeTruthy();
  expect(f.setAccess).toHaveBeenCalledOnce();
  expect((screen.getByRole('textbox',{name:'Tone of voice'}) as HTMLTextAreaElement).value).toBe('Draft stays here.');
  await makePublic(3);
  expect(f.setAccess.mock.calls.map(([input])=>input.expectedPublicationGeneration)).toEqual([1,3]);
  expect(screen.getByText('File delivery generation 4')).toBeTruthy();
  expect(f.replace).not.toHaveBeenCalled();
});
it('reads a lost PATCH outcome without authorizing a second change or saving the profile', async () => {
  const {f,record} = await reviewOneFile();
  f.setAccess.mockImplementationOnce(async () => {
    Object.assign(record,{deliveryAccess:'PUBLIC', publicationGeneration:2});
    throw new Error('connection lost');
  });
  await makePublic(1);
  expect(screen.getByText(/Result unconfirmed/)).toBeTruthy();
  expect(screen.getByText('File delivery generation 2')).toBeTruthy();
  expect(button('Restrict access')).toBeTruthy();
  expect(f.setAccess).toHaveBeenCalledOnce();
  expect(f.replace).not.toHaveBeenCalled();
});
it('stops on account change without replaying a file decision as another caller', async () => {
  const { f } = await reviewOneFile();
  f.setAccess.mockRejectedValueOnce({reasonCode:'AUTH_ACCOUNT_CONTEXT_CHANGED'});
  await makePublic(1);
  expect(screen.getByText(/signed-in account changed/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Make file public'})).toBeNull();
  expect(f.setAccess).toHaveBeenCalledOnce();
  expect(f.replace).not.toHaveBeenCalled();
});
