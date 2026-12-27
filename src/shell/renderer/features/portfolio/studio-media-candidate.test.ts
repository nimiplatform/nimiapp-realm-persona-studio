import { describe, expect, it, vi } from 'vitest';
import type { NimiLocalAppClient } from '@nimiplatform/sdk/app';
import { createNimiError } from '@nimiplatform/sdk/types';
import {
  createStudioMediaCandidateRunners,
  type StudioMediaCandidateRunnerDependencies,
} from './studio-media-candidate.js';

function fakeClient(
  read = vi.fn(async () => ({
    bytes: Uint8Array.from([1, 2, 3]),
    mimeType: 'image/png',
    sizeBytes: 3,
  })),
): Pick<NimiLocalAppClient, 'ai'> {
  return {
    ai: {
      artifacts: { read },
    } as unknown as NimiLocalAppClient['ai'],
  };
}

const fakeScenarioClientFactory = (() => ({})) as unknown as NonNullable<
  StudioMediaCandidateRunnerDependencies['createScenarioJobClient']
>;

describe('Studio media candidate Nimi AI consumption', () => {
  it('binds the final SDK Job submissions to image and voice, keeping the explicit audition preset', async () => {
    const submit = vi.fn().mockRejectedValue(createNimiError({
      message: 'App AIConfig is missing.', reasonCode: 'AI_CONFIG_NOT_FOUND', source: 'runtime',
    }));
    const runners = createStudioMediaCandidateRunners({
      client: { ai: { scenarioJobs: { submit } } } as unknown as Pick<NimiLocalAppClient, 'ai'>,
    });
    await runners.image({ surfaceId: 'realm-persona-studio.test-image', capability: 'image.generate', prompt: 'A portrait.', aspectRatio: '1:1' });
    await runners.voice({ surfaceId: 'realm-persona-studio.test-voice', capability: 'audio.synthesize', text: 'Welcome.', presetVoiceId: 'owner-choice' });
    expect(submit.mock.calls.map(([, options]) => options.selection)).toEqual([{ slotId: 'image' }, { slotId: 'voice' }]);
    expect(submit.mock.calls[1]?.[0]).toMatchObject({ type: 'speech-synthesize', voiceRef: { type: 'preset', id: 'owner-choice' } });
  });

  it('submits image.generate through the typed Nimi runner and reads its owned artifact', async () => {
    const read = vi.fn(async () => ({
      bytes: Uint8Array.from([1, 2, 3]),
      mimeType: 'image/png',
      sizeBytes: 3,
    }));
    const imageGenerate = vi.fn(async () => ({
      ok: true as const,
      capabilityId: 'image.generate' as const,
      message: 'completed',
      output: {
        kind: 'image-artifacts' as const,
        jobId: 'job-image-1',
        jobStatus: 'COMPLETED',
        artifactCount: 1,
        artifacts: [{
          artifactId: 'artifact-image-1',
          mimeType: 'image/png',
          previewSource: 'metadata-only' as const,
        }],
      },
      trace: { traceId: 'trace-image-1' },
    }));
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(read),
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate,
    });

    await expect(runners.image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'A reviewed portrait.',
      aspectRatio: '1:1',
      count: 1,
    })).resolves.toEqual({
      ok: true,
      jobId: 'job-image-1',
      traceId: 'trace-image-1',
      artifacts: [{
        artifactId: 'artifact-image-1',
        mimeType: 'image/png',
        previewUrl: 'data:image/png;base64,AQID',
        sizeBytes: '3',
      }],
    });
    expect(imageGenerate).toHaveBeenCalledWith(expect.objectContaining({
      appId: 'nimi.realm-persona-studio',
      prompt: 'A reviewed portrait.',
      count: 1,
      aspectRatio: '1:1',
      scenarioId: 'realm-persona-studio.test-image',
      surfaceId: 'realm-persona-studio.test-image',
    }));
    expect(read).toHaveBeenCalledWith('artifact-image-1');
  });

  it('submits audio.synthesize without provider, model, route, or credential inputs', async () => {
    const speechSynthesize = vi.fn(async () => ({
      ok: true as const,
      capabilityId: 'audio.synthesize' as const,
      message: 'completed',
      output: {
        kind: 'audio-artifacts' as const,
        jobId: 'job-voice-1',
        jobStatus: 'COMPLETED',
        artifactCount: 1,
        artifacts: [{
          artifactId: 'artifact-voice-1',
          mimeType: 'audio/mpeg',
          previewUrl: 'https://cdn.example.test/voice.mp3',
          previewSource: 'hosted-uri' as const,
        }],
      },
      trace: { traceId: 'trace-voice-1' },
    }));
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(),
      createScenarioJobClient: fakeScenarioClientFactory,
      speechSynthesize,
    });

    const result = await runners.voice({
      surfaceId: 'realm-persona-studio.test-voice',
      capability: 'audio.synthesize',
      text: 'Welcome in.',
      presetVoiceId: 'catalogue-voice',
    });

    expect(result).toMatchObject({
      ok: true,
      jobId: 'job-voice-1',
      artifacts: [{
        artifactId: 'artifact-voice-1',
        previewUrl: 'https://cdn.example.test/voice.mp3',
      }],
    });
    expect(speechSynthesize).toHaveBeenCalledWith(expect.not.objectContaining({
      provider: expect.anything(),
      model: expect.anything(),
      route: expect.anything(),
      credential: expect.anything(),
    }));
    expect(speechSynthesize).toHaveBeenCalledWith(expect.objectContaining({
      voiceRef: { kind: 'preset_voice_id', presetVoiceId: 'catalogue-voice' },
    }));
  });

  it('maps structured Nimi configuration failures to an explicit route-unbound result', async () => {
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(),
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate: async () => ({
        ok: false,
        capabilityId: 'image.generate',
        reason: 'runtime-call-failed',
        message: 'App AIConfig is missing.',
        error: createNimiError({
          message: 'App AIConfig is missing.',
          reasonCode: 'AI_CONFIG_NOT_FOUND',
          actionHint: 'configure_app_ai',
          source: 'runtime',
        }),
      }),
    });

    await expect(runners.image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'A reviewed portrait.',
      aspectRatio: '1:1',
    })).resolves.toEqual({
      ok: false,
      failure: 'runtime-route-unbound',
      message: 'App AIConfig is missing.',
    });
  });

  it.each([
    'AI_CONFIG_INVALID',
    'AI_LOCAL_CONFIGURATION_NOT_CONFIGURED',
    'AI_LOCAL_SELECTION_NOT_FOUND',
    'AI_LOADOUT_NOT_FOUND',
    'AI_LOCAL_CAPABILITY_MISMATCH',
  ])('maps current Local admission reason %s to route-unbound', async (reasonCode) => {
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(),
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate: async () => ({
        ok: false,
        capabilityId: 'image.generate',
        reason: 'runtime-call-failed',
        message: 'The current on-device model cannot admit this request.',
        error: createNimiError({
          message: 'The current on-device model cannot admit this request.',
          reasonCode,
          actionHint: 'configure_machine_local_model',
          source: 'runtime',
        }),
      }),
    });

    await expect(runners.image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'A reviewed portrait.',
      aspectRatio: '1:1',
    })).resolves.toMatchObject({ ok: false, failure: 'runtime-route-unbound' });
  });

  it.each([
    'AI_LOADOUT_DRIVER_UNAVAILABLE',
    'AI_LOADOUT_MODEL_ASSET_NOT_FOUND',
    'AI_LOADOUT_MODEL_ASSET_CONTENT_MISMATCH',
    'AI_LOADOUT_MODEL_CONTRACT_FAILED',
  ])('maps blocked Local Loadout reason %s to route-unbound for image and voice', async (reasonCode) => {
    const blocked = {
      ok: false as const,
      capabilityId: 'image.generate' as const,
      reason: 'runtime-call-failed' as const,
      message: 'The current on-device model is blocked.',
      error: createNimiError({
        message: 'The current on-device model is blocked.',
        reasonCode,
        actionHint: 'repair_machine_local_model',
        source: 'runtime',
      }),
    };
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(),
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate: async () => blocked,
      speechSynthesize: async () => ({ ...blocked, capabilityId: 'audio.synthesize' as const }),
    });

    await expect(runners.image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'A reviewed portrait.',
      aspectRatio: '1:1',
    })).resolves.toMatchObject({ ok: false, failure: 'runtime-route-unbound' });
    await expect(runners.voice({
      surfaceId: 'realm-persona-studio.test-voice',
      capability: 'audio.synthesize',
      text: 'Welcome in.',
      presetVoiceId: 'catalogue-voice',
    })).resolves.toMatchObject({ ok: false, failure: 'runtime-route-unbound' });
  });

  it.each(['SDK_AI_INPUT_INVALID', 'invalid-payload'])('keeps %s input rejection distinct from malformed Runtime output', async (reasonCode) => {
    const runners = createStudioMediaCandidateRunners({
      client: fakeClient(),
      createScenarioJobClient: fakeScenarioClientFactory,
      speechSynthesize: async () => ({
        ok: false,
        capabilityId: 'audio.synthesize',
        reason: 'runtime-call-failed',
        message: 'Speech input is invalid.',
        error: createNimiError({
          message: 'Speech input is invalid.',
          reasonCode,
          actionHint: 'fix_input',
          source: 'sdk',
        }),
      }),
    });

    await expect(runners.voice({
      surfaceId: 'realm-persona-studio.test-voice',
      capability: 'audio.synthesize',
      text: 'Welcome in.',
      presetVoiceId: 'catalogue-voice',
    })).resolves.toEqual({
      ok: false,
      failure: 'runtime-payload-invalid',
      message: 'Speech input is invalid.',
    });
  });

  it('exercises the real SDK scenario-job adapter and Kit runners for image.generate and audio.synthesize', async () => {
    const submittedSpecs: unknown[] = [];
    const makeJob = (scenarioType: 'image-generate' | 'speech-synthesize', jobId: string, artifactId: string, mimeType: string) => ({
      jobId,
      scenarioType,
      status: 'completed' as const,
      progressPercent: 100,
      progressCurrentStep: 1,
      progressTotalSteps: 1,
      reasonCode: '',
      reasonDetail: '',
      artifacts: [{
        artifactId,
        mimeType,
        bytes: new Uint8Array(),
        sizeBytes: 3,
        sha256: '0123456789abcdef',
        durationMs: 0,
        width: scenarioType === 'image-generate' ? 1024 : 0,
        height: scenarioType === 'image-generate' ? 1024 : 0,
        sampleRateHz: scenarioType === 'speech-synthesize' ? 24000 : 0,
        channels: scenarioType === 'speech-synthesize' ? 1 : 0,
      }],
      traceId: `trace-${jobId}`,
      createdAt: null,
      updatedAt: null,
    });
    const jobs = new Map([
      ['job-image-real', makeJob('image-generate', 'job-image-real', 'artifact-image-real', 'image/png')],
      ['job-voice-real', makeJob('speech-synthesize', 'job-voice-real', 'artifact-voice-real', 'audio/mpeg')],
    ]);
    const read = vi.fn(async (artifactId: string) => ({
      bytes: Uint8Array.from([1, 2, 3]),
      mimeType: artifactId.includes('voice') ? 'audio/mpeg' : 'image/png',
      sizeBytes: 3,
    }));
    const client = {
      ai: {
        scenarioJobs: {
          submit: vi.fn(async (spec: { type: string }) => {
            submittedSpecs.push(spec);
            const jobId = spec.type === 'speech-synthesize' ? 'job-voice-real' : 'job-image-real';
            return { job: jobs.get(jobId)! };
          }),
          get: vi.fn(async (jobId: string) => ({
            job: jobs.get(jobId)!,
            asset: null,
            voiceReference: null,
          })),
          subscribe: vi.fn(),
          cancel: vi.fn(),
          lookupSubmission: vi.fn(),
        },
        artifacts: { read },
      },
    } as unknown as Pick<NimiLocalAppClient, 'ai'>;

    const runners = createStudioMediaCandidateRunners({ client });

    await expect(runners.image({
      surfaceId: 'realm-persona-studio.real-image',
      capability: 'image.generate',
      prompt: 'A quiet lighthouse portrait.',
      aspectRatio: '1:1',
      count: 1,
    })).resolves.toEqual({
      ok: true,
      jobId: 'job-image-real',
      traceId: 'trace-job-image-real',
      artifacts: [{
        artifactId: 'artifact-image-real',
        mimeType: 'image/png',
        previewUrl: 'data:image/png;base64,AQID',
        sizeBytes: '3',
      }],
    });

    await expect(runners.voice({
      surfaceId: 'realm-persona-studio.real-voice',
      capability: 'audio.synthesize',
      text: 'Welcome back to the harbor.',
      presetVoiceId: 'preset-harbor',
    })).resolves.toEqual({
      ok: true,
      jobId: 'job-voice-real',
      traceId: 'trace-job-voice-real',
      artifacts: [{
        artifactId: 'artifact-voice-real',
        mimeType: 'audio/mpeg',
        previewUrl: 'data:audio/mpeg;base64,AQID',
        sizeBytes: '3',
      }],
    });

    expect(submittedSpecs).toEqual([
      expect.objectContaining({ type: 'image-generate', prompt: 'A quiet lighthouse portrait.', aspectRatio: '1:1', n: 1 }),
      expect.objectContaining({ type: 'speech-synthesize', text: 'Welcome back to the harbor.', voiceRef: { type: 'preset', id: 'preset-harbor' } }),
    ]);
  });

  it('adapts requested aspectRatio against capabilityProfile for local Stable Diffusion and cloud image slots', async () => {
    const read = vi.fn(async () => ({
      bytes: Uint8Array.from([1, 2, 3]),
      mimeType: 'image/png',
      sizeBytes: 3,
    }));
    const imageGenerate = vi.fn(async (_input: Record<string, unknown>) => ({
      ok: true as const,
      capabilityId: 'image.generate' as const,
      message: 'completed',
      output: {
        kind: 'image-artifacts' as const,
        jobId: 'job-image-cap',
        jobStatus: 'COMPLETED',
        artifactCount: 1,
        artifacts: [{
          artifactId: 'artifact-cap',
          mimeType: 'image/png',
          previewSource: 'metadata-only' as const,
        }],
      },
      trace: { traceId: 'trace-cap' },
    }));

    // 1. Local SD profile: empty supportedAspectRatios, pixel supportedSizes -> maps 3:4 to 896x1152 and omits aspectRatio
    const localClient = {
      ...fakeClient(read),
      aiConfig: {
        get: vi.fn(async () => ({
          effectiveSelections: [{
            capabilityContract: 'image.generate',
            resource: { oneofKind: 'local', local: {} },
            capabilityProfile: {
              detail: {
                oneofKind: 'image',
                image: {
                  supportedAspectRatios: [],
                  supportedSizes: ['512x512', '1024x1024', '896x1152', '1344x768'],
                },
              },
            },
          }],
        })),
      },
    } as unknown as StudioMediaCandidateRunnerDependencies['client'];

    await createStudioMediaCandidateRunners({
      client: localClient,
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate,
    }).image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'Local portrait.',
      aspectRatio: '3:4',
    });

    expect(imageGenerate).toHaveBeenLastCalledWith(expect.objectContaining({ size: '896x1152' }));
    expect(imageGenerate.mock.calls.at(-1)?.[0]).not.toHaveProperty('aspectRatio');

    // 2. Local SD profile with empty sizes and empty aspectRatios -> omits both
    const localMinimalClient = {
      ...fakeClient(read),
      aiConfig: {
        get: vi.fn(async () => ({
          effectiveSelections: [{
            capabilityContract: 'image.generate',
            resource: { oneofKind: 'local', local: {} },
            capabilityProfile: {
              detail: {
                oneofKind: 'image',
                image: { supportedAspectRatios: [], supportedSizes: [] },
              },
            },
          }],
        })),
      },
    } as unknown as StudioMediaCandidateRunnerDependencies['client'];

    await createStudioMediaCandidateRunners({
      client: localMinimalClient,
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate,
    }).image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'Local default.',
      aspectRatio: '1:1',
    });

    expect(imageGenerate.mock.calls.at(-1)?.[0]).not.toHaveProperty('aspectRatio');
    expect(imageGenerate.mock.calls.at(-1)?.[0]).not.toHaveProperty('size');

    // 3. Cloud profile supporting aspectRatio -> keeps requested aspectRatio
    const cloudClient = {
      ...fakeClient(read),
      aiConfig: {
        get: vi.fn(async () => ({
          effectiveSelections: [{
            capabilityContract: 'image.generate',
            resource: { oneofKind: 'cloud', cloud: { target: {} } },
            capabilityProfile: {
              detail: {
                oneofKind: 'image',
                image: { supportedAspectRatios: ['1:1', '3:4', '16:9'], supportedSizes: ['1K', '2K'] },
              },
            },
          }],
        })),
      },
    } as unknown as StudioMediaCandidateRunnerDependencies['client'];

    await createStudioMediaCandidateRunners({
      client: cloudClient,
      createScenarioJobClient: fakeScenarioClientFactory,
      imageGenerate,
    }).image({
      surfaceId: 'realm-persona-studio.test-image',
      capability: 'image.generate',
      prompt: 'Cloud portrait.',
      aspectRatio: '3:4',
    });

    expect(imageGenerate).toHaveBeenLastCalledWith(expect.objectContaining({ aspectRatio: '3:4' }));
    expect(imageGenerate.mock.calls.at(-1)?.[0]).not.toHaveProperty('size');
  });
});

it('pins the exact voice revision selected for a saved audition to the SDK submission', async () => {
  const submit = vi.fn().mockRejectedValue(new Error('test rejection'));
  const runners = createStudioMediaCandidateRunners({
    client: { ai: { scenarioJobs: { submit } } } as unknown as Pick<NimiLocalAppClient, 'ai'>,
  });
  await runners.voice({ surfaceId: 'studio.review', capability: 'audio.synthesize', text: 'A fresh line.', presetVoiceId: 'speaker', expectedRevision: '1234' });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0]![1].selection).toEqual({ slotId: 'voice', expectedRevision: '1234' });
});
