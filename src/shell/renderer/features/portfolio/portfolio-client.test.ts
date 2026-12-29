import { studioTestScope } from '../../../../test/studio-scope.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const personaCharacter = vi.hoisted(() => ({
  listOwned: vi.fn(),
  getOwned: vi.fn(),
  create: vi.fn(),
  replace: vi.fn(),
  delete: vi.fn(),
  toProfileInput: vi.fn(),
}));
const worldCore = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));

vi.mock('@renderer/app-shell/studio-platform.js', () => ({
  getStudioClient: () => ({ realm: { personaCharacter, worldCore } }),
}));

import {
  buildRealmCreatePersonaInput,
  checkCreateRealmPersonaHandleAvailability,
  createReviewedRealmPersona,
  createReviewedRealmPersonaWithProfileSettings,
  deleteOwnerPortfolioPersona,
  getOwnerPortfolioPersonaDetail,
  listOwnerPortfolioPersonas,
} from './portfolio-client.js';
import { createPayload, persona, world } from './portfolio-client.test-helpers.js';

describe('owner PersonaCharacter portfolio client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    personaCharacter.listOwned.mockResolvedValue({ items: [] });
    personaCharacter.getOwned.mockResolvedValue(persona);
    personaCharacter.create.mockResolvedValue(persona);
    personaCharacter.delete.mockResolvedValue({ personaCharacterId: persona.id, deleted: true });
    worldCore.list.mockResolvedValue([world]);
    worldCore.get.mockResolvedValue(world);
  });

  it('deletes an owner private Persona through the exact App client acknowledgement', async () => {
    await expect(deleteOwnerPortfolioPersona(studioTestScope, 'persona-1')).resolves.toEqual({
      ok: true,
      source: 'Nimi App Access realm.personaCharacter.delete',
      personaCharacterId: 'persona-1',
    });
    expect(personaCharacter.delete).toHaveBeenCalledWith('persona-1');
  });

  it('preserves referenced delete conflict as a typed owner failure', async () => {
    personaCharacter.delete.mockRejectedValue(Object.assign(new Error('private Realm body'), {
      reasonCode: 'content-conflict',
    }));

    await expect(deleteOwnerPortfolioPersona(studioTestScope, 'persona-1')).resolves.toEqual({
      ok: false,
      source: 'Nimi App Access realm.personaCharacter.delete',
      failure: 'content-conflict',
    });
  });

  it('uses the host-injected owner client and follows every nextAfterId page', async () => {
    personaCharacter.listOwned
      .mockResolvedValueOnce({ items: [persona], nextAfterId: persona.id })
      .mockResolvedValueOnce({ items: [{ ...persona, id: 'persona-2' }] });

    const listed = await listOwnerPortfolioPersonas(studioTestScope);

    expect(listed.map((item) => item.id)).toEqual(['persona-1', 'persona-2']);
    expect(personaCharacter.listOwned).toHaveBeenNthCalledWith(1, { take: 20 });
    expect(personaCharacter.listOwned).toHaveBeenNthCalledWith(2, { take: 20, afterId: 'persona-1' });
  });

  it('reads owner detail through getOwned and keeps the canonical safe projection', async () => {
    const detail = await getOwnerPortfolioPersonaDetail(studioTestScope, 'persona-1');

    expect(personaCharacter.getOwned).toHaveBeenCalledWith('persona-1');
    expect(detail).toMatchObject({
      id: 'persona-1',
      contentHash: persona.contentHash,
      visibility: { value: 'public' },
    });
    expect(detail.canonical).toBe(persona);
    expect(detail.world).toMatchObject({ value: 'OASIS', source: 'Nimi App Access realm.worldCore.get' });
  });

  it('keeps Persona detail usable with an explicit unavailable world on WorldCore failure', async () => {
    worldCore.get.mockRejectedValueOnce(Object.assign(new Error('World unavailable'), { reasonCode: 'realm-unavailable' }));
    expect(await getOwnerPortfolioPersonaDetail(studioTestScope, persona.id)).toMatchObject({
      id: persona.id, world: { value: '', status: 'source-unavailable', sourceFailure: 'realm-unavailable' },
    });
  });

  it('distinguishes an absent WorldCore match from a failed source read', async () => {
    worldCore.get.mockRejectedValueOnce(Object.assign(new Error('World not found'), { reasonCode: 'not-found' }));
    const detail = await getOwnerPortfolioPersonaDetail(studioTestScope, persona.id);
    expect(detail.world.status).toBe('source-unavailable');
    expect(detail.world.sourceFailure).toBe('not-found');
  });

  it('uses the complete owner portfolio only as an advisory handle preflight', async () => {
    personaCharacter.listOwned.mockResolvedValue({ items: [persona] });

    const result = await checkCreateRealmPersonaHandleAvailability(studioTestScope, 'MIRA');

    expect(result).toMatchObject({
      ok: true,
      truthWrite: false,
      availability: { available: false, normalized: 'mira' },
    });
  });

  it('builds and submits the exact App create DTO without caller authority fields', async () => {
    const input = buildRealmCreatePersonaInput(createPayload);
    const result = await createReviewedRealmPersonaWithProfileSettings(studioTestScope, createPayload);

    expect(input).toEqual(createPayload.body);
    expect(input).not.toHaveProperty('account');
    expect(input).not.toHaveProperty('ownerAccountId');
    expect(input).not.toHaveProperty('scope');
    expect(personaCharacter.create).toHaveBeenCalledWith(createPayload.body);
    expect(result).toMatchObject({
      ok: true,
      canonical: {
        id: 'persona-1',
        contentHash: persona.contentHash,
        contentRevision: 1,
        homeWorldId: 'world-oasis',
        visibility: 'public',
      },
      profileSettings: { status: 'not-applicable' },
    });
  });

  it('preserves only the sanitized SDK reason code on create failure', async () => {
    personaCharacter.create.mockRejectedValue(Object.assign(new Error('private upstream detail'), {
      reasonCode: 'content-conflict',
    }));

    const result = await createReviewedRealmPersona(studioTestScope, createPayload);

    expect(result).toMatchObject({ ok: false, failure: 'content-conflict', message: 'content-conflict' });
    expect(JSON.stringify(result)).not.toContain('private upstream detail');
  });

  it('fails closed on a repeated pagination cursor', async () => {
    personaCharacter.listOwned
      .mockResolvedValueOnce({ items: [persona], nextAfterId: 'cursor-1' })
      .mockResolvedValueOnce({ items: [persona], nextAfterId: 'cursor-1' });

    await expect(listOwnerPortfolioPersonas(studioTestScope)).rejects.toMatchObject({ reasonCode: 'contract-invalid' });
  });

  it('fails the complete portfolio on a duplicate persona across pages', async () => {
    personaCharacter.listOwned
      .mockResolvedValueOnce({ items: [persona], nextAfterId: 'cursor-1' })
      .mockResolvedValueOnce({ items: [persona] });

    await expect(listOwnerPortfolioPersonas(studioTestScope)).rejects.toMatchObject({ reasonCode: 'contract-invalid' });
  });
});

