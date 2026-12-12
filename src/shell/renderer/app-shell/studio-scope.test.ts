import { expect, it, vi } from 'vitest';
import { getStudioClient } from './studio-platform.js';
import { getStudioProtectedJsonStorage } from './studio-storage.js';
import type { StudioScope } from './studio-scope.js';
import { runStudioTextCandidate } from '../features/portfolio/studio-text-candidate.js';
import { createStudioTestScope, deferred } from '../../../test/studio-scope.js';

function scoped(client: unknown) {
  const controller = new AbortController();
  return { controller, scope: { ...createStudioTestScope(client), signal: controller.signal } };
}
it('a closed scope rejects late JSON results and queued writes without changing clients', async () => {
  const read = deferred<{ value: unknown; sizeBytes: number }>();
  const writeA = vi.fn(), writeB = vi.fn(async () => ({ value: {}, sizeBytes: 2 }));
  const a = scoped({ storage: { readJson: () => read.promise, writeJson: writeA } });
  const b = scoped({ storage: { writeJson: writeB } });
  const ownerA = getStudioProtectedJsonStorage(a.scope), ownerB = getStudioProtectedJsonStorage(b.scope);
  const pending = ownerA.readJson('draft.json'); a.controller.abort(); read.resolve({ value: { private: 'A' }, sizeBytes: 15 });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await expect(ownerA.writeJson('draft.json', {})).rejects.toMatchObject({ name: 'AbortError' });
  await ownerB.writeJson('draft.json', { current: 'B' });
  expect(writeA).not.toHaveBeenCalled(); expect(writeB).toHaveBeenCalledWith('draft.json', { current: 'B' });
  expect(() => getStudioClient(a.scope)).toThrow();
});
it('a late AI candidate cannot be returned after the App connection ends', async () => {
  const result = deferred<unknown>();
  const a = scoped({ ai: { scenario: { execute: () => result.promise } } });
  const pending = runStudioTextCandidate(a.scope, { surfaceId: 'unit', systemText: 'fixture', userText: 'fixture', params: {} });
  a.controller.abort();
  result.resolve({ output: { type: 'text-generate', items: [{ type: 'text', text: 'Late private candidate' }], finishReason: 'stop' }, traceId: 'fixture' });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});
it('cached protected JSON storage follows a sessionScope across reconnect to scopeB with zero calls to dead scopeA', async () => {
  const writeA = vi.fn(async () => ({ value: {}, sizeBytes: 2 }));
  const readA = vi.fn(async () => ({ value: { from: 'A' }, sizeBytes: 12 }));
  const removeA = vi.fn(async () => undefined);
  const writeB = vi.fn(async () => ({ value: {}, sizeBytes: 2 }));
  const readB = vi.fn(async () => ({ value: { from: 'B' }, sizeBytes: 12 }));
  const removeB = vi.fn(async () => undefined);
  const scopeA = scoped({ storage: { readJson: readA, writeJson: writeA, removeJson: removeA } });
  const scopeB = scoped({ storage: { readJson: readB, writeJson: writeB, removeJson: removeB } });
  let live = scopeA.scope;
  const sessionScope: StudioScope = {
    get client() { return live.client; },
    get features() { return live.features; },
    get signal() { return live.signal; },
    viewKey: 'view-1',
  };

  // Obtain cached wrapper while connected to scopeA.
  const storage = getStudioProtectedJsonStorage(sessionScope);

  // Disconnect scopeA and reconnect to scopeB.
  scopeA.controller.abort();
  live = scopeB.scope;

  await storage.writeJson('draft.json', { saved: 'after-reconnect' });
  const readResult = await storage.readJson('draft.json');
  await storage.removeJson('draft.json');

  expect(writeA).not.toHaveBeenCalled();
  expect(readA).not.toHaveBeenCalled();
  expect(removeA).not.toHaveBeenCalled();
  expect(writeB).toHaveBeenCalledWith('draft.json', { saved: 'after-reconnect' });
  expect(readB).toHaveBeenCalledWith('draft.json');
  expect(readResult).toEqual({ value: { from: 'B' }, sizeBytes: 12 });
  expect(removeB).toHaveBeenCalledWith('draft.json');
});
