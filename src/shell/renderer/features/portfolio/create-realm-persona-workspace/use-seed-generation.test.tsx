import { renderStudioHook as renderHook } from '../../../../../test/studio-scope.js';
import { ensureStudioI18nInitialized } from '../../../i18n/studio-i18n.js';
import { DescribeStage } from './describe-stage.js';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { normalizeCreateRealmPersonaDraft } from '../create-persona-draft.js';
import type { PersonaSeedGenerationResult } from '../persona-seed-generator.js';
import type { PersonaDescriptionGenerationResult } from '../persona-description-generator.js';
import { createEmptyDraft } from './draft-utils.js';
import { useDescriptionReroll, useSeedGeneration } from './use-seed-generation.js';

const generation = vi.hoisted(() => ({ seed: vi.fn(), description: vi.fn() }));
vi.mock('../persona-seed-generator.js', () => ({ generatePersonaSeedFromDescription: generation.seed }));
vi.mock('../persona-description-generator.js', () => ({ generatePersonaDescriptionCandidate: generation.description }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const draft = createEmptyDraft();
const normalizedDraft = normalizeCreateRealmPersonaDraft(draft);
const flushDraft = async () => true;

it('ignores an old seed after leaving and reopening the same draft', async () => {
  const old = deferred<PersonaSeedGenerationResult>();
  const latest = deferred<PersonaSeedGenerationResult>();
  generation.seed.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  const actions = { prepareSeedRun: vi.fn(), setStageReviewViaSeed: vi.fn(), setSeedResult: vi.fn() };
  const hook = renderHook(({ draftKey }) => useSeedGeneration({ draftKey, draft, normalizedDraft, locale: 'en', actions, flushDraft }), { initialProps: { draftKey: 'draft-a' } });
  let first!: Promise<void>;
  await act(async () => { first = hook.result.current.runSeedGeneration(); await Promise.resolve(); });
  hook.rerender({ draftKey: 'draft-b' });
  hook.rerender({ draftKey: 'draft-a' });
  let second!: Promise<void>;
  await act(async () => { second = hook.result.current.runSeedGeneration(); await Promise.resolve(); });
  const result: PersonaSeedGenerationResult = { ok: false, source: 'Nimi App Access ai.scenario.execute', failure: 'persona-seed-invalid-output', cause: { kind: 'seed-output-invalid' }, submitted: null };
  await act(async () => { old.resolve(result); await first; });
  expect(actions.setSeedResult).not.toHaveBeenCalled();
  expect(hook.result.current.isGeneratingSeed).toBe(true);
  await act(async () => { latest.resolve(result); await second; });
  expect(actions.setSeedResult).toHaveBeenCalledTimes(1);
  expect(hook.result.current.isGeneratingSeed).toBe(false);
});

it('does not replace reopened owner text with an old description reroll', async () => {
  const old = deferred<PersonaDescriptionGenerationResult>();
  generation.description.mockReturnValueOnce(old.promise);
  const updateDraft = vi.fn();
  const hook = renderHook(({ draftKey }) => useDescriptionReroll({ draftKey, normalizedDraft, locale: 'en', t: (key) => key, isGeneratingSeed: false, updateDraft, flushDraft }), { initialProps: { draftKey: 'draft-a' } });
  let request!: Promise<void>;
  await act(async () => { request = hook.result.current.runDescriptionReroll(); await Promise.resolve(); });
  hook.rerender({ draftKey: 'draft-b' });
  hook.rerender({ draftKey: 'draft-a' });
  await act(async () => {
    old.resolve({ ok: true, source: 'Nimi App Access ai.scenario.execute', description: 'Stale idea', submitted: { surfaceId: 'test', systemText: '', userText: '', params: { maxTokens: 10, temperature: 1, topP: 1 } }, runtime: {} });
    await request;
  });
  expect(updateDraft).not.toHaveBeenCalled();
});

it('waits for durable input and does not submit generation when saving fails', async () => {
  const saved = deferred<boolean>();
  const actions = { prepareSeedRun: vi.fn(), setStageReviewViaSeed: vi.fn(), setSeedResult: vi.fn() };
  const hook = renderHook(() => useSeedGeneration({ draftKey: 'draft-a', draft, normalizedDraft, locale: 'en', actions, flushDraft: () => saved.promise }));
  let request!: Promise<void>;
  act(() => { request = hook.result.current.runSeedGeneration(); });
  expect(generation.seed).not.toHaveBeenCalled();
  await act(async () => { saved.resolve(false); await request; });
  expect(generation.seed).not.toHaveBeenCalled();
  expect(actions.prepareSeedRun).not.toHaveBeenCalled();
  expect(hook.result.current.isGeneratingSeed).toBe(false);
});

it('updates a failed description reroll when main changes, preserving input until an explicit retry', async () => {
  await ensureStudioI18nInitialized().changeLanguage('en');
  const shell = Object.assign(document.createElement('nimi-shell'), { openCenter: vi.fn() });
  const retry = vi.fn();
  document.body.append(shell);
  try {
    render(<DescribeStage draft={{ ...normalizedDraft, originalDescription: 'A river pilot' }}
      isGeneratingSeed={false} seedResult={null} descriptionNeedsModel isGeneratingDescription={false}
      updateDraft={vi.fn()} onRunSeedGeneration={vi.fn()} onRunDescriptionReroll={retry} onCancel={vi.fn()} onSkipSeed={vi.fn()} />);
    const choose = () => screen.queryByRole('button', { name: 'Choose text model' });
    fireEvent.click(choose()!);
    expect(shell.openCenter).toHaveBeenCalledWith({ section: 'models', slotId: 'main' });
    const change = (slotId: string, posture: string) => act(() => {
      shell.dispatchEvent(new CustomEvent('nimi:slot-change', {
        detail: { slotId, slot: { slotId, source: posture === 'not-configured' ? 'unset' : 'local', posture } },
      }));
    });
    change('image', 'local-configured');
    expect(choose()).not.toBeNull();
    change('main', 'local-configured');
    expect(choose()).toBeNull();
    expect(screen.getByText('Model updated. You can try again.')).toBeTruthy();
    expect(screen.getByText('No model was available for this request. Your draft is unchanged.')).toBeTruthy();
    change('main', 'not-configured');
    fireEvent.click(choose()!);
    expect(shell.openCenter).toHaveBeenCalledTimes(2);
    change('main', 'local-configured');
    expect(screen.getByDisplayValue('A river pilot')).toBeTruthy();
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    shell.remove();
  }
});

it('lets an author stop and start again without a late first result unlocking the second request', async () => {
  const slow = deferred<PersonaSeedGenerationResult>();
  const newer = deferred<PersonaSeedGenerationResult>();
  generation.seed.mockReturnValueOnce(slow.promise).mockReturnValueOnce(newer.promise);
  const actions = { prepareSeedRun: vi.fn(), setStageReviewViaSeed: vi.fn(), setSeedResult: vi.fn() };
  const hook = renderHook(() => useSeedGeneration({ draftKey: 'same', draft, normalizedDraft, locale: 'zh', actions, flushDraft }));
  let first!: Promise<void>;
  await act(async () => { first = hook.result.current.runSeedGeneration(); });
  const signal = generation.seed.mock.calls[0]![0].signal;
  act(() => hook.result.current.cancelSeed());
  expect(signal.aborted).toBe(true);
  expect(hook.result.current.isGeneratingSeed).toBe(false);
  let second!: Promise<void>;
  await act(async () => { second = hook.result.current.runSeedGeneration(); });
  const failure: PersonaSeedGenerationResult = { ok: false, source: 'Nimi App Access ai.scenario.execute', failure: 'persona-seed-generate-failed', cause: { kind: 'seed-generate-failed' }, submitted: null };
  await act(async () => { slow.resolve(failure); await first; });
  expect(actions.setSeedResult).not.toHaveBeenCalled();
  expect(hook.result.current.isGeneratingSeed).toBe(true);
  await act(async () => { newer.resolve(failure); await second; });
  expect(actions.setSeedResult).toHaveBeenCalledOnce();
  expect(hook.result.current.isGeneratingSeed).toBe(false);
});
