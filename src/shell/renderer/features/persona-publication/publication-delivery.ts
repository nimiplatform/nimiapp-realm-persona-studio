import type { StudioScope } from '../../app-shell/studio-scope.js';
import { getLiveCheck, inspectFile, transferStatus, type Desk } from './publication-client.js';
import { PublicationError, type MediaReceipt } from './publication-model.js';
import { localOriginal } from './publication-files.js';

export function awaitingDelivery(r?: MediaReceipt) {
  if (!r || r.ready || ['FAILED', 'CANCELED', 'PREPARED'].includes(r.uploadState) ||
      ['REVOKED', 'FAILED', 'READY'].includes(r.deliveryState)) return false;
  return ['QUEUED', 'FREEZING', 'PROCESSING'].includes(r.uploadState)
    || ['PROCESSING', 'PUBLISHING', 'REVOKING'].includes(r.deliveryState);
}

export function hasPendingDelivery(desk: Desk) {
  return desk.service === 'available' && (desk.official.some(ref => awaitingDelivery(ref.receipt))
    || !!desk.prior?.receipts.some(awaitingDelivery)
    || [...desk.states.values()].some(state => awaitingDelivery(state.receipt)));
}

// Read only known pending transfers. A queued result must never replay
// prepare, PUT, finalize, cancellation, access or the profile replacement.
export async function observeDeliveries(scope: StudioScope, desk: Desk, departed: () => boolean): Promise<Desk | undefined> {
  const updates = new Map<string, MediaReceipt>();
  let changed = false;
  async function check(before: MediaReceipt, get: () => Promise<MediaReceipt>) {
    if (departed() || updates.has(before.resourceId) || !awaitingDelivery(before)) return;
    scope.signal.throwIfAborted();
    const now = await get();
    if (now.role !== before.role || now.sha256 !== before.sha256 || now.resourceId !== before.resourceId
      || now.mediaType !== before.mediaType || now.sizeBytes !== before.sizeBytes || now.deliveryAccess !== before.deliveryAccess) {
      throw new PublicationError('changed');
    }
    updates.set(now.resourceId, now);
    if (before.deliveryState !== now.deliveryState || before.ready !== now.ready ||
        before.failureCode !== now.failureCode || before.uploadState !== now.uploadState ||
        before.revocationNotBefore !== now.revocationNotBefore) changed = true;
  }
  for (const ref of desk.official) {
    const receipt = ref.receipt;
    if (receipt) await check(receipt, () => inspectFile(scope, desk.persona, receipt));
  }
  for (const receipt of desk.prior?.receipts ?? []) {
    await check(receipt, () => inspectFile(scope, desk.persona, receipt));
  }
  for (const file of desk.files) {
    const state = desk.states.get(file.key);
    const intent = state?.intent?.value;
    if (state?.receipt && intent) await check(state.receipt, () => transferStatus(scope, desk.persona, file, intent));
  }
  if (!changed || departed()) return;
  const live = await getLiveCheck(scope, desk.persona);
  const originals = new Map(desk.originals);
  const states = new Map(desk.states);
  for (const [key, state] of states) {
    const receipt = state.receipt && updates.get(state.receipt.resourceId);
    if (receipt) states.set(key, { ...state, receipt });
  }
  const official = desk.official.map(item => {
    const receipt = updates.get(item.refId);
    return receipt ? { ...item, receipt } : item;
  });
  for (const item of official) {
    if (departed()) return;
    if (!item.receipt?.ready || !updates.has(item.refId)) continue;
    const blob = await localOriginal(scope, desk.persona.id, item.receipt);
    if (blob) originals.set(item.refId, blob);
  }
  scope.signal.throwIfAborted();
  if (departed()) return;
  const prior = desk.prior && { ...desk.prior, receipts: desk.prior.receipts.map(item => updates.get(item.resourceId) ?? item) };
  return { ...desk, live, originals, states, official, prior };
}
