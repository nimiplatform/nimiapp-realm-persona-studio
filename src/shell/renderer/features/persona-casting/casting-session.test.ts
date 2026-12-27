import { describe, expect, it, vi } from 'vitest';
import { createStudioTestScope, deferred } from '../../../../test/studio-scope.js';
import { persona } from '../portfolio/portfolio-client.test-helpers.js';
import { offerRole, type CastingStatus } from './casting-session.js';
import { COPY_MEDIA, prepareRoleEdition, READ_ROLE, ROLE_INTEGRATION } from './role-edition.js';
import { readRoleReview } from './role-review.js';

const sha256 = 'sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
const target = { kind: 'app', targetRef: 'studio-target', available: true, integrationId: ROLE_INTEGRATION };

async function fixture(accept = true) {
  const status: CastingStatus[] = [];
  let selected = { ...persona, visibility: 'private' as const };
  const file = {
    role: 'portrait', personaId: persona.id, historyId: '01J00000000000000000000001', artifactId: 'creator-only',
    sourceContentHash: persona.contentHash, selectedAt: '2026-12-01T12:00:00Z', mime: 'image/png', sha256,
  };
  const pending = deferred<{ calls: unknown[]; canceledCallIds: string[] }>();
  const registerProvider = vi.fn(async () => target);
  const unregisterProvider = vi.fn(async () => ({ removed: true }));
  const completeProvider = vi.fn(async (_request: { resultJson: string; errorCode: string; output?: unknown }) => ({ accepted: true }));
  const pollProvider = vi.fn().mockImplementationOnce(() => pending.promise).mockImplementation(() => new Promise(() => {}));
  const scope = createStudioTestScope({
    auth: {},
    realm: { personaCharacter: { getOwned: async () => selected } },
    integration: { registerProvider, unregisterProvider, completeProvider, pollProvider },
    storage: {
      readJson: async (path: string) => {
        if (!path.endsWith('/portrait.json')) throw { code: 'not-found' };
        return { value: file };
      },
      assets: { read: async ({ relativePath }: { relativePath: string }) => ({
        asset: { relativePath, sha256, sizeBytes: 3, mediaType: file.mime }, body: [new Uint8Array([1, 2, 3])],
      }) },
    },
  });
  const review = await readRoleReview(scope, persona.id);
  const edition = await prepareRoleEdition(scope, review);
  const start = () => offerRole(scope, review, edition, next => {
    status.push(next);
    if (accept && next.state === 'request') next.answer(true);
  });
  return { status, start, pending, registerProvider, unregisterProvider, completeProvider, pollProvider, edition,
    edit: () => { selected = { ...selected, contentRevision: 2, contentHash: 'd'.repeat(64) }; } };
}

function request(callId: string, operation = READ_ROLE, input: unknown = {}, consumerRef = 'stage') {
  return { callId, targetRef: target.targetRef, operation, inputJson: JSON.stringify(input), consumerRef, consumerDisplayName: 'Stage' };
}

