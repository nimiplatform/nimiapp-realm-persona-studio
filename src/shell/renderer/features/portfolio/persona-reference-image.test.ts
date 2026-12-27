import { studioTestScope } from '../../../../test/studio-scope.js';
import { describe, expect, it } from 'vitest';
import {
  buildPersonaReferenceImagePayload,
  defaultReferenceImagePromptFromDraft,
  generatePersonaReferenceImage,
  initialReferenceImagePromptFromDraft,
} from './persona-reference-image.js';

describe('persona reference image generation', () => {
  it('builds a local image candidate input preview from a reviewed prompt', () => {
    const result = buildPersonaReferenceImagePayload({
      prompt: 'A calm public Realm Persona portrait',
      aspectRatio: '1:1',
    });

    expect(result.ok).toBe(true);
    expect(result.payload).toEqual({
      surfaceId: 'realm-persona-studio.persona-reference-image',
      capability: 'image.generate',
      prompt: 'A calm public Realm Persona portrait',
      aspectRatio: '1:1',
      count: 1,
    });
  });

  it('fails closed when the prompt is empty', async () => {
    const invalid = buildPersonaReferenceImagePayload({ prompt: ' ' });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.map((error) => error.kind)).toEqual(['reference-prompt-empty']);

    const result = await generatePersonaReferenceImage(studioTestScope, { prompt: ' ' });
    expect(result).toMatchObject({
      ok: false,
      failure: 'persona-reference-image-payload-invalid',
      cause: { kind: 'reference-prompt-empty' },
      source: 'Runtime ScenarioService.submitScenarioJob image.generate',
      submitted: null,
    });
  });

  it('accepts only one-at-a-time reference image generation', () => {
    const invalid = buildPersonaReferenceImagePayload({
      prompt: 'A precise portrait',
      count: 4,
    });

    expect(invalid.ok).toBe(false);
    expect(invalid.errors.map((error) => error.kind)).toEqual(['reference-count-invalid']);
  });

  it('uses a reviewed Nimi image candidate only when Runtime returns a display-safe HTTPS URI', async () => {
    const result = await generatePersonaReferenceImage(studioTestScope, {
      prompt: 'A reviewed public Realm Persona portrait',
      aspectRatio: '16:9',
    }, async () => ({
      ok: true,
      jobId: 'image-job-1',
      traceId: 'trace-1',
      artifacts: [{
        artifactId: 'artifact-1',
        publicUri: 'https://cdn.example.test/reference.png',
        previewUrl: 'data:image/png;base64,AQID',
      }],
    }));

    expect(result).toMatchObject({
      ok: true,
      source: 'Runtime ScenarioService.submitScenarioJob image.generate',
      referenceImageUrl: 'https://cdn.example.test/reference.png',
      previewUrl: 'data:image/png;base64,AQID',
      artifactIds: ['artifact-1'],
      runtime: { traceId: 'trace-1' },
      submitted: {
        surfaceId: 'realm-persona-studio.persona-reference-image',
        capability: 'image.generate',
        prompt: 'A reviewed public Realm Persona portrait',
        aspectRatio: '16:9',
        count: 1,
      },
    });
  });

  it('keeps an HTTP artifact local instead of writing it into PersonaCharacter', async () => {
    const result = await generatePersonaReferenceImage(studioTestScope, {
      prompt: 'A reviewed public Realm Persona portrait',
      aspectRatio: '16:9',
    }, async () => ({
      ok: true,
      jobId: 'image-job-http',
      artifacts: [{ artifactId: 'artifact-http', publicUri: 'http://cdn.example.test/reference.png' }],
    }));

    expect(result).toMatchObject({ ok: false, failure: 'runtime-output-malformed' });
  });

  it('keeps credential-bearing HTTPS artifacts local', async () => {
    const result = await generatePersonaReferenceImage(studioTestScope, {
      prompt: 'A reviewed public Realm Persona portrait',
    }, async () => ({
      ok: true,
      jobId: 'image-job-credential',
      artifacts: [{
        artifactId: 'artifact-credential',
        publicUri: 'https://cdn.example.test/reference.png?access_token=secret',
      }],
    }));

    expect(result).toMatchObject({ ok: false, failure: 'runtime-output-malformed' });
  });

  it('returns an artifact-backed local candidate without requiring a public URL', async () => {
    const result = await generatePersonaReferenceImage(studioTestScope, {
      prompt: 'A reviewed public Realm Persona portrait',
    }, async () => ({
      ok: true,
      jobId: 'image-job-2',
      artifacts: [{ artifactId: 'artifact-2', previewUrl: 'data:image/png;base64,AQID' }],
    }));

    expect(result).toMatchObject({
      ok: true,
      referenceImageUrl: 'data:image/png;base64,AQID',
      artifactIds: ['artifact-2'],
      submitted: { prompt: 'A reviewed public Realm Persona portrait' },
    });
  });

  it('creates an editable default prompt from current create fields', () => {
    expect(defaultReferenceImagePromptFromDraft({
      description: 'A precise visual identity',
      displayName: 'Mira',
      concept: 'Public guide',
      personaArchetype: 'CARING',
    })).toBe('A precise visual identity — CARING, Mira — character portrait, cinematic lighting, full body, high detail, neutral background');
  });

  it('initializes the image prompt from the prior describe-stage owner text', () => {
    expect(initialReferenceImagePromptFromDraft({
      originalDescription: '  A night-shift archivist who protects forgotten stories.  ',
      description: 'Runtime-generated public description.',
      displayName: 'Mira',
      concept: 'Public guide',
      personaArchetype: 'CARING',
    })).toBe('A night-shift archivist who protects forgotten stories.');
  });
});

it('carries the author’s explicit appearance into the editable initial reference prompt', () => {
  expect(initialReferenceImagePromptFromDraft({
    originalDescription: 'Ferry landing.', visualSupplement: 'Blue overalls.',
    description: 'Public introduction', displayName: 'Xu', concept: 'Repairs tape decks.',
    personaArchetype: 'CARING',
  })).toBe('Ferry landing.\nBlue overalls.');
});
