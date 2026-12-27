import { getLocalIntegrationProvider, type NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import type { StudioScope } from '../../app-shell/studio-scope.js';
import type { IdentityRole } from '../portfolio/studio-identity.js';
import { castingRegistration, COPY_MEDIA, READ_ROLE, ROLE_INTEGRATION, type RoleEdition } from './role-edition.js';
import { readRoleReview, sameRoleReview, type RoleReview } from './role-review.js';

type Call = Awaited<ReturnType<NimiAppIntegrationProvider['pollProvider']>>['calls'][number];
type Completion = Parameters<NimiAppIntegrationProvider['completeProvider']>[0];
export type CastingStatus =
  | { state: 'waiting' }
  | { state: 'request'; answer: (allow: boolean) => void }
  | { state: 'read' | 'checked'; app: string }
  | { state: 'copied'; app: string; role: IdentityRole }
  | { state: 'changed' | 'failed' | 'stopped' | 'stopFailed' };

function action(call: Call, edition: RoleEdition, reader: string) {
  // Home checks both standing grants. Its display label is only a filter,
  // never identity. The owner confirms one opaque registered subject for
  // this offer. Legacy grants to other consumers cannot read even the JSON.
  if (!['Stage', 'nimi.stage'].includes(call.consumerDisplayName) || !call.consumerRef ||
      (reader && call.consumerRef !== reader) || call.inputAssets?.length || call.afterSnapshot !== undefined) return null;
  let input;
  try { input = JSON.parse(call.inputJson); }
  catch { return null; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (call.operation === READ_ROLE && !Object.keys(input).length) return 'review';
  const role = input.role;
  if (call.operation !== COPY_MEDIA || input.version !== edition.role.version || Object.keys(input).length !== 2 ||
      call.consumerRef !== reader || (role !== 'portrait' && role !== 'cover' && role !== 'voice')) return null;
  return edition.files[role as IdentityRole] ? role as IdentityRole : null;
}

// The same Host can survive navigation. Serialize registration and cleanup so
// a late close from one review cannot unregister a newer one on that Host.
const lifecycle = new WeakMap<StudioScope, Promise<void>>();
function serialize<T>(scope: StudioScope, work: () => Promise<T>) {
  const result = (lifecycle.get(scope) ?? Promise.resolve()).then(work);
  lifecycle.set(scope, result.then(() => {}, () => {}));
  return result;
}

// @nimi-authority: rule.realm-persona-studio.scope.role-handoff
export function offerRole(scope: StudioScope, reviewed: RoleReview, edition: RoleEdition,
  report: (status: CastingStatus) => void) {
  const carrier = getLocalIntegrationProvider(scope.client);
  if (!carrier) throw new Error('Local provider unavailable');
  const provider = carrier;
  let closed = false;
  let targetRef = '';
  let cleanup: Promise<boolean> | undefined;
  let reader = '';
  let respond: ((allow: boolean) => void) | undefined;
  const active = () => !closed && !scope.signal.aborted;
  const current = async () => sameRoleReview(reviewed, await readRoleReview(scope, reviewed.persona.id));

  function stop(state: 'stopped' | 'changed' | 'failed' = 'stopped') {
    if (cleanup) return cleanup;
    closed = true;
    reader = '';
    respond?.(false);
    scope.signal.removeEventListener('abort', onAbort);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onAbort);
    cleanup = serialize(scope, async () => {
      if (targetRef && !scope.signal.aborted) {
        try {
          const result = await provider.unregisterProvider({ targetRef });
          if (!result.removed) throw new Error('Provider removal unconfirmed');
        } catch {
          if (!scope.signal.aborted) report({ state: 'stopFailed' });
          return false;
        }
      }
      if (!scope.signal.aborted) report({ state });
      return true;
    });
    return cleanup;
  }

  function onAbort() { void stop(); }

  function confirmRecipient() {
    return new Promise<boolean>(resolve => {
      function answer(allow: boolean) {
        if (respond !== answer) return;
        clearTimeout(timeout);
        respond = undefined;
        resolve(allow);
      }
      respond = answer;
      const timeout = setTimeout(() => answer(false), 35_000);
      report({ state: 'request', answer });
    });
  }

  async function serve(call: Call) {
    const command = call.targetRef === targetRef ? action(call, edition, reader) : null;
    const request: Completion = { callId: call.callId, errorCode: '', resultJson: '' };
    if (!command) {
      await provider.completeProvider({ ...request, errorCode: 'ROLE_NOT_OFFERED' });
      return;
    }
    if (command === 'review' && !reader) {
      const accepted = await confirmRecipient();
      if (!active()) return;
      if (!accepted) {
        await provider.completeProvider({ ...request, errorCode: 'ROLE_NOT_OFFERED' });
        if (active()) report({ state: 'waiting' });
        return;
      }
    }
    if (!await current()) { await stop('changed'); return; }
    if (!active()) return;
    const response = await provider.completeProvider(command === 'review'
      ? { ...request, resultJson: JSON.stringify(edition.role) }
      : { ...request, output: edition.files[command], resultJson: JSON.stringify({ version: edition.role.version, role: command }) });
    if (!active()) return;
    if (!response.accepted) {
      if (!reader) report({ state: 'waiting' });
      return;
    }
    if (command === 'review') {
      report({ state: reader === call.consumerRef ? 'checked' : 'read', app: call.consumerDisplayName });
      reader = call.consumerRef;
    } else {
      report({ state: 'copied', app: call.consumerDisplayName, role: command });
    }
  }

  async function start() {
    if (!active()) return;
    if (!await current()) { await stop('changed'); return; }
    await serialize(scope, async () => {
      if (!active()) return;
      const target = await provider.registerProvider(castingRegistration);
      targetRef = target.targetRef;
      if (target.kind !== 'app' || target.integrationId !== ROLE_INTEGRATION || !targetRef || !target.available) {
        throw new Error('Provider registration unavailable');
      }
    });
    if (!active()) return;
    report({ state: 'waiting' });
    while (active()) {
      const { calls, canceledCallIds } = await provider.pollProvider({ waitMs: 10_000 });
      for (const call of calls) {
        if (!active()) return;
        if (!canceledCallIds.includes(call.callId)) await serve(call);
      }
    }
  }
  scope.signal.throwIfAborted();
  scope.signal.addEventListener('abort', onAbort, { once: true });
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onAbort, { once: true });
  void start().catch(() => stop('failed'));
  return { stop: () => stop() };
}
