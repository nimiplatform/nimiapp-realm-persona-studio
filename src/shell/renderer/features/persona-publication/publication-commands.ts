import type { StudioScope } from '../../app-shell/studio-scope.js';
import { selectionAssetPath } from '../portfolio/studio-identity.js';
import { buildPersonaCharacterReplaceInput, readPersonaSettings, updateReviewedPersonaVisibility, readPersonaVisibility } from '../portfolio/portfolio-settings-client.js';
import { advanceIntent, readDraft, startIntent, sameTransferVersion, type Saved, type UploadIntent } from './publication-files.js';
import { type Desk, publicationFailure, publisher, readPublication, rejectMediaReceipt, sourceInput, type Transfer } from './publication-client.js';
import { type Plan, type StudioFile, type MediaReceipt, revision, sameSource, differences, PublicationError,
  fingerprint, validateAudience, chosenFiles, retainedRefs, mergePublication, assertPlan, samePlan, delivered } from './publication-model.js';

export type TransferAction = 'prepare' | 'check' | 'resume' | 'resend' | 'cancel' | 'restart';
export type Progress = (action: Transfer['action'] | 'verify' | 'replace') => void;

export function expired(receipt: MediaReceipt) {
  return receipt.uploadState === 'PREPARED' && Date.parse(receipt.expiresAt) <= Date.now();
}
export function transferAction(desk: Desk, file: StudioFile): TransferAction | null {
  const state = desk.states.get(file.key);
  if (!state?.intent) return state?.error ? null : 'prepare';
  if (state.bound) return null;
  if (!sameTransferVersion(state.intent.value, desk.persona)) return 'restart';
  const receipt = state.receipt;
  if (!receipt) return state.intent.value.resourceId ? 'check' : 'resume';
  if (['FAILED','CANCELED'].includes(receipt.uploadState) || expired(receipt) ||
      receipt.uploadState === 'COMMITTED' && Date.parse(receipt.expiresAt) <= Date.now()) return 'restart';
  if (receipt.uploadState !== 'PREPARED') return null;
  return state.intent.value.phase === 'sending' ? 'resend' : 'resume';
}

export async function requireFresh(scope: StudioScope, desk: Desk) {
  const current = await readPublication(scope, desk.persona.id, false);
  if (!sameSource(revision(desk.persona), current.persona) || current.service === 'stale'
    || desk.worldVisibility !== current.worldVisibility
    || JSON.stringify(await fingerprint(desk.persona, desk.files)) !== JSON.stringify(await fingerprint(current.persona, current.files))) {
    throw new PublicationError('changed');
  }
  scope.signal.throwIfAborted();
  const originals = new Map<string, Blob>();
  for (const ref of current.official) {
    const previous = desk.official.find(item => item.refId === ref.refId && item.role === ref.role);
    const copy = desk.originals?.get(ref.refId);
    if (copy && ref.receipt?.ready && ref.receipt.sha256 === previous?.receipt?.sha256) originals.set(ref.refId, copy);
  }
  return { ...current, originals };
}

function requireLive(desk: Desk): asserts desk is Desk & { live: NonNullable<Desk['live']> } {
  if (desk.service !== 'available' || !desk.live) throw new PublicationError(desk.service === 'unsupported' ? 'unsupported' : 'unavailable');
}

async function requireCurrentSource(scope: StudioScope, desk: Desk) {
  const p = await publisher(scope).personaCharacter.getOwned(desk.persona.id);
  scope.signal.throwIfAborted();
  if (!sameSource(revision(desk.persona), p)) throw new PublicationError('changed');
}

