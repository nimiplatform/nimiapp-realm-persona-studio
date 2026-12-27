import { type StudioScope } from '@renderer/app-shell/studio-scope.js';
import type {
  NimiLocalAppPersonaCharacter,
  NimiLocalAppPersonaCharacterFailureReason,
  NimiLocalAppPersonaCharacterProfileInput,
  NimiLocalAppPersonaCharacterReplaceInput,
  NimiLocalAppPersonaCharacterVisibility,
  NimiLocalAppPersonaCharacterWritableVisibility,
} from '@nimiplatform/sdk/app';
import { getStudioClient } from '@renderer/app-shell/studio-platform.js';
import {
  isStudioTextRouteUnboundError,
  runStudioTextCandidate,
  runValidatedStudioTextCandidate,
  StudioTextCandidateValidationError,
  type StudioTextCandidatePrompt,
  type StudioTextCandidateRunner,
} from './studio-text-candidate.js';
import {
  personaCharacterFailureReason,
  type OwnerPortfolioPersonaDetail,
  type SettingField,
} from './portfolio-data.js';
import {
  OWNER_SETTINGS_SAVE_SOURCE,
  SETTINGS_AI_PROPOSAL_SOURCE,
  buildRealmOwnerPersonaSettingsUpdateInput,
  buildRuntimeOwnerSettingsProposalPrompt,
  normalizeRuntimeOwnerSettingsProposal,
  type OwnerPersonaSettingsProposalContext,
  type OwnerPersonaSettingsDraft,
  type OwnerPersonaSettingsSnapshot,
  type OwnerPersonaSettingsUpdateInput,
  type RuntimeOwnerSettingsProposal,
} from './setting-proposal.js';

type RealmPersonaCharacterDto = NimiLocalAppPersonaCharacter;

export type RealmPersonaVisibilitySettings = {
  visibility: NimiLocalAppPersonaCharacterVisibility;
  persona: RealmPersonaCharacterDto;
};
type RealmPersonaVisibilityUpdateInput = { visibility: NimiLocalAppPersonaCharacterWritableVisibility };
export type RealmOwnerPersonaSettings = OwnerPersonaSettingsSnapshot & {
  id: string;
  contentHash: string;
  homeWorldId: string;
  visibility: RealmPersonaCharacterDto['visibility'];
  origin: RealmPersonaCharacterDto['origin'];
  profile: RealmPersonaCharacterDto['profile'];
  persona: RealmPersonaCharacterDto;
};
type RealmOwnerPersonaSettingsUpdateInput = NimiLocalAppPersonaCharacterReplaceInput & {
  readonly baseContentRevision: number;
};
export const REALM_PERSONA_VISIBILITY_SOURCE = 'Nimi App Access realm.personaCharacter.replace';
export const PERSONA_VISIBILITY_VALUES = ['private', 'unlisted', 'public'] as const;

export type PersonaVisibilityValue = typeof PERSONA_VISIBILITY_VALUES[number];
export type PersonaVisibilityDraft = { visibility: string };

export type RealmPersonaVisibilityUpdateResult =
  | {
    ok: true;
    source: typeof REALM_PERSONA_VISIBILITY_SOURCE;
    lifecycleTruth: false;
    submitted: RealmPersonaVisibilityUpdateInput;
    settings: RealmPersonaVisibilitySettings;
  }
  | {
    ok: false;
    source: typeof REALM_PERSONA_VISIBILITY_SOURCE;
    lifecycleTruth: false;
    failure: NimiLocalAppPersonaCharacterFailureReason;
    message: string;
    submitted: RealmPersonaVisibilityUpdateInput | null;
    draft: PersonaVisibilityDraft;
  };

export type RealmOwnerPersonaSettingsUpdateResult =
  | {
    ok: true;
    source: typeof OWNER_SETTINGS_SAVE_SOURCE;
    truthWrite: true;
    submitted: RealmOwnerPersonaSettingsUpdateInput;
    settings: RealmOwnerPersonaSettings;
  }
  | {
    ok: false;
    source: typeof OWNER_SETTINGS_SAVE_SOURCE;
    truthWrite: false;
    failure: NimiLocalAppPersonaCharacterFailureReason;
    message: string;
    submitted: RealmOwnerPersonaSettingsUpdateInput | null;
    draft: OwnerPersonaSettingsDraft;
  };

