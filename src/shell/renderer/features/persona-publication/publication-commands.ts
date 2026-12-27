import type { StudioScope } from '../../app-shell/studio-scope.js';
import { selectionAssetPath } from '../portfolio/studio-identity.js';
import { buildPersonaCharacterReplaceInput, readPersonaSettings, updateReviewedPersonaVisibility, readPersonaVisibility } from '../portfolio/portfolio-settings-client.js';
import { advanceIntent, readDraft, readIntent, startIntent, transferHistory, type Saved, type UploadIntent } from './publication-files.js';
import { type Desk, publicationFailure, getLiveCheck, inspectFile, publisher, readPublication, sourceInput, type Transfer } from './publication-client.js';
import { type Plan, type StudioFile, type Access, type MediaReceipt, revision, sameSource, differences, PublicationError,
  fingerprint, validateAudience, chosenFiles, retainedRefs, mergePublication, assertPlan, samePlan, delivered } from './publication-model.js';

export type TransferAction = 'prepare' | 'resume' | 'resend' | 'cancel' | 'restart';
export type Progress = (action: Transfer['action'] | 'verify' | 'access' | 'replace') => void;

export function expired(receipt: MediaReceipt) {
  return receipt.uploadState === 'PREPARED' && Date.parse(receipt.expiresAt) <= Date.now();
}
export function transferAction(desk: Desk, file: StudioFile): TransferAction | null {
  const state = desk.states.get(file.key);
  if (!state?.intent) return state?.error ? null : 'prepare';
  const receipt = state.receipt;
  if (!receipt) return state.intent.value.resourceId ? null : 'resume';
  if (['FAILED','CANCELED'].includes(receipt.uploadState) || expired(receipt)) return 'restart';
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

function requireLive(desk: Desk) {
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
  let saved = await readIntent(scope, file);
  if (earlier?.etag !== saved?.etag) throw new PublicationError('changed');
  if (action === 'cancel') {
    const previous = desk.states.get(file.key)?.receipt;
    if (!previous || previous.uploadState !== 'PREPARED') throw new PublicationError('changed');
  } else if (action !== transferAction(desk, file)) throw new PublicationError('changed');
  if (!saved || action === 'restart') saved = await startIntent(scope, file, saved ?? undefined);
  const common = { ...sourceInput(desk.persona), role: file.role, requestId: saved.value.requestId,
    relativePath: await selectionAssetPath(file.selection), mediaType: file.selection.mime,
    sizeBytes: file.sizeBytes, sha256: file.selection.sha256 };
  async function execute(step: Transfer['action'], intent: Saved<UploadIntent>) {
    progress(step);
    if (step !== 'status') await requireCurrentSource(scope, desk);
    const resourceId = intent.value.resourceId;
    if (step !== 'prepare' && !resourceId) throw new PublicationError('invalidReceipt');
    scope.signal.throwIfAborted();
    const receipt = await api.storeMedia(step === 'prepare' ? { ...common, action: 'prepare' }
      : { ...common, action: step, resourceId: resourceId! });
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
  let receipt = await execute(saved.value.resourceId ? 'status' : 'prepare', saved);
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
      if (error instanceof PublicationError) throw error;
      throw new PublicationError('uncertain');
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

// Changing an avatar does not revoke the old file. Only offer to restrict
// a prior upload after checking both its journal and its current owner.
export async function inspectPriorMedia(scope: StudioScope, original: Desk) {
  const desk = await requireFresh(scope, original);
  requireLive(desk);
  const active = new Set([...desk.official.map(item => item.refId),
    ...Array.from(desk.states.values(), item => item.receipt?.resourceId)]);
  const { entries, unreadable } = await transferHistory(scope, desk.persona.id);
  const receipts: MediaReceipt[] = [];
  let unverified = unreadable;
  for (const entry of entries) {
    if (active.has(entry.resourceId)) continue;
    try {
      const file = await inspectFile(scope, desk.persona, entry);
      if (file.sha256 !== entry.sha256) { unverified++; continue; }
      active.add(file.resourceId);
      // A restriction may already say SIGNED while the previous public
      // delivery is still being replaced. Keep it visible until verified.
      if (file.deliveryAccess === 'PUBLIC' || file.deliveryState === 'REVOKING' || file.deliveryState === 'PUBLISHING') receipts.push(file);
    } catch { scope.signal.throwIfAborted(); unverified++; }
  }
  await requireCurrentSource(scope, desk);
  return { receipts, unverified };
}

export async function changeReviewedAccess(scope: StudioScope, original: Desk, previous: MediaReceipt,
  access: Access, progress: Progress) {
  if (!delivered(previous)) throw new PublicationError('notReady');
  const { resourceId, role, sha256, sizeBytes, mediaType, deliveryAccess: expectedAccess, publicationGeneration: expectedPublicationGeneration } = previous;
  progress('verify');
  const desk = await requireFresh(scope, original);
  requireLive(desk);
  const seen = [...original.official.map(r => r.receipt), ...Array.from(original.states.values(), f => f.receipt)];
  const sameFile = (r: MediaReceipt) => r.resourceId === resourceId && r.role === role && r.sha256 === sha256
    && r.sizeBytes === sizeBytes && r.mediaType === mediaType;
  const matches = (r?: MediaReceipt) => delivered(r) && sameFile(r) && r.deliveryAccess === expectedAccess
    && r.publicationGeneration === expectedPublicationGeneration;
  if (!seen.some(matches)) {
    if (access !== 'SIGNED' || !original.prior?.receipts.some(matches) || desk.official.some(r => r.refId === resourceId)
      || !(await transferHistory(scope, desk.persona.id)).entries.some(item => item.resourceId === resourceId &&
        item.sha256 === sha256 && item.role === role)) throw new PublicationError('changed');
  }
  // A reread may veto the action. It must never supply a new generation
  // for a decision already made in the confirmation dialog.
  if (!matches(await inspectFile(scope, desk.persona, previous)) || expectedAccess === access) throw new PublicationError('accessChanged');
  progress('access');
  try {
    const reply = await publisher(scope).personaMedia.setAccess({ ...sourceInput(desk.persona), role, resourceId, sha256,
      expectedAccess, deliveryAccess: access, expectedPublicationGeneration, confirmed: true });
    scope.signal.throwIfAborted();
    if (!sameFile(reply) || reply.deliveryAccess !== access ||
        (reply.ready && (!delivered(reply) || reply.publicationGeneration <= expectedPublicationGeneration))) {
      throw new PublicationError('invalidReceipt');
    }
    const actual = await inspectFile(scope, desk.persona, previous);
    if (!sameFile(actual) || actual.deliveryAccess !== access ||
        (actual.ready && (!delivered(actual) || actual.publicationGeneration <= expectedPublicationGeneration))) {
      throw new PublicationError('unconfirmed');
    }
    return actual;
  } catch (error) {
    scope.signal.throwIfAborted();
    const failure = publicationFailure(error);
    if (failure.problem === 'conflict') throw new PublicationError('accessChanged');
    if (failure.problem === 'unavailable') throw new PublicationError('unconfirmed');
    throw failure;
  }
}

export function resourceBlockers(desk: Desk, plan: Plan) {
  const publicView = plan.audience === 'public';
  const issues: string[] = [];
  for (const file of chosenFiles(desk, plan)) {
    const receipt = desk.states.get(file.key)?.receipt;
    if (!delivered(receipt) || publicView && receipt.deliveryAccess !== 'PUBLIC') issues.push(file.key);
  }
  for (const ref of retainedRefs(desk, plan)) {
    const invalid = desk.live?.publicMediaIssues.some(issue => issue.refId === ref.refId &&
      (publicView || ['resource_unavailable','resource_not_ready','resource_type_mismatch','resource_purpose_invalid','resource_environment_mismatch'].includes(issue.code)));
    const unavailable = ref.role !== null && (!delivered(ref.receipt) || ref.receipt.resourceId !== ref.refId ||
      ref.receipt.role !== ref.role || (publicView && ref.receipt.deliveryAccess !== 'PUBLIC'));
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

// Emergency privacy control. Never fold an unfinished edition into a
// withdrawal or change any file permissions.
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
  return plan.audience !== p.visibility || plan.selected.length > 0 || plan.remove.length > 0
    || plan.bodyDescription.trim() !== (p.profile.identity.bodyDescription ?? '')
    || plan.tone.trim() !== (p.profile.interactionProfile.tone ?? '') || plan.cadence.trim() !== (p.profile.interactionProfile.cadence ?? '');
}

// @nimi-authority: rule.realm-persona-studio.setting.publication-review
// Make one complete owner replacement. Visibility never changes resource
// access. A successful write still needs a second, matching owner read.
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
    const final = await client.getOwned(p.id);
    if (final.id !== p.id || final.worldId !== p.worldId || final.contentRevision <= p.contentRevision ||
        final.visibility !== plan.audience || !sameSource(revision(receipt), final) ||
        stable(final.lorebookDeclaration) !== stable(p.lorebookDeclaration) ||
        stable(client.toProfileInput(final.profile)) !== stable(profile) || stable(final.origin) !== stable(p.origin)) throw new Error();
    const live = await getLiveCheck(scope, final);
    return { persona: final, live };
  } catch { throw new PublicationError('verify'); }
}
