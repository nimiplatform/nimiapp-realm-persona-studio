import { reviewedMedia } from './reviewed-media.js';
import { describe, expect, it } from 'vitest';
import { createStudioTestScope } from '../../../../test/studio-scope.js';
import { persona } from '../portfolio/portfolio-client.test-helpers.js';
import { castingReadiness, readRoleReview, sameRoleReview } from './role-review.js';

const assetBlocker = { code: 'required-array-empty', path: 'assets.resourceRefs', message: 'Missing resource.' };
const blocked = { ...persona, materializationReadiness: { status: 'blocked' as const, blockers: [assetBlocker] } };
const selections = { portrait: null, cover: null, voice: null };
const portrait = {
  role: 'portrait' as const, personaId: persona.id, historyId: '01J00000000000000000000001',
  artifactId: 'art', sourceContentHash: persona.contentHash, selectedAt: '2026-12-01T12:00:00Z',
  mime: 'image/png', sha256: 'sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
};

describe('review before using a Realm Persona', () => {
  it('checks the creative work independently of any other application’s operational readiness', () => {
    expect(castingReadiness(undefined)).toBe('unavailable');
    expect(castingReadiness(persona)).toBe('ready');
    expect(castingReadiness(blocked)).toBe('ready');
    expect(castingReadiness({ ...blocked, lorebookDeclaration: null })).toBe('writing');
    expect(castingReadiness({ ...blocked, visibility: 'system' })).toBe('unavailable');
    expect(castingReadiness({ ...blocked, validity: { ...blocked.validity, issues: [assetBlocker] } })).toBe('blocked');
  });

  it('requires a fresh review after a change of visibility, source, image or speaker model', () => {
    const voice = { ...portrait, role: 'voice' as const, mime: 'audio/wav',
      voiceChoice: { modelKey: 'a', model: 'A', voiceId: '1', name: 'Voice' } };
    const review = { persona, selections: { ...selections, voice } };
    expect(sameRoleReview(review, { ...review })).toBe(true);
    for (const changed of [
      { ...review, persona: { ...persona, visibility: 'private' as const } },
      { ...review, persona: { ...persona, sourceHash: 'e'.repeat(64) } },
      { ...review, selections: { ...review.selections, portrait } },
      { ...review, selections: { ...selections, voice: { ...voice, voiceChoice: { ...voice.voiceChoice, modelKey: 'b' } } } },
    ]) expect(sameRoleReview(review, changed)).toBe(false);
  });

  it('reads only the three selections of this owner and verifies actual bytes', async () => {
    const content = new Uint8Array([1, 2, 3]);
    const scope = createStudioTestScope({
      realm: { personaCharacter: { getOwned: async () => persona } },
      storage: {
        readJson: async (path: string) => {
          if (path.endsWith('portrait.json')) return { value: portrait };
          throw { code: 'not-found' };
        },
        assets: { read: async ({ relativePath }: { relativePath: string }) => ({
          asset: { relativePath, sha256: portrait.sha256, mediaType: portrait.mime, sizeBytes: 3 }, body: [content],
        }) },
      },
    });
    const review = await readRoleReview(scope, persona.id);
    expect(review.selections).toEqual({ ...selections, portrait });
    expect((await reviewedMedia(scope, portrait)).content).toEqual(content);
    content[2] = 7;
    await expect(reviewedMedia(scope, portrait)).rejects.toThrow('changed');
    await expect(readRoleReview(scope, 'another')).rejects.toThrow();
  });
});