export type RuntimeOwnerSettingsProposalResult =
  | {
    ok: true;
    source: typeof SETTINGS_AI_PROPOSAL_SOURCE;
    candidate: true;
    truthWrite: false;
    proposal: RuntimeOwnerSettingsProposal;
    submitted: StudioTextCandidatePrompt;
    runtime: {
      traceId?: string;
      finishReason?: string;
    };
  }
  | {
    ok: false;
    source: typeof SETTINGS_AI_PROPOSAL_SOURCE;
    candidate: false;
    truthWrite: false;
    failure:
      | 'runtime-settings-proposal-payload-invalid'
      | 'runtime-route-unbound'
      | 'runtime-settings-proposal-failed'
      | 'runtime-settings-proposal-invalid-output';
    message: string;
    submitted: StudioTextCandidatePrompt | null;
  };

function proposalContextText(field: SettingField): string | null {
  if (field.status === 'available') {
    return field.value;
  }
  return null;
}

// @nimi-authority: rule.realm-persona-studio.setting.r012
export function buildPortfolioSettingsProposalContext(persona: OwnerPortfolioPersonaDetail): OwnerPersonaSettingsProposalContext {
  return {
    ownerScope: persona.ownerScope,
    displayName: proposalContextText(persona.displayName),
    handle: proposalContextText(persona.handle),
    worldId: persona.homeWorldId,
    worldName: proposalContextText(persona.world),
  };
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function writeRecordSection(
  core: Record<string, unknown>,
  key: string,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...core,
    [key]: {
      ...readRecord(core[key]),
      ...patch,
    },
  };
}

export function readPersonaVisibility(persona: RealmPersonaCharacterDto): RealmPersonaVisibilitySettings {
  return { visibility: persona.visibility, persona };
}

export function readPersonaSettings(persona: RealmPersonaCharacterDto): RealmOwnerPersonaSettings {
  const profile = persona.profile;
  return {
    id: persona.id,
    contentHash: persona.contentHash,
    homeWorldId: persona.worldId,
    visibility: persona.visibility,
    origin: persona.origin,
    profile,
    persona,
    displayName: profile.presentation.displayName || profile.identity.name || null,
    description: profile.identity.summary || profile.presentation.profileLine || null,
    greeting: profile.interactionProfile.greeting ?? null,
    handle: profile.identity.handle ?? null,
    lorebookDeclaration: persona.lorebookDeclaration,
  };
}

export function mergeOwnerSettingsProfile(
  profile: NimiLocalAppPersonaCharacterProfileInput,
  patch: OwnerPersonaSettingsUpdateInput,
): NimiLocalAppPersonaCharacterProfileInput {
  let next: Record<string, unknown> = { ...profile };

  if (Object.prototype.hasOwnProperty.call(patch, 'displayName') && patch.displayName) {
    next = writeRecordSection(next, 'identity', { name: patch.displayName });
    next = writeRecordSection(next, 'presentation', { displayName: patch.displayName });
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'description')) {
    if (patch.description) {
      next = writeRecordSection(next, 'identity', { summary: patch.description });
      next = writeRecordSection(next, 'presentation', { profileLine: patch.description });
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'greeting')) {
    if (patch.greeting === null) {
      const { greeting: _greeting, ...interactionProfile } = readRecord(next.interactionProfile);
      next = { ...next, interactionProfile };
    } else {
      next = writeRecordSection(next, 'interactionProfile', { greeting: patch.greeting });
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'handle')) {
    if (patch.handle === null) {
      const { handle: _handle, ...identity } = readRecord(next.identity);
      next = { ...next, identity };
    } else {
      next = writeRecordSection(next, 'identity', { handle: patch.handle });
    }
  }

  return next as NimiLocalAppPersonaCharacterProfileInput;
}