describe('single reviewed Studio offer', () => {
  it('does not expose private ids, draft paths or unselected files, and binds media to each reader and exact edition', async () => {
    const { start, edition, completeProvider, pending, status, unregisterProvider } = await fixture();
    const body = { version: edition.role.version, role: 'portrait' };
    expect(edition.role.voice).toBeNull();
    const session = start();
    pending.resolve({ calls: [
      request('before-review', COPY_MEDIA, body),
      { ...request('malformed'), inputJson: '{' },
      request('read'),
      request('wrong-reader', COPY_MEDIA, body, 'another'),
      request('wrong-version', COPY_MEDIA, { ...body, version: '0'.repeat(64) }),
      request('wrong-role', COPY_MEDIA, { ...body, role: 'voice' }),
      request('unselected', COPY_MEDIA, { ...body, path: '../drafts' }),
      request('accepted', COPY_MEDIA, body),
      request('canceled'),
      request('checked'),
    ], canceledCallIds: ['canceled'] });
    await vi.waitFor(() => expect(completeProvider).toHaveBeenCalledTimes(9));
    const sent = completeProvider.mock.calls.map(([item]) => item);
    expect(sent.map(item => Boolean(item.errorCode))).toEqual([true, true, false, true, true, true, true, false, false]);
    expect(JSON.parse(sent[2]!.resultJson)).toEqual(edition.role);
    expect(sent.map(item => item.resultJson).join(' ')).not.toMatch(/creator-only|identity\/|01J0000|persona-1|drafts|world-oasis/);
    expect(sent[7]!.output).toEqual(edition.files.portrait);
    expect(sent.filter(item => item.output)).toHaveLength(1);
    expect(status.map(item => item.state)).toEqual(['waiting', 'request', 'read', 'copied', 'checked']);
    await session.stop();
    expect(unregisterProvider).toHaveBeenCalledOnce();
    expect(status.at(-1)?.state).toBe('stopped');
  });

  it('withholds all content from an old reader, an unconfirmed request and a second installation', async () => {
    const { start, pending, completeProvider, status } = await fixture(false);
    const session = start();
    pending.resolve({ calls: [
      { ...request('other'), consumerDisplayName: 'Other app', consumerRef: 'former-consumer' },
      request('selected'),
      request('namesake', READ_ROLE, {}, 'different-stage'),
    ], canceledCallIds: [] });
    await vi.waitFor(() => expect(status.at(-1)?.state).toBe('request'));
    expect(completeProvider).toHaveBeenCalledTimes(1);
    expect(completeProvider.mock.calls[0]?.[0].resultJson).toBe('');
    const decision = status.at(-1);
    if (decision?.state !== 'request') throw new Error('confirmation missing');
    decision.answer(true);
    await vi.waitFor(() => expect(completeProvider).toHaveBeenCalledTimes(3));
    expect(completeProvider.mock.calls[1]?.[0].errorCode).toBe('');
    expect(completeProvider.mock.calls[2]?.[0].resultJson).toBe('');
    await session.stop();
  });

  it('stopping before approval discards a late approval without sending a role', async () => {
    const { start, pending, completeProvider, status } = await fixture(false);
    const session = start();
    pending.resolve({ calls: [request('waiting')], canceledCallIds: [] });
    await vi.waitFor(() => expect(status.at(-1)?.state).toBe('request'));
    const decision = status.at(-1);
    await session.stop();
    if (decision?.state !== 'request') throw new Error('confirmation missing');
    decision.answer(true);
    expect(completeProvider).not.toHaveBeenCalled();
  });

  it('retires a stale version before replying even when only the writing changed', async () => {
    const { start, edit, pollProvider, pending, status, unregisterProvider, completeProvider } = await fixture();
    start();
    await vi.waitFor(() => expect(pollProvider).toHaveBeenCalledOnce());
    edit();
    pending.resolve({ calls: [request('after-edit')], canceledCallIds: [] });
    await vi.waitFor(() => expect(unregisterProvider).toHaveBeenCalledOnce());
    expect(completeProvider).not.toHaveBeenCalled();
    expect(status.at(-1)?.state).toBe('changed');
  });

  it('does not leak a late registration or let the old close remove a newly reviewed offer', async () => {
    const { start, registerProvider, unregisterProvider, pollProvider } = await fixture();
    const slow = deferred<typeof target>();
    registerProvider.mockImplementationOnce(() => slow.promise);
    const first = start();
    await vi.waitFor(() => expect(registerProvider).toHaveBeenCalledOnce());
    const closed = first.stop();
    const second = start();
    slow.resolve(target);
    expect(await closed).toBe(true);
    await vi.waitFor(() => expect(registerProvider).toHaveBeenCalledTimes(2));
    expect(unregisterProvider.mock.invocationCallOrder[0]).toBeLessThan(registerProvider.mock.invocationCallOrder[1]!);
    expect(pollProvider).toHaveBeenCalledOnce();
    await second.stop();
    expect(unregisterProvider).toHaveBeenCalledTimes(2);
  });

  it('stops serving when the page goes away and reports unconfirmed removal', async () => {
    const { start, pending, pollProvider, completeProvider, unregisterProvider, status } = await fixture();
    unregisterProvider.mockResolvedValueOnce({ removed: false });
    const session = start();
    await vi.waitFor(() => expect(pollProvider).toHaveBeenCalledOnce());
    window.dispatchEvent(new Event('pagehide'));
    pending.resolve({ calls: [request('after-close')], canceledCallIds: [] });
    expect(await session.stop()).toBe(false);
    expect(status.at(-1)?.state).toBe('stopFailed');
    expect(completeProvider).not.toHaveBeenCalled();
  });
});
