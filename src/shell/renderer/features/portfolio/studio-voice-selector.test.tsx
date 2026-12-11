import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { StudioScopeProvider, type StudioScope } from '../../app-shell/studio-scope.js';
import { useStudioVoicePresets } from './studio-voice-selector.js';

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
