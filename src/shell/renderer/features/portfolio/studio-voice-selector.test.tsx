import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { StudioScopeProvider, type StudioScope } from '../../app-shell/studio-scope.js';
import { ensureStudioI18nInitialized } from '../../i18n/studio-i18n.js';
import { StudioModelRecovery } from './studio-model-recovery.js';
import { StudioVoiceSelector, useStudioVoicePresets } from './studio-voice-selector.js';

it('refreshes the current voice list only when the speech model changes', async () => {
  const listOptions = vi.fn()
    .mockResolvedValueOnce({ kind: 'preset-voices', options: [{ voiceId: 'first' }] })
    .mockResolvedValueOnce({ kind: 'preset-voices', options: [{ voiceId: 'second' }] });
  const scope = {
    client: { aiConfig: { listOptions } },
    signal: new AbortController().signal,
    viewKey: 'portfolio',
  } as unknown as StudioScope;
  const { result, unmount } = renderHook(useStudioVoicePresets, {
    wrapper: ({ children }: { children: ReactNode }) => <StudioScopeProvider scope={scope}>{children}</StudioScopeProvider>,
  });
  const change = (slotId: string) => act(() => {
    document.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId } }));
  });
  await waitFor(() => expect(result.current.voices[0]?.voiceId).toBe('first'));
  change('image');
  expect(result.current.voices[0]?.voiceId).toBe('first');
  change('voice');
  expect(result.current.voices).toEqual([]);
  await waitFor(() => expect(result.current.voices[0]?.voiceId).toBe('second'));
  expect(listOptions).toHaveBeenCalledTimes(2);
  expect(listOptions).toHaveBeenLastCalledWith({ kind: 'preset-voices', slotId: 'voice' });
  unmount();
});

it('links each recovery to its own slot and keeps the audition script while refreshing presets', async () => {
  await ensureStudioI18nInitialized().changeLanguage('en');
  const listOptions = vi.fn()
    .mockResolvedValueOnce({ kind: 'preset-voices', options: [] })
    .mockResolvedValueOnce({ kind: 'preset-voices', options: [{ voiceId: 'new', name: 'New voice' }] });
  const scope = {
    client: { aiConfig: { listOptions } }, signal: new AbortController().signal, viewKey: 'workspace',
  } as unknown as StudioScope;
  const shell = Object.assign(document.createElement('nimi-shell'), { openCenter: vi.fn() });
  document.body.append(shell);
  const select = vi.fn();
  function Audition() {
    const catalogue = useStudioVoicePresets();
    return <>
      <textarea aria-label="Script" />
      <StudioModelRecovery slotId="main" />
      <StudioModelRecovery slotId="image" />
      <StudioVoiceSelector catalogue={catalogue} value="" onChange={select} />
    </>;
  }
  try {
    render(<StudioScopeProvider scope={scope}><Audition /></StudioScopeProvider>);
    const script = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(script, { target: { value: 'My unfinished script' } });
    for (const name of ['Choose text model', 'Choose image model', 'Choose speech model']) {
      fireEvent.click(await screen.findByRole('button', { name }));
    }
    expect(shell.openCenter.mock.calls).toEqual(['main', 'image', 'voice'].map(slotId => [{ section: 'models', slotId }]));
    act(() => { shell.dispatchEvent(new CustomEvent('nimi:slot-change', { bubbles: true, detail: { slotId: 'voice' } })); });
    await waitFor(() => expect(listOptions).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Choose speech model' })).toBeNull();
    expect(script.value).toBe('My unfinished script');
    expect(select).not.toHaveBeenCalled();
  } finally {
    shell.remove();
  }
});
