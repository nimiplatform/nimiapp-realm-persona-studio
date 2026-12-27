import type { NimiLocalAppPersonaCharacterProfileInput } from '@nimiplatform/sdk/app';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import type { StudioSelection } from '../portfolio/studio-identity.js';
import { characterWritingFromDeclaration, characterWritingIssues } from '../portfolio/persona-character-authoring.js';
import { validOwnerVersion } from '../portfolio/portfolio-settings-client.js';
import { personaStorageKey } from '../../app-shell/persona-storage-key.js';

export const roles = ['avatar', 'profileCover', 'portrait', 'referenceImage', 'voiceSample'] as const;
export type Role = typeof roles[number];
export type Audience = 'private' | 'unlisted' | 'public';
export type StudioFile = { key: string; imported?: boolean; role: Role; selection: StudioSelection; sizeBytes: number; blob: Blob };
export type Access = 'PUBLIC' | 'SIGNED';
export type MediaReceipt = {
  resourceId: string; role: Role; deliveryAccess: Access; sha256: string; ready: boolean;
  publicationGeneration: number | null;
  deliveryState: string; uploadState: string; expiresAt: string; failureCode: string;
  revocationNotBefore: string; putConfirmed: boolean; sizeBytes: number; mediaType: string;
};
export function delivered(receipt?: MediaReceipt): receipt is MediaReceipt & { publicationGeneration: number; ready: true } {
  return !!receipt && receipt.ready && receipt.deliveryState === 'READY' && typeof receipt.publicationGeneration === 'number'
    && Number.isInteger(receipt.publicationGeneration) && receipt.publicationGeneration >= 1 && receipt.publicationGeneration <= 2147483647;
}

export type LiveCheck = {
  personaCharacterId: string; contentRevision: number; contentHash: string; sourceHash: string; worldId: string;
  coverageStatus: string; validityStatus: string;
  publicMediaIssues: readonly { refId: string; path: string; code: string }[];
  discoveryBlockers: readonly string[]; packetBlockers: readonly string[];
};
export type Official = { refId: string; role: Role | null; receipt?: MediaReceipt };
export type Plan = {
  audience: Audience;
  bodyDescription: string;
  tone: string;
  cadence: string;
  selected: string[];
  remove: string[];
};
export type Revision = {
  id: string; worldId: string; revision: number; contentHash: string; sourceHash: string; visibility: string;
};
export type Review = {
  persona: OwnerPersonaCharacter;
  worldName: string; worldVisibility: string;
  files: StudioFile[]; official: Official[];
  live?: LiveCheck;
  missing: Role[];
  service: 'available' | 'unsupported' | 'offline' | 'stale';
};
export type PublicationDraft = {
  schema: 'studio.publication/v1'; savedAt: string; source: Revision;
  fingerprint: Record<string, string>; plan: Plan;
};
export type PublicationProblem = 'unsupported' | 'changed' | 'invalid' | 'notReady' | 'unavailable' |
  'invalidReceipt' | 'processing' | 'conflict' | 'storage' | 'interrupted' | 'verify' | 'permission' |
  'expired' | 'uncertain' | 'world' | 'rights' | 'unconfirmed' | 'access' | 'failed' | 'obsolete' | 'notFound' | 'accessChanged' | 'accountChanged' | 'fileSize' | 'fileFormat' | 'fileUnreadable';