export function validOwnerVersion(hash: string, revision: number) {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && Number.isSafeInteger(revision) && revision >= 0;
}

export function ownerConditions(persona: RealmPersonaCharacterDto) {
  if (!validOwnerVersion(persona.contentHash, persona.contentRevision)) {
    throw Object.assign(new Error('Review the current owner version first.'), { reasonCode: 'content-conflict' });
  }
  return { baseContentHash: persona.contentHash, baseContentRevision: persona.contentRevision };
}

export function sameOwnerVersion(latest: RealmPersonaCharacterDto, expected: RealmPersonaCharacterDto) {
  return validOwnerVersion(expected.contentHash, expected.contentRevision) && latest.id === expected.id && latest.worldId === expected.worldId && latest.contentHash === expected.contentHash &&
    latest.contentRevision === expected.contentRevision && latest.sourceHash === expected.sourceHash && latest.visibility === expected.visibility;
}

export function buildPersonaCharacterReplaceInput(
  current: RealmOwnerPersonaSettings,
  profile: NimiLocalAppPersonaCharacterProfileInput,
  visibility: NimiLocalAppPersonaCharacterWritableVisibility,
  reviewedWorldId?: string,
  declaration = current.persona.lorebookDeclaration,
): RealmOwnerPersonaSettingsUpdateInput {
  if (!declaration) {
    throw new Error('Character lorebook declaration is required before replace.');
  }
  if (current.persona.id !== current.id || current.persona.contentHash !== current.contentHash) {
    throw Object.assign(new Error('Review the current owner version first.'), { reasonCode: 'content-conflict' });
  }
  return {
    personaCharacterId: current.persona.id,
    ...ownerConditions(current.persona),
    worldId: reviewedWorldId || current.homeWorldId,
    visibility,
    origin: current.origin,
    lorebookDeclaration: declaration,
    profile,
  };
}

// The older SDK rejects baseContentRevision locally as an unknown field.
// Never drop that condition or retry a full replacement on the old contract.
export async function replaceReviewedEdition(
  client: ReturnType<typeof getStudioClient>['realm']['personaCharacter'],
  input: RealmOwnerPersonaSettingsUpdateInput,
) {
  try {
    return await client.replace(input);
  } catch (error) {
    if (!('getReadiness' in client) && personaCharacterFailureReason(error) === 'invalid-input') {
      throw Object.assign(new Error('Update the app to save a versioned edition.'), { reasonCode: 'capability-unavailable' });
    }
    throw error;
  }
}

function isPersonaVisibilityValue(value: string): value is PersonaVisibilityValue {
  return PERSONA_VISIBILITY_VALUES.includes(value as PersonaVisibilityValue);
}

export function createPersonaVisibilityDraft(settings: RealmPersonaVisibilitySettings): PersonaVisibilityDraft {
  return { visibility: settings.visibility };
}

export function buildRealmUpdateVisibilityInput(
  draft: PersonaVisibilityDraft,
  current: RealmPersonaVisibilitySettings,
): { input: RealmPersonaVisibilityUpdateInput | null; errors: string[] } {
  if (current.visibility === 'system') {
    return { input: null, errors: ['system visibility is read-only'] };
  }
  if (!isPersonaVisibilityValue(draft.visibility)) {
    return { input: null, errors: ['visibility must be private, unlisted, or public'] };
  }
  if (draft.visibility === current.visibility) {
    return { input: null, errors: ['visibility settings have no reviewed changes'] };
  }
  return { input: { visibility: draft.visibility }, errors: [] };
}
export async function getPersonaVisibilitySettings(scope: StudioScope,
  personaId: string,
): Promise<RealmPersonaVisibilitySettings> {
  const persona = await getStudioClient(scope).realm.personaCharacter.getOwned(personaId);
  return readPersonaVisibility(persona);
}

export async function getOwnerPersonaSettings(scope: StudioScope,
  personaId: string,
): Promise<RealmOwnerPersonaSettings> {
  const persona = await getStudioClient(scope).realm.personaCharacter.getOwned(personaId);
  return readPersonaSettings(persona);
}

