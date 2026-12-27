import { type StudioScope } from '@renderer/app-shell/studio-scope.js';
import {
  createNimiLocalAppRuntimeScenarioJobClient,
  type NimiAppRuntimeClient,
} from '@nimiplatform/sdk/app';
import {
  runRuntimeImageGenerate,
  runRuntimeSpeechSynthesize,
  type RuntimeImageGenerateResult,
  type RuntimeSpeechSynthesizeResult,
} from '@nimiplatform/kit/features/generation/runtime';
import { STUDIO_RUNTIME_APP_ID, getStudioClient } from '@renderer/app-shell/studio-platform.js';
import type {
  StudioImageCandidatePreview,
  StudioVoiceCandidatePreview,
} from './media-voice-candidate.js';

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r001
// @nimi-authority: rule.realm-persona-studio.runtime-ai.r007
// @nimi-authority: rule.realm-persona-studio.runtime-ai.r010

export type StudioMediaCandidateArtifact = {
  artifactId?: string;
  mimeType?: string;
  publicUri?: string;
  previewUrl?: string;
  sizeBytes?: string;
};

export type StudioMediaCandidateFailure =
  | 'runtime-payload-invalid'
  | 'runtime-capability-unavailable'
  | 'runtime-route-unbound'
  | 'runtime-transport-unavailable'
  | 'runtime-output-malformed'
  | 'runtime-call-failed';

export type StudioMediaCandidateExecutionResult =
  | {
      ok: true;
      jobId: string;
      artifacts: StudioMediaCandidateArtifact[];
      traceId?: string;
    }
  | {
      ok: false;
      failure: StudioMediaCandidateFailure;
      message: string;
    };

export type StudioImageCandidateRunner = (
  input: StudioImageCandidatePreview,
) => Promise<StudioMediaCandidateExecutionResult>;

export type StudioVoiceCandidateRunner = (
  input: StudioVoiceCandidatePreview,
) => Promise<StudioMediaCandidateExecutionResult>;

type StudioAIConsumptionClient = Pick<NimiAppRuntimeClient, 'ai'> & Partial<Pick<NimiAppRuntimeClient, 'aiConfig'>>;
type ScenarioJobClientFactory = typeof createNimiLocalAppRuntimeScenarioJobClient;
type ImageGenerate = typeof runRuntimeImageGenerate;
type SpeechSynthesize = typeof runRuntimeSpeechSynthesize;

function parseRatioValue(token: string): number | null {
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(token.trim());
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  return w > 0 && h > 0 ? w / h : null;
}

function parsePixelSize(token: string): { w: number; h: number } | null {
  const match = /^(\d+)x(\d+)$/i.exec(token.trim());
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  return w > 0 && h > 0 ? { w, h } : null;
}

function pickClosestRatio(targetRatio: number, candidates: readonly string[]): string {
  let best = candidates[0] ?? '';
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const value = parseRatioValue(candidate);
    if (!value) continue;
    const diff = Math.abs(Math.log(value / targetRatio));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}