export class PublicationError extends Error {
  constructor(readonly problem: PublicationProblem) { super(problem); }
}
export function revision(p: OwnerPersonaCharacter): Revision {
  return { id: p.id, worldId: p.worldId, revision: p.contentRevision, contentHash: p.contentHash,
    sourceHash: p.sourceHash, visibility: p.visibility };
}
export function sameSource(v: Revision, p: OwnerPersonaCharacter) {
  return validOwnerVersion(v.contentHash, v.revision) && v.id === p.id && v.worldId === p.worldId && v.revision === p.contentRevision &&
    v.contentHash === p.contentHash && v.sourceHash === p.sourceHash && v.visibility === p.visibility;
}
export function roleOf(ref: { kind: string; purpose?: string }) {
  const value = ref.kind === 'image' || ref.kind === 'audio' ? ref.purpose : ref.kind;
  return roles.find(role => role === (value === 'cover' ? 'profileCover' : value)) ?? null;
}
export function writingReady(p: OwnerPersonaCharacter) {
  return p.visibility !== 'system' && p.validity.status === 'valid' && !p.validity.issues.length
    && !characterWritingIssues(characterWritingFromDeclaration(p.lorebookDeclaration)).length;
}
export function planFrom(review: Review): Plan {
  const { persona: p, files, official } = review;
  return {
    audience: p.visibility === 'system' ? 'private' : p.visibility,
    bodyDescription: p.profile.identity.bodyDescription ?? '',
    tone: p.profile.interactionProfile.tone ?? '', cadence: p.profile.interactionProfile.cadence ?? '',
    selected: files.filter((file, index) => (file.role === 'referenceImage' || files.findIndex(f => f.role === file.role) === index)
      && !official.some(ref => ref.role === file.role &&
        (file.role !== 'referenceImage' || ref.receipt?.sha256 === file.selection.sha256))).map(file => file.key),
    remove: [],
  };
}

export function samePlan(a: Plan, b: Plan): boolean {
  const ordered = (items: string[]) => JSON.stringify([...items].sort());
  return a.audience === b.audience && a.bodyDescription === b.bodyDescription && a.tone === b.tone
    && a.cadence === b.cadence && ordered(a.selected) === ordered(b.selected) && ordered(a.remove) === ordered(b.remove);
}

export function chooseEditionFile(review: Review, plan: Plan, file: StudioFile, selected: boolean) {
  const kept = plan.selected.filter(key => key !== file.key && (!selected || file.role === 'referenceImage'
    || !review.files.some(other => other.key === key && other.role === file.role)));
  return { ...plan, selected: selected ? [...kept, file.key] : kept };
}

export function chosenFiles(review: Review, plan: Plan) {
  return review.files.filter(file => plan.selected.includes(file.key));
}

export function retainedRefs(review: Review, plan: Plan) {
  const replace = chosenFiles(review, plan).map(file => file.role);
  return review.official.filter(ref => !plan.remove.includes(ref.refId) &&
    (!ref.role || ref.role === 'referenceImage' || !replace.includes(ref.role)));
}

export function assertPlan(review: Review, plan: Plan) {
  if (!validOwnerVersion(review.persona.contentHash, review.persona.contentRevision) || !writingReady(review.persona) || !['private', 'unlisted', 'public'].includes(plan.audience)
    || [plan.bodyDescription, plan.tone, plan.cadence].some(s => typeof s !== 'string' || s.length > 2048)
    || new Set(plan.selected).size !== plan.selected.length || new Set(plan.remove).size !== plan.remove.length
    || plan.selected.some(key => !review.files.some(f => f.key === key))
    || plan.remove.some(id => !review.official.some(r => r.refId === id))) {
    throw new PublicationError('invalid');
  }
  const files = chosenFiles(review, plan);
  for (const role of roles) {
    if (role !== 'referenceImage' && files.filter(f => f.role === role).length > 1) throw new PublicationError('invalid');
  }
}

export async function fingerprint(persona: OwnerPersonaCharacter, files: StudioFile[]) {
  const { profile, lorebookDeclaration: writing } = persona;
  const parts = {
    identity: [profile.presentation.displayName, profile.identity, profile.narrative],
    voice: [profile.interactionProfile.tone, profile.interactionProfile.cadence],
    greeting: profile.interactionProfile.greeting ?? '',
    character: writing, bindings: [profile.presentation.avatarResourceRef, profile.presentation.profileCoverResourceRef, profile.assets.resourceRefs],
    ...Object.fromEntries(roles.map(role => [role, files.filter(file => file.role === role)
      .map(file => [file.key, file.selection.sha256, file.selection.mime, file.selection.voiceChoice?.voiceId, file.selection.voiceChoice?.modelKey])])),
  };
  return Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([key, value]) =>
    [key, await personaStorageKey(JSON.stringify(value ?? null))] as const)));
}