export async function getPortfolioPersonaSettings(scope: StudioScope,
  persona: OwnerPortfolioPersonaDetail,
): Promise<RealmOwnerPersonaSettings> {
  return getOwnerPersonaSettings(scope, persona.id);
}

export async function updateReviewedPersonaVisibility(scope: StudioScope,
  personaId: string,
  draft: PersonaVisibilityDraft,
  current: RealmPersonaVisibilitySettings,
): Promise<RealmPersonaVisibilityUpdateResult> {
  const built = buildRealmUpdateVisibilityInput(draft, current);
  if (!built.input || current.persona.id !== personaId) {
    return {
      ok: false,
      source: REALM_PERSONA_VISIBILITY_SOURCE,
      lifecycleTruth: false,
      failure: 'invalid-input',
      message: 'invalid-input',
      submitted: null,
      draft,
    };
  }
  try {
    const client = getStudioClient(scope).realm.personaCharacter;
    const latest = await client.getOwned(personaId);
    if (!sameOwnerVersion(latest, current.persona)) {
      return { ok: false, source: REALM_PERSONA_VISIBILITY_SOURCE, lifecycleTruth: false,
        failure: 'content-conflict', message: 'content-conflict', submitted: built.input, draft };
    }
    const profile = client.toProfileInput(latest.profile);
    const submitted = buildPersonaCharacterReplaceInput(readPersonaSettings(latest), profile, built.input.visibility);
    scope.signal.throwIfAborted();
    const replaced = await replaceReviewedEdition(client, submitted);
    scope.signal.throwIfAborted();
    return {
      ok: true,
      source: REALM_PERSONA_VISIBILITY_SOURCE,
      lifecycleTruth: false,
      submitted: built.input,
      settings: readPersonaVisibility(replaced),
    };
  } catch (error) {
    const reason = personaCharacterFailureReason(error);
    return {
      ok: false,
      source: REALM_PERSONA_VISIBILITY_SOURCE,
      lifecycleTruth: false,
      failure: reason,
      message: reason,
      submitted: built.input,
      draft,
    };
  }
}

export async function proposeReviewedOwnerPersonaSettings(scope: StudioScope,
  personaId: string,
  draft: OwnerPersonaSettingsDraft,
  current: RealmOwnerPersonaSettings,
  runner: StudioTextCandidateRunner = runStudioTextCandidate.bind(null, scope),
  personaContext?: OwnerPersonaSettingsProposalContext,
  locale?: 'zh' | 'en',
): Promise<RuntimeOwnerSettingsProposalResult> {
  if (current.id !== personaId || current.persona.id !== personaId) {
    return {
      ok: false,
      source: SETTINGS_AI_PROPOSAL_SOURCE,
      candidate: false,
      truthWrite: false,
      failure: 'runtime-settings-proposal-payload-invalid',
      message: 'PersonaCharacter settings context identity mismatch.',
      submitted: null,
    };
  }
  const built = buildRuntimeOwnerSettingsProposalPrompt({
    personaId,
    draft,
    current,
    ...(personaContext ? { personaContext } : {}),
    ...(locale ? { locale } : {}),
  });
  if (!built.ok) {
    return {
      ok: false,
      source: SETTINGS_AI_PROPOSAL_SOURCE,
      candidate: false,
      truthWrite: false,
      failure: 'runtime-settings-proposal-payload-invalid',
      message: built.errors.join('; ') || 'Runtime settings proposal payload invalid.',
      submitted: null,
    };
  }

  try {
    const { output, value: proposal } = await runValidatedStudioTextCandidate(scope,
      built.payload, (text) => normalizeRuntimeOwnerSettingsProposal(text, draft), runner,
    );
    return {
      ok: true,
      source: SETTINGS_AI_PROPOSAL_SOURCE,
      candidate: true,
      truthWrite: false,
      proposal,
      submitted: output.submitted,
      runtime: {
        ...(output.traceId ? { traceId: output.traceId } : {}),
        ...(output.finishReason ? { finishReason: output.finishReason } : {}),
      },
    };
  } catch (error) {
    if (error instanceof StudioTextCandidateValidationError) {
      return {
        ok: false, source: SETTINGS_AI_PROPOSAL_SOURCE, candidate: false, truthWrite: false,
        failure: 'runtime-settings-proposal-invalid-output',
        message: error.message,
        submitted: error.output.submitted,
      };
    }
    const message = error instanceof Error ? error.message : 'runtime transport call failed.';
    return {
      ok: false, source: SETTINGS_AI_PROPOSAL_SOURCE, candidate: false, truthWrite: false,
      failure: isStudioTextRouteUnboundError(error) ? 'runtime-route-unbound' : 'runtime-settings-proposal-failed',
      message: `Nimi App Access ai.scenario.execute failed: ${message}`,
      submitted: null,
    };
  }
}