function pickClosestPixelSize(targetRatio: number, supportedSizes: readonly string[]): string {
  let best = '';
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of supportedSizes) {
    const dims = parsePixelSize(candidate);
    if (!dims) continue;
    const ratioDiff = Math.abs(Math.log((dims.w / dims.h) / targetRatio));
    const areaDiff = Math.abs(Math.log((dims.w * dims.h) / (1024 * 1024)));
    const score = ratioDiff * 4 + areaDiff;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

async function resolveImageGeometryForSlot(
  client: StudioAIConsumptionClient,
  rawAspectRatio: string | undefined,
  signal: AbortSignal | undefined,
): Promise<{ aspectRatio?: string; size?: string }> {
  const requested = rawAspectRatio?.trim() || '';
  if (!requested) return {};
  if (!client.aiConfig?.get) return { aspectRatio: requested };
  const snapshot = await client.aiConfig.get({ slotId: 'image' }).catch(() => null);
  signal?.throwIfAborted();
  const selection =
    snapshot?.effectiveSelections?.find((entry) => entry.capabilityContract === 'image.generate')
    ?? snapshot?.effectiveSelections?.[0];
  if (!selection) return { aspectRatio: requested };
  const profile =
    selection.capabilityProfile
    ?? (selection.resource?.oneofKind === 'local'
      ? selection.resource.local.capabilityProfile
      : selection.resource?.oneofKind === 'cloud'
        ? selection.resource.cloud.target.capabilityProfile
        : selection.resource?.oneofKind === 'external'
          ? selection.resource.external.target.capabilityProfile
          : undefined);
  const imageCaps = profile?.detail?.oneofKind === 'image' ? profile.detail.image : null;
  if (!imageCaps) {
    return selection.resource?.oneofKind === 'local' ? {} : { aspectRatio: requested };
  }
  const supportedRatios = imageCaps.supportedAspectRatios ?? [];
  const supportedSizes = imageCaps.supportedSizes ?? [];
  const targetRatio = parseRatioValue(requested) ?? 1;
  if (supportedRatios.includes(requested)) {
    return { aspectRatio: requested };
  }
  if (supportedRatios.length > 0) {
    const closest = pickClosestRatio(targetRatio, supportedRatios);
    return closest ? { aspectRatio: closest } : {};
  }
  const closestPixel = pickClosestPixelSize(targetRatio, supportedSizes);
  return closestPixel ? { size: closestPixel } : {};
}

export type StudioMediaCandidateRunnerDependencies = {
  client: StudioAIConsumptionClient;
  signal?: AbortSignal;
  createScenarioJobClient?: ScenarioJobClientFactory;
  imageGenerate?: ImageGenerate;
  speechSynthesize?: SpeechSynthesize;
};

export function createStudioMediaCandidateRunners(
  dependencies: StudioMediaCandidateRunnerDependencies,
): {
  image: StudioImageCandidateRunner;
  voice: StudioVoiceCandidateRunner;
} {
  const scenarioJobClientFactory = dependencies.createScenarioJobClient ?? createNimiLocalAppRuntimeScenarioJobClient;
  const imageScenarioJobs = scenarioJobClientFactory(dependencies.client.ai, { slotId: 'image' });
  const imageGenerate = dependencies.imageGenerate ?? runRuntimeImageGenerate;
  const speechSynthesize = dependencies.speechSynthesize ?? runRuntimeSpeechSynthesize;

  return Object.freeze({
    image: async (input) => {
      const geometry = await resolveImageGeometryForSlot(
        dependencies.client,
        input.aspectRatio,
        dependencies.signal,
      );
      const result = await imageGenerate({
        runtime: { ai: imageScenarioJobs },
        signal: dependencies.signal,
        abortReason: 'studio-connection-ended',
        appId: STUDIO_RUNTIME_APP_ID,
        prompt: input.prompt,
        ...(input.count !== undefined ? { count: input.count } : {}),
        ...(geometry.aspectRatio ? { aspectRatio: geometry.aspectRatio } : {}),
        ...(geometry.size ? { size: geometry.size } : {}),
        scenarioId: input.surfaceId,
        surfaceId: input.surfaceId,
      });
      dependencies.signal?.throwIfAborted();
      return projectImageResult(result, dependencies.client);
    },
    voice: async (input) => {
      const voiceScenarioJobs = scenarioJobClientFactory(dependencies.client.ai, input.expectedRevision
        ? { selection: { slotId: 'voice', expectedRevision: input.expectedRevision } }
        : { slotId: 'voice' });
      const result = await speechSynthesize({
        runtime: { ai: voiceScenarioJobs },
        signal: dependencies.signal,
        abortReason: 'studio-connection-ended',
        appId: STUDIO_RUNTIME_APP_ID,
        text: input.text,
        voiceRef: { kind: 'preset_voice_id', presetVoiceId: input.presetVoiceId },
        scenarioId: input.surfaceId,
        surfaceId: input.surfaceId,
      });
      dependencies.signal?.throwIfAborted();
      return projectSpeechResult(result, dependencies.client);
    },
  });
}

export async function runStudioImageCandidate(scope: StudioScope,
  input: StudioImageCandidatePreview,
): Promise<StudioMediaCandidateExecutionResult> {
  const result = await createStudioMediaCandidateRunners({ client: getStudioClient(scope), signal: scope.signal }).image(input);
  scope.signal.throwIfAborted();
  return result;
}

export async function runStudioVoiceCandidate(scope: StudioScope,
  input: StudioVoiceCandidatePreview,
): Promise<StudioMediaCandidateExecutionResult> {
  const result = await createStudioMediaCandidateRunners({ client: getStudioClient(scope), signal: scope.signal }).voice(input);
  scope.signal.throwIfAborted();
  return result;
}

async function projectImageResult(
  result: RuntimeImageGenerateResult,
  client: StudioAIConsumptionClient,
): Promise<StudioMediaCandidateExecutionResult> {
  if (!result.ok) return projectFailure(result);
  try {
    const artifacts = await Promise.all(result.output.artifacts.map((artifact) => (
      projectArtifact(artifact, client, 'image/')
    )));
    if (artifacts.length === 0 || artifacts.every((artifact) => !artifact.previewUrl && !artifact.publicUri)) {
      return {
        ok: false,
        failure: 'runtime-output-malformed',
        message: 'Runtime image.generate returned no readable artifact.',
      };
    }
    return {
      ok: true,
      jobId: result.output.jobId,
      artifacts,
      ...(result.trace?.traceId ? { traceId: result.trace.traceId } : {}),
    };
  } catch (error) {
    return projectThrownFailure(error);
  }
}

async function projectSpeechResult(
  result: RuntimeSpeechSynthesizeResult,
  client: StudioAIConsumptionClient,
): Promise<StudioMediaCandidateExecutionResult> {
  if (!result.ok) return projectFailure(result);
  try {
    const artifacts = await Promise.all(result.output.artifacts.map((artifact) => (
      projectArtifact(artifact, client, 'audio/')
    )));
    if (artifacts.length === 0 || artifacts.every((artifact) => !artifact.artifactId)) {
      return {
        ok: false,
        failure: 'runtime-output-malformed',
        message: 'Runtime audio.synthesize returned no readable artifact.',
      };
    }
    return {
      ok: true,
      jobId: result.output.jobId,
      artifacts,
      ...(result.trace?.traceId ? { traceId: result.trace.traceId } : {}),
    };
  } catch (error) {
    return projectThrownFailure(error);
  }
}

export async function readStudioMediaArtifactPreview(scope: StudioScope, artifactId: string, expectedMimePrefix: 'image/' | 'audio/'): Promise<string | undefined> {
  const artifact = await projectArtifact({ artifactId, mimeType: '' }, getStudioClient(scope), expectedMimePrefix);
  scope.signal.throwIfAborted();
  return artifact.previewUrl;
}

async function projectArtifact(
  artifact: {
    readonly artifactId?: string;
    readonly mimeType: string;
    readonly uri?: string;
    readonly previewUrl?: string;
    readonly sizeBytes?: number;
  },
  client: StudioAIConsumptionClient,
  expectedMimePrefix: 'image/' | 'audio/',
): Promise<StudioMediaCandidateArtifact> {
  const artifactId = artifact.artifactId?.trim() || '';
  const publicUri = normalizeHttpUrl(artifact.uri);
  let mimeType = artifact.mimeType.trim();
  let previewUrl = normalizePreviewUrl(artifact.previewUrl);
  let sizeBytes = artifact.sizeBytes;

  if (!previewUrl && artifactId) {
    const read = await client.ai.artifacts.read(artifactId);
    mimeType = read.mimeType.trim();
    sizeBytes = read.sizeBytes;
    if (!mimeType.startsWith(expectedMimePrefix) || read.bytes.byteLength === 0) {
      throw Object.assign(new Error(`Runtime artifact ${artifactId} is not a readable ${expectedMimePrefix} candidate.`), {
        reasonCode: 'SDK_LOCAL_APP_PROJECTION_INVALID',
      });
    }
    previewUrl = bytesToDataUrl(read.bytes, mimeType);
  }

  if (mimeType && !mimeType.startsWith(expectedMimePrefix)) {
    throw Object.assign(new Error(`Runtime artifact MIME type must start with ${expectedMimePrefix}.`), {
      reasonCode: 'SDK_LOCAL_APP_PROJECTION_INVALID',
    });
  }

  return {
    ...(artifactId ? { artifactId } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(publicUri ? { publicUri } : {}),
    ...(previewUrl ? { previewUrl } : {}),
    ...(sizeBytes !== undefined && sizeBytes >= 0 ? { sizeBytes: String(sizeBytes) } : {}),
  };
}

function projectFailure(
  result: Extract<RuntimeImageGenerateResult | RuntimeSpeechSynthesizeResult, { ok: false }>,
): StudioMediaCandidateExecutionResult {
  return {
    ok: false,
    failure: classifyFailure(result.error, result.reason),
    message: result.message,
  };
}

function projectThrownFailure(error: unknown): StudioMediaCandidateExecutionResult {
  return {
    ok: false,
    failure: classifyFailure(error),
    message: error instanceof Error ? error.message : 'Runtime media candidate projection failed.',
  };
}

function classifyFailure(error: unknown, runnerReason = ''): StudioMediaCandidateFailure {
  const reasonCode = errorReasonCode(error);
  if (runnerReason === 'input-invalid' || [
    'INVALID_PAYLOAD',
    'AI_INPUT_INVALID',
    'AI_MEDIA_OPTION_UNSUPPORTED',
    'AI_MEDIA_SPEC_INVALID',
    'SDK_AI_INPUT_INVALID',
  ].includes(reasonCode)) {
    return 'runtime-payload-invalid';
  }
  if ([
    'AI_CONFIG_NOT_FOUND',
    'AI_CONFIG_INVALID',
    'AI_LOCAL_CONFIGURATION_NOT_CONFIGURED',
    'AI_LOCAL_SELECTION_NOT_FOUND',
    'AI_LOCAL_CAPABILITY_MISMATCH',
    'AI_LOADOUT_NOT_FOUND',
    'AI_LOADOUT_DRIVER_UNAVAILABLE',
    'AI_LOADOUT_MODEL_ASSET_NOT_FOUND',
    'AI_LOADOUT_MODEL_ASSET_CONTENT_MISMATCH',
    'AI_LOADOUT_MODEL_CONTRACT_FAILED',
    'AI_LOADOUT_NOT_CONFIGURED',
    'AI_MODEL_NOT_READY',
    'AI_ROUTE_UNSUPPORTED',
  ].includes(reasonCode)) {
    return 'runtime-route-unbound';
  }
  if ([
    'AUTH_CONTEXT_MISSING',
    'PRINCIPAL_UNAUTHORIZED',
    'SESSION_EXPIRED',
    'APP_TOKEN_EXPIRED',
    'APP_TOKEN_REVOKED',
    'LOCAL_APP_OPERATION_UNAVAILABLE',
    'LOCAL_APP_OWNER_UNAVAILABLE',
    'LOCAL_APP_SNAPSHOT_UNAVAILABLE',
  ].includes(reasonCode) || runnerReason === 'principal-unauthorized') {
    return 'runtime-capability-unavailable';
  }
  if ([
    'RENDERER_STANDARD_SHELL_HOST_UNAVAILABLE',
    'SDK_LOCAL_APP_BRIDGE_UNAVAILABLE',
    'SDK_RUNTIME_METHOD_UNAVAILABLE',
    'RUNTIME_SERVICE_UNAVAILABLE',
  ].includes(reasonCode) || runnerReason === 'sdk-method-unavailable') {
    return 'runtime-transport-unavailable';
  }
  if (reasonCode === 'RENDERER_STANDARD_SHELL_RESULT_INVALID'
    || reasonCode === 'SDK_RUNTIME_RESPONSE_DECODE_FAILED'
    || reasonCode === 'SDK_LOCAL_APP_PROJECTION_INVALID') {
    return 'runtime-output-malformed';
  }
  return 'runtime-call-failed';
}

function errorReasonCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const record = error as Record<string, unknown>;
  const value = typeof record.reasonCode === 'string'
    ? record.reasonCode
    : typeof record.code === 'string'
      ? record.code
      : '';
  return value.trim().toUpperCase().replaceAll('-', '_');
}

function normalizeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function normalizePreviewUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    return ['http:', 'https:', 'data:', 'blob:'].includes(url.protocol) ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}
