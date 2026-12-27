import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { personaStorageKey } from '../../app-shell/persona-storage-key.js';
import type { StudioScope } from '../../app-shell/studio-scope.js';
import { selectionAssetPath, type IdentityRole, type StudioSelection } from '../portfolio/studio-identity.js';
import { reviewedMedia } from './reviewed-media.js';
import { castingReadiness, type RoleReview } from './role-review.js';

export const ROLE_INTEGRATION = 'nimi.realm-persona-studio.casting.v1';
export const READ_ROLE = 'persona.review';
export const COPY_MEDIA = 'persona.copyMedia';
type Registration = Parameters<NimiAppIntegrationProvider['registerProvider']>[0];
const text = { type: 'string', maxLength: 16384 };
const lines = { type: 'array', items: text, maxItems: 6 };
const digest = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const roleName = { enum: ['portrait', 'cover', 'voice'] };
function record(properties: Record<string, unknown>) {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
}
const fileFields = {
  sha256: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
  mediaType: { type: 'string', maxLength: 128 },
  sizeBytes: { type: 'integer', minimum: 1, maximum: 32 * 1024 * 1024 },
};
const roleSchema = record({
  schema: { const: ROLE_INTEGRATION }, key: digest, version: digest, revision: { type: 'integer', minimum: 0 },
  name: text, summary: text, greeting: text, identity: text, behavior: lines, speaking: lines, boundaries: lines,
  portrait: record(fileFields),
  cover: { anyOf: [record(fileFields), { type: 'null' }] },
  voice: { anyOf: [record({ ...fileFields, name: text, model: text, modelFingerprint: digest, voiceId: text }), { type: 'null' }] },
});

export const castingRegistration: Registration = {
  integrationId: ROLE_INTEGRATION,
  displayName: '角色工坊 · Realm Persona Studio',
  skill: '',
  operations: [
    {
      name: READ_ROLE, displayName: '查看选定角色 · Review role', effect: 'read',
      description: 'Read the one role currently offered by its owner, including dialogue direction and selected media details.',
      inputSchemaJson: JSON.stringify(record({})), outputSchemaJson: JSON.stringify(roleSchema),
      supportsCancel: false, retryPolicy: 'none',
    },
    {
      name: COPY_MEDIA, displayName: '接收选定素材 · Receive media', effect: 'write',
      description: 'Copy the reviewed portrait, cover or voice sample into the receiving app on this Nimi PC.',
      inputSchemaJson: JSON.stringify(record({ version: digest, role: roleName })),
      outputSchemaJson: JSON.stringify(record({ version: digest, role: roleName })),
      supportsCancel: false, retryPolicy: 'none',
      files: { minInputs: 0, maxInputs: 0, inputMediaType: '', outputMediaType: '*/*' },
    },
  ],
};

async function fileFor(scope: StudioScope, selection: StudioSelection) {
  const { content, mime } = await reviewedMedia(scope, selection);
  if (content.length > fileFields.sizeBytes.maximum) throw new Error('File too large for handoff');
  return {
    relativePath: await selectionAssetPath(selection),
    source: { sha256: selection.sha256, mediaType: mime, sizeBytes: content.length },
  };
}

// @nimi-authority: rule.realm-persona-studio.scope.role-handoff
// The media endpoints stay on the provider side. The receiver sees only
// verified file metadata and a fingerprint for matching its own speech model.
export async function prepareRoleEdition(scope: StudioScope, review: RoleReview) {
  const { persona, selections: { portrait, cover, voice } } = review;
  const writing = persona.lorebookDeclaration;
  if (!writing || !portrait || castingReadiness(persona) !== 'ready') throw new Error('Role incomplete');
  const files: Partial<Record<IdentityRole, Awaited<ReturnType<typeof fileFor>>>> = {};
  files.portrait = await fileFor(scope, portrait);
  if (cover) files.cover = await fileFor(scope, cover);
  if (voice) files.voice = await fileFor(scope, voice);
  const choice = voice?.voiceChoice;
  const role = {
    schema: ROLE_INTEGRATION,
    key: await personaStorageKey(persona.id),
    revision: persona.contentRevision,
    name: persona.profile.presentation.displayName,
    summary: persona.profile.identity.summary,
    greeting: persona.profile.interactionProfile.greeting ?? '',
    identity: writing.identity, behavior: writing.behavior, speaking: writing.speaking, boundaries: writing.immutableBoundaries,
    portrait: files.portrait.source,
    cover: files.cover?.source ?? null,
    voice: choice && files.voice ? {
      ...files.voice.source, name: choice.name, voiceId: choice.voiceId,
      model: choice.model, modelFingerprint: await personaStorageKey(choice.modelKey),
    } : null,
  };
  const version = await personaStorageKey(JSON.stringify(role));
  scope.signal.throwIfAborted();
  return { role: { ...role, version }, files };
}
export type RoleEdition = Awaited<ReturnType<typeof prepareRoleEdition>>;