it('keeps a complete portfolio when a later response exceeds 1 MiB', async () => {
  const rows = Array.from({ length: 503 }, (_, i) => ({
    ...persona, id: 'persona-' + i,
    profile: { ...persona.profile,
      identity: { ...persona.profile.identity, bodyDescription: '界'.repeat(800) },
      authoring: { ...persona.profile.authoring, notes: i >= 20 && i < 40 ? Array(10).fill('界'.repeat(1800)) : [] },
    },
  }));
  const bytes = (items: unknown) => new TextEncoder().encode(JSON.stringify(items)).length;
  expect(bytes(rows.slice(0, 500))).toBeGreaterThan(1024 * 1024);
  const oversized = Object.assign(new Error('limit'), { reasonCode: 'response-too-large' });
  personaCharacter.listOwned.mockClear().mockImplementation(async ({ afterId, take }) => {
    const offset = rows.findIndex(row => row.id === afterId) + 1;
    const items = rows.slice(offset, offset + take);
    if (bytes(items) > 1024 * 1024) throw oversized;
    return { items, nextAfterId: items.length === take ? items.at(-1)?.id : undefined };
  });
  const listed = await listOwnerPortfolioPersonas(studioTestScope);
  expect(listed.map(row => row.id)).toEqual(rows.map(row => row.id));
  expect(personaCharacter.listOwned.mock.calls.slice(0, 4)).toEqual([
    [{ take: 20 }], [{ take: 20, afterId: 'persona-19' }], [{ take: 10, afterId: 'persona-19' }], [{ take: 10, afterId: 'persona-29' }],
  ]);
});

it.each(['response-too-large', 'realm-unavailable', 'request-too-large', 'contract-invalid'])(
  'keeps a failed owner page visible for %s', async reasonCode => {
    const error = Object.assign(new Error('failed'), { reasonCode });
    personaCharacter.listOwned.mockClear().mockRejectedValue(error);
    await expect(listOwnerPortfolioPersonas(studioTestScope)).rejects.toBe(error);
    expect(personaCharacter.listOwned.mock.calls.map(([query]) => query.take))
      .toEqual(reasonCode === 'response-too-large' ? [20, 10, 5, 2, 1] : [20]);
  },
);