export async function differences(review: Review, draft: PublicationDraft) {
  const fresh = await fingerprint(review.persona, review.files);
  const changed = Object.keys(fresh).filter(key => fresh[key] !== draft.fingerprint[key]);
  if (draft.source.worldId !== review.persona.worldId) changed.push('world');
  if (draft.source.visibility !== review.persona.visibility) changed.push('visibility');
  if (!changed.length && !sameSource(draft.source, review.persona)) changed.push('version');
  return changed;
}

export function validateAudience(review: Review, audience: Audience) {
  if (audience === 'private') return;
  if (review.service !== 'available' || !review.live) throw new PublicationError(review.service === 'unsupported' ? 'unsupported' : 'unavailable');
  if (review.live.discoveryBlockers.includes('source_withdrawn')) throw new PublicationError('permission');
  if (audience === 'public' && !review.worldVisibility) throw new PublicationError('world');
}

function compareIds(a: { refId: string }, b: { refId: string }) {
  const encoder = new TextEncoder();
  const x = encoder.encode(a.refId.normalize('NFC')), y = encoder.encode(b.refId.normalize('NFC'));
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

// Merge one reviewed edition into the latest complete owner input. Never
// construct a replacement from the presentation card or a partial DTO.
export function mergePublication(profile: NimiLocalAppPersonaCharacterProfileInput, review: Review, plan: Plan,
  receipts: ReadonlyMap<string, MediaReceipt>): NimiLocalAppPersonaCharacterProfileInput {
  assertPlan(review, plan);
  const identity = { ...profile.identity };
  const interactionProfile = { ...profile.interactionProfile };
  const presentation = { ...profile.presentation };
  if (plan.bodyDescription.trim()) identity.bodyDescription = plan.bodyDescription.trim();
  else delete identity.bodyDescription;
  if (plan.tone.trim()) interactionProfile.tone = plan.tone.trim(); else delete interactionProfile.tone;
  if (plan.cadence.trim()) interactionProfile.cadence = plan.cadence.trim(); else delete interactionProfile.cadence;
  const keep = new Set(retainedRefs(review, plan).map(ref => ref.refId));
  const refs = profile.assets.resourceRefs.filter(r => keep.has(r.refId));
  if (presentation.avatarResourceRef && !keep.has(presentation.avatarResourceRef)) delete presentation.avatarResourceRef;
  if (presentation.profileCoverResourceRef && !keep.has(presentation.profileCoverResourceRef)) delete presentation.profileCoverResourceRef;
  for (const file of chosenFiles(review, plan)) {
    const r = receipts.get(file.key);
    if (!delivered(r) || r.role !== file.role || r.sha256 !== file.selection.sha256
      || r.sizeBytes !== file.sizeBytes || r.mediaType !== file.selection.mime || !r.resourceId
      || plan.audience === 'public' && r.deliveryAccess !== 'PUBLIC') throw new PublicationError('notReady');
    refs.push({ refId: r.resourceId, kind: file.role });
    if (file.role === 'avatar') presentation.avatarResourceRef = r.resourceId;
    if (file.role === 'profileCover') presentation.profileCoverResourceRef = r.resourceId;
  }
  if (new Set(refs.map(r => r.refId.normalize('NFC'))).size !== refs.length) throw new PublicationError('invalid');
  return { ...profile, identity, presentation, interactionProfile, assets: { ...profile.assets, resourceRefs: refs.sort(compareIds) } };
}