// @nimi-authority: rule.realm-persona-studio.asset.private-transfer
export async function transferReviewedFile(scope: StudioScope, original: Desk, chosen: StudioFile, action: TransferAction, progress: Progress) {
  progress('verify');
  const desk = await requireFresh(scope, original);
  requireLive(desk);
  const file = desk.files.find(item => item.key === chosen.key && item.selection.sha256 === chosen.selection.sha256);
  if (!file) throw new PublicationError('changed');
  const api = publisher(scope).personaMedia;
  const earlier = original.states.get(file.key)?.intent;
  const state = desk.states.get(file.key);
  let saved = state?.intent;
  if (earlier?.etag !== saved?.etag) throw new PublicationError('changed');
  if (action === 'check') {
    if (transferAction(original, chosen) !== 'check') throw new PublicationError('changed');
    if (!state?.receipt) throw state?.error ?? new PublicationError('unconfirmed');
    return state.receipt;
  }
  if (action === 'cancel') {
    if (state?.receipt?.uploadState !== 'PREPARED') throw new PublicationError('changed');
  } else if (action !== transferAction(desk, file)) throw new PublicationError('changed');
  if (!saved || action === 'restart') saved = await startIntent(scope, desk.persona, file, saved ?? undefined);
  const common = { ...sourceInput(desk.persona), role: file.role, requestId: saved.value.requestId,
    relativePath: await selectionAssetPath(file.selection), mediaType: file.selection.mime,
    sizeBytes: file.sizeBytes, sha256: file.selection.sha256 };
  async function execute(step: Exclude<Transfer['action'], 'status'>, intent: Saved<UploadIntent>) {
    progress(step);
    await requireCurrentSource(scope, desk);
    const resourceId = intent.value.resourceId;
    if (step !== 'prepare' && !resourceId) throw new PublicationError('invalidReceipt');
    scope.signal.throwIfAborted();
    const receipt = await api.storeMedia(step === 'prepare' ? { ...common, action: 'prepare' }
      : { ...common, action: step, resourceId: resourceId! }).catch(rejectMediaReceipt);
    scope.signal.throwIfAborted();
    if (!receipt.resourceId || resourceId && resourceId !== receipt.resourceId || receipt.sha256 !== common.sha256 ||
      receipt.role !== common.role || receipt.mediaType !== common.mediaType || receipt.sizeBytes !== common.sizeBytes) {
      throw new PublicationError('invalidReceipt');
    }
    return receipt;
  }
  if (action === 'cancel') {
    const result = await execute('cancel', saved);
    if (result.uploadState !== 'CANCELED') throw new PublicationError('unconfirmed');
    await advanceIntent(scope, file, saved, 'canceled');
    return result;
  }
  let receipt = saved.value.resourceId ? state?.receipt : await execute('prepare', saved);
  if (!receipt) throw new PublicationError('unconfirmed');
  if (!saved.value.resourceId) saved = await advanceIntent(scope, file, saved, 'prepared', receipt.resourceId);
  if (receipt.uploadState !== 'PREPARED') return receipt;
  if (expired(receipt)) throw new PublicationError('expired');
  // A lost reply during the PUT cannot be interpreted as success or safe
  // automatic retry. Require a specific retransmission decision.
  if (saved.value.phase === 'sending' && action !== 'resend') throw new PublicationError('uncertain');
  if (saved.value.phase !== 'uploaded' && saved.value.phase !== 'submitted') {
    saved = await advanceIntent(scope, file, saved, 'sending');
    try { receipt = await execute('upload', saved); }
    catch (error) {
      scope.signal.throwIfAborted();
      const failure = publicationFailure(error);
      throw failure.problem === 'unavailable' ? new PublicationError('uncertain') : failure;
    }
    if (receipt.uploadState !== 'PREPARED') return receipt;
    if (!receipt.putConfirmed) throw new PublicationError('uncertain');
    saved = await advanceIntent(scope, file, saved, 'uploaded');
  }
  // If submission failed after a confirmed PUT, the only next action is
  // to finalize that same resource with the original intent.
  receipt = await execute('finalize', saved);
  await advanceIntent(scope, file, saved, 'submitted');
  return receipt;
}

export function resourceBlockers(desk: Desk, plan: Plan) {
  const publicView = plan.audience === 'public';
  const issues: string[] = [];
  for (const file of chosenFiles(desk, plan)) {
    const receipt = desk.states.get(file.key)?.receipt;
    if (!delivered(receipt) || transferAction(desk, file) === 'restart') issues.push(file.key);
  }
  for (const ref of retainedRefs(desk, plan)) {
    const invalid = desk.live?.publicMediaIssues.some(issue => issue.refId === ref.refId &&
      (publicView ? issue.code !== 'resource_not_public' : ['resource_unavailable','resource_not_ready','resource_type_mismatch','resource_purpose_invalid','resource_environment_mismatch'].includes(issue.code)));
    const unavailable = ref.role !== null && (!delivered(ref.receipt) || ref.receipt.resourceId !== ref.refId ||
      ref.receipt.role !== ref.role);
    if (invalid || unavailable) issues.push(ref.refId);
  }
  return issues;
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_, next) => {
    if (typeof next === 'string') return next.normalize('NFC').replace(/\r\n?/g, '\n');
    if (!next || typeof next !== 'object' || Array.isArray(next)) return next;
    return Object.fromEntries(Object.keys(next).sort().map(key => [key, next[key]]));
  });
}

