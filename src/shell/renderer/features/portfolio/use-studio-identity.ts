import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStudioConnected, useStudioScope } from '../../app-shell/studio-scope.js';
import { readBoundDisplay } from '../persona-publication/publication-client.js';
import { clearStudioMedia, readSelection, readSelectionMedia, selectStudioMedia, type IdentityRole } from './studio-identity.js';

export const STUDIO_VOICE_CHANGED = 'rps:voice-choice-changed';
const identityKey = (personaId: string, role: IdentityRole) => ['studio-identity', personaId, role] as const;

export function useStudioMedia(personaId: string, role: IdentityRole, usage: 'selection' | 'display' = 'selection') {
  const scope = useStudioScope();
  const connected = useStudioConnected();
  const query = useQuery({
    queryKey: identityKey(personaId, role),
    enabled: connected && Boolean(personaId),
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      const selection = await readSelection(scope, personaId, role);
      if (!selection) return null;
      return { selection, media: await readSelectionMedia(scope, selection) };
    },
  });
  // A bound local original can illustrate the owner's work. It must never
  // become a voice choice, an AI input or implicit consent to cast in Stage.
  const useBound = usage === 'display' && connected && !!personaId && query.isSuccess && !query.data;
  const originals = useQuery({
    queryKey: ['studio-bound-originals', personaId],
    enabled: useBound,
    queryFn: () => readBoundDisplay(scope, personaId),
    retry: false,
    staleTime: 30_000,
  });
  const bound = useBound && !originals.isError ? originals.data?.[role] : undefined;
  const blob = query.data?.media ?? bound;
  const [current, setCurrent] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) { setCurrent(undefined); return; }
    const url = URL.createObjectURL(blob);
    setCurrent({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return {
    url: current && current.blob === blob ? current.url : null,
    selection: query.data?.selection,
    boundOriginal: !!bound,
    loading: query.isPending || (useBound && originals.isPending),
    unavailable: query.isError,
    reload: query.refetch,
  };
}

export function useChooseStudioMedia(personaId: string) {
  const scope = useStudioScope();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ role, historyId }: { role: IdentityRole; historyId?: string }) => {
      if (historyId) return selectStudioMedia(scope, personaId, role, historyId);
      await clearStudioMedia(scope, personaId, role);
      return null;
    },
    onSuccess: (value, { role }) => {
      if (scope.signal.aborted) return;
      queryClient.setQueryData(identityKey(personaId, role), value);
      if (role === 'voice') document.dispatchEvent(new CustomEvent(STUDIO_VOICE_CHANGED, { detail: personaId }));
    },
  });
}
