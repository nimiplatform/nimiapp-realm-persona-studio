import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStudioTestScope, deferred, StudioTestProviders } from '../../../../test/studio-scope.js';
import { ensureStudioI18nInitialized } from '../../i18n/studio-i18n.js';
import { openingPrompt, proposeOpenings } from './opening-lines.js';
import { OpeningWorkshop } from './opening-workshop.js';

const { voice } = vi.hoisted(() => ({ voice: vi.fn() }));
vi.mock('../portfolio/studio-media-candidate.js', () => ({ runStudioVoiceCandidate: voice }));
const context = {
  name: 'Mira', identity: 'A bookseller', introduction: 'Night shift', greeting: 'One more page?',
  behavior: 'Be patient', speaking: 'Briefly', boundaries: 'Respect privacy',
};
const pair = { direct: 'Join me?', detail: 'This page smells of salt.' };
function output(value: unknown, finishReason = 'stop') {
  return { output: { type: 'text-generate', items: [{ type: 'text', text: JSON.stringify(value) }], finishReason }, traceId: 'test' };
}
function setup() {
  const execute = vi.fn().mockResolvedValue(output(pair));
  const listOptions = vi.fn().mockResolvedValue({ kind: 'preset-voices', options: [] });
  const config = { record: { revision: '7' }, effectiveSelections: [{ state: 'ready', capabilityContract: 'audio.synthesize',
    resource: { oneofKind: 'cloud', cloud: { target: { target: { provider: 'test', wireDialect: 'tts', modelId: 'voice' } } } } }] };
  const get = vi.fn().mockResolvedValue(config);
  const scope = createStudioTestScope({ ai: { scenario: { execute } }, aiConfig: { listOptions, get } });
  const onAdopt = vi.fn();
  const view = (greeting: string) => <StudioTestProviders scope={scope}>
    <OpeningWorkshop context={{ ...context, greeting }} onAdopt={onAdopt} />
  </StudioTestProviders>;
  const { rerender } = render(view(context.greeting));
  return { scope, execute, config, listOptions, onAdopt, change: (value: string) => rerender(view(value)) };
}
const button = (name: string) => screen.getByRole('button', { name });
beforeEach(async () => { await ensureStudioI18nInitialized().changeLanguage('en'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('only sends visible writing on request, then waits for the owner to choose a line', async () => {
  const { execute, onAdopt, listOptions } = setup();
  fireEvent.click(button('Try a scene'));
  fireEvent.click(button('A small surprise'));
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(button('Draft two lines with AI'));
  await screen.findByText(pair.detail);
  expect(execute).toHaveBeenCalledOnce();
  expect(listOptions).not.toHaveBeenCalled();
  expect(execute.mock.calls[0]![1].selection.slotId).toBe('main');
  expect(JSON.parse(execute.mock.calls[0]![0].messages[1].text)).toEqual({ ...context, scene: expect.stringMatching(/catches/) });
  expect(onAdopt).not.toHaveBeenCalled();
  fireEvent.click(button('Use Observation'));
  expect(onAdopt).toHaveBeenCalledWith(pair.detail);
  expect(screen.queryByText(pair.direct)).toBeNull();
});

it('does not let a late proposal replace a newer line', async () => {
  const { execute, onAdopt, change } = setup();
  const request = deferred<ReturnType<typeof output>>();
  execute.mockReturnValueOnce(request.promise);
  fireEvent.click(button('Try a scene'));
  fireEvent.click(button('Draft two lines with AI'));
  change('I just wrote this.');
  await act(async () => request.resolve(output(pair)));
  expect(screen.queryByText(pair.direct)).toBeNull();
  expect(screen.getByText(/writing has changed/)).toBeTruthy();
  expect(onAdopt).not.toHaveBeenCalled();
});

it.each([
  ['invalid', { ...pair, model: 'unrequested' }, 'stop', 2],
  ['invalid', { ...pair, direct: pair.detail }, 'stop', 2],
  ['invalid', { ...pair, detail: 'a'.repeat(181) }, 'stop', 2],
  ['invalid', { ...pair, detail: context.greeting }, 'stop', 2],
  ['truncated', pair, 'length', 1],
  ['filtered', pair, 'content-filter', 1],
] as const)('rejects %s output and bounds correction attempts', async (failure, value, reason, attempts) => {
  const { scope, execute } = setup();
  execute.mockResolvedValue(output(value, reason));
  expect(await proposeOpenings(scope, openingPrompt(context, 'First meeting', 'en'), context.greeting)).toEqual({ ok: false, failure });
  expect(execute).toHaveBeenCalledTimes(attempts);
});

it('keeps voice optional and requests a current catalogue only after opening the audition', async () => {
  const { listOptions, execute, onAdopt } = setup();
  expect(listOptions).not.toHaveBeenCalled();
  fireEvent.click(button('Hear this line'));
  await screen.findByText(/No voices are available/);
  expect(screen.queryByRole('combobox', { name: 'Voice' })).toBeNull();
  expect(screen.queryByText('Loading...')).toBeNull();
  expect(listOptions).toHaveBeenCalledWith({ kind: 'preset-voices', slotId: 'voice' });
  expect((button('Generate voice sample') as HTMLButtonElement).disabled).toBe(true);
  expect(voice).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(onAdopt).not.toHaveBeenCalled();
});

it('shows route unavailability without replaying a request', async () => {
  const { execute } = setup();
  execute.mockRejectedValue({ reasonCode: 'AI_CONFIG_NOT_FOUND' });
  fireEvent.click(button('Try a scene'));
  fireEvent.click(button('Draft two lines with AI'));
  await waitFor(() => expect(screen.getByText(/No model was available/)).toBeTruthy());
  expect(execute).toHaveBeenCalledOnce();
});

it('synthesizes only the explicitly selected preset and retires playback when the text changes', async ({ onTestFinished }) => {
  // Radix scrolls the active option into view. jsdom has no layout engine.
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  onTestFinished(() => { HTMLElement.prototype.scrollIntoView = original; });
  const { listOptions, config, execute, change } = setup();
  listOptions.mockResolvedValue({ kind: 'preset-voices', options: [{ voiceId: 'quiet', name: 'Quiet' }] });
  voice.mockResolvedValue({ ok: true, artifacts: [{ artifactId: 'voice-1', previewUrl: 'blob:sample' }] });
  fireEvent.click(button('Hear this line'));
  const selection = await screen.findByRole('combobox', { name: 'Voice' });
  await waitFor(() => expect(selection.hasAttribute('disabled')).toBe(false));
  expect((button('Generate voice sample') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(selection, { key: 'Enter' });
  const option = await screen.findByRole('option', { name: 'Quiet' });
  fireEvent.click(option);
  expect(voice).not.toHaveBeenCalled();
  fireEvent.click(button('Generate voice sample'));
  await waitFor(() => expect(document.querySelector('audio')?.getAttribute('src')).toBe('blob:sample'));
  expect(voice).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ text: context.greeting, presetVoiceId: 'quiet', expectedRevision: '7' }));
  expect(execute).not.toHaveBeenCalled();
  change('A new opening');
  expect(document.querySelector('audio')).toBeNull();
  config.record.revision = '8';
  fireEvent.click(button('Generate voice sample'));
  await screen.findByText(/No speech was generated/);
  expect(voice).toHaveBeenCalledOnce();
});

it('keeps both alternatives and the original available until an independent edit makes them stale', async () => {
  const { onAdopt, change } = setup();
  fireEvent.click(button('Try a scene'));
  fireEvent.click(button('Draft two lines with AI'));
  await screen.findByText(pair.detail);
  fireEvent.click(button('Use Invitation'));
  change(pair.direct);
  expect(screen.getByText(pair.detail)).toBeTruthy();
  fireEvent.click(button('Use Observation'));
  change(pair.detail);
  fireEvent.click(button('Restore original line'));
  change(context.greeting);
  expect(onAdopt.mock.calls.map(([text]) => text)).toEqual([pair.direct, pair.detail, context.greeting]);
  expect(screen.getByText('In your draft')).toBeTruthy();
  change('An independent change.');
  expect(screen.queryByText(pair.direct)).toBeNull();
  expect(screen.queryByText(pair.detail)).toBeNull();
  expect(screen.queryByText('Restore original line')).toBeNull();
});