// Withdraw the current source and its uses without submitting local edits.
export async function restrictReviewedSource(scope: StudioScope, desk: Desk, progress: Progress) {
  const p = desk.persona;
  if (p.visibility !== 'public' && p.visibility !== 'unlisted') throw new PublicationError('changed');
  progress('replace');
  const result = await updateReviewedPersonaVisibility(scope, p.id, { visibility: 'private' }, readPersonaVisibility(p));
  scope.signal.throwIfAborted();
  if (!result.ok) {
    switch (result.failure) {
      case 'content-conflict': throw new PublicationError('conflict');
      case 'invalid-input': throw new PublicationError('invalid');
      case 'access-denied': case 'owner-authority-missing': throw new PublicationError('permission');
      default: throw new PublicationError('unconfirmed');
    }
  }
  progress('verify');
  try {
    const client = scope.client.realm.personaCharacter;
    const checked = await client.getOwned(p.id);
    scope.signal.throwIfAborted();
    if (checked.id !== p.id || checked.worldId !== p.worldId || checked.visibility !== 'private'
      || checked.contentRevision <= p.contentRevision || !sameSource(revision(result.settings.persona), checked)
      || stable(client.toProfileInput(checked.profile)) !== stable(client.toProfileInput(p.profile))
      || stable(checked.lorebookDeclaration) !== stable(p.lorebookDeclaration) || stable(checked.origin) !== stable(p.origin)) {
      throw new PublicationError('verify');
    }
    return checked;
  } catch { throw new PublicationError('verify'); }
}

export function hasChanges(desk: Desk, plan: Plan) {
  const p = desk.persona;
  return plan.audience !== p.visibility || chosenFiles(desk, plan).length > 0 || plan.remove.length > 0
    || plan.bodyDescription.trim() !== (p.profile.identity.bodyDescription ?? '')
    || plan.tone.trim() !== (p.profile.interactionProfile.tone ?? '') || plan.cadence.trim() !== (p.profile.interactionProfile.cadence ?? '');
}

// @nimi-authority: rule.realm-persona-studio.setting.publication-review
// Realm applies access for the effective bindings in this owner replacement.
// A verified source version does not imply its new media have been delivered.
export async function commitReviewedPublication(scope: StudioScope, original: Desk, plan: Plan,
  expectedDraft: string, progress: Progress) {
  progress('verify');
  const desk = await requireFresh(scope, original);
  requireLive(desk);
  const p = desk.persona;
  assertPlan(desk, plan);
  const saved = await readDraft(scope, p.id);
  if (!saved || saved.etag !== expectedDraft || !samePlan(saved.value.plan, plan) ||
      (await differences(desk, saved.value)).length || !hasChanges(desk, plan)) throw new PublicationError('changed');
  validateAudience(desk, plan.audience);
  for (const ref of retainedRefs(original, plan)) {
    const actual = desk.official.find(row => row.refId === ref.refId)?.receipt;
    if (ref.receipt?.publicationGeneration !== actual?.publicationGeneration ||
      ref.receipt?.sha256 !== actual?.sha256 || ref.receipt?.deliveryAccess !== actual?.deliveryAccess) throw new PublicationError('accessChanged');
  }
  if (resourceBlockers(desk, plan).length) throw new PublicationError('notReady');
  const selected = new Map<string, MediaReceipt>();
  for (const file of chosenFiles(desk, plan)) {
    const was = original.states.get(file.key)?.receipt;
    const now = desk.states.get(file.key)?.receipt;
    if (!delivered(was) || !delivered(now) || was.publicationGeneration !== now.publicationGeneration || was.resourceId !== now.resourceId || was.deliveryAccess !== now.deliveryAccess ||
      was.sha256 !== now.sha256 || !now.ready) throw new PublicationError('changed');
    selected.set(file.key, now);
  }
  const client = publisher(scope).personaCharacter;
  const profile = mergePublication(client.toProfileInput(p.profile), desk, plan, selected);
  const input = buildPersonaCharacterReplaceInput(readPersonaSettings(p), profile, plan.audience);
  await requireCurrentSource(scope, desk);
  progress('replace');
  scope.signal.throwIfAborted();
  let receipt;
  try { receipt = await client.replace(input); }
  catch (error) {
    if (error instanceof PublicationError) throw error;
    const failure = publicationFailure(error);
    if (failure.problem === 'unavailable') throw new PublicationError('unconfirmed');
    throw failure;
  }
  progress('verify');
  try {
    scope.signal.throwIfAborted();
    const next = await readPublication(scope, p.id);
    requireLive(next);
    const final = next.persona;
    if (final.id !== p.id || final.worldId !== p.worldId || final.contentRevision <= p.contentRevision ||
        final.visibility !== plan.audience || !sameSource(revision(receipt), final) ||
        stable(final.lorebookDeclaration) !== stable(p.lorebookDeclaration) ||
        stable(client.toProfileInput(final.profile)) !== stable(profile) || stable(final.origin) !== stable(p.origin)) throw new Error();
    return next;
  } catch (error) {
    scope.signal.throwIfAborted();
    const failure = publicationFailure(error);
    throw failure.problem === 'accountChanged' ? failure : new PublicationError('verify');
  }
}