export async function proposeReviewedPortfolioPersonaSettings(scope: StudioScope,
  persona: OwnerPortfolioPersonaDetail,
  draft: OwnerPersonaSettingsDraft,
  current: RealmOwnerPersonaSettings,
  runner?: StudioTextCandidateRunner,
  locale?: 'zh' | 'en',
): Promise<RuntimeOwnerSettingsProposalResult> {
  return proposeReviewedOwnerPersonaSettings(scope,
    persona.id,
    draft,
    current,
    runner,
    buildPortfolioSettingsProposalContext(persona),
    locale,
  );
}
export async function updateReviewedOwnerPersonaSettings(scope: StudioScope,
  personaId: string,
  draft: OwnerPersonaSettingsDraft,
  current: RealmOwnerPersonaSettings,
): Promise<RealmOwnerPersonaSettingsUpdateResult> {
  const built = buildRealmOwnerPersonaSettingsUpdateInput(draft, current);
  if (!built.ok || current.visibility === 'system' || current.id !== personaId || current.persona.id !== personaId) {
    return {
      ok: false,
      source: OWNER_SETTINGS_SAVE_SOURCE,
      truthWrite: false,
      failure: 'invalid-input',
      message: 'invalid-input',
      submitted: null,
      draft,
    };
  }
  let submitted: RealmOwnerPersonaSettingsUpdateInput | null = null;
  try {
    const client = getStudioClient(scope).realm.personaCharacter;
    const latest = await client.getOwned(personaId);
    if (latest.contentHash !== current.contentHash || !sameOwnerVersion(latest, current.persona)) {
      return { ok: false, source: OWNER_SETTINGS_SAVE_SOURCE, truthWrite: false,
        failure: 'content-conflict', message: 'content-conflict', submitted: null, draft };
    }
    const profileInput = client.toProfileInput(latest.profile);
    const profile = mergeOwnerSettingsProfile(profileInput, built.preview.submitted);
    submitted = buildPersonaCharacterReplaceInput(
      readPersonaSettings(latest),
      profile,
      current.visibility,
      built.preview.submitted.worldId,
      built.preview.submitted.lorebookDeclaration ?? latest.lorebookDeclaration,
    );
    scope.signal.throwIfAborted();
    const replaced = await replaceReviewedEdition(client, submitted);
    scope.signal.throwIfAborted();
    return {
      ok: true,
      source: OWNER_SETTINGS_SAVE_SOURCE,
      truthWrite: true,
      submitted,
      settings: readPersonaSettings(replaced),
    };
  } catch (error) {
    const reason = personaCharacterFailureReason(error);
    return {
      ok: false,
      source: OWNER_SETTINGS_SAVE_SOURCE,
      truthWrite: false,
      failure: reason,
      message: reason,
      submitted,
      draft,
    };
  }
}

// @nimi-authority: rule.realm-persona-studio.setting.r009
export async function updateReviewedPortfolioPersonaSettings(scope: StudioScope,
  persona: OwnerPortfolioPersonaDetail,
  draft: OwnerPersonaSettingsDraft,
  current: RealmOwnerPersonaSettings,
): Promise<RealmOwnerPersonaSettingsUpdateResult> {
  return updateReviewedOwnerPersonaSettings(scope, persona.id, draft, current);
}
