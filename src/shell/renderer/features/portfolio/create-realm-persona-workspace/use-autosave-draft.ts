import { useStudioConnected, useStudioScope } from '@renderer/app-shell/studio-scope.js';
import { useCallback, useEffect, useRef } from 'react';
import type {
  CreateRealmPersonaDraftInput,
  NormalizedCreateRealmPersonaDraft,
} from '../create-persona-draft.js';
import {
  CREATION_DRAFT_AUTOSAVE_DEBOUNCE_MS,
  dispatchCreationDraftHistoryUpdated,
  persistCreationDraft,
  type CreationDraftPersistResult,
} from '../creation-draft-store.js';
import { removeCreationDraftHistoryEntry, upsertCreationDraftHistoryEntry } from '../creation-draft-history.js';
import { initialReferenceImagePromptFromDraft } from '../persona-reference-image.js';
import { logCreateFlowFailure, translateCreateFlowFailure } from './create-flow-copy.js';
import type { AutosaveState, DraftLoadState, StudioTranslator } from './types.js';

type UseAutosaveDraftParams = {
  draftKey: string;
  draft: CreateRealmPersonaDraftInput;
  /** P0 dirty guard: a pristine, freshly loaded draft is never written back. */
  edited: boolean;
  draftLoadState: DraftLoadState;
  draftHistoryLabel: string;
  defaultWorldId: string | undefined;
  selectedWorldName: string | undefined;
  normalizedDraft: NormalizedCreateRealmPersonaDraft;
  t: StudioTranslator;
  setAutosave: (state: AutosaveState, failureMessage: string | null) => void;
};

/**
 * Debounced creation-draft autosave on protected JSON storage. Writes run
 * through a serialized promise queue; an ordering guard keeps stale write
 * outcomes from overwriting newer indicator state. Pristine drafts (loaded,
 * never edited) are never written and the indicator stays settled.
 */
export function useAutosaveDraft({
  draftKey,
  draft,
  edited,
  draftLoadState,
  draftHistoryLabel,
  defaultWorldId,
  selectedWorldName,
  normalizedDraft,
  t,
  setAutosave,
}: UseAutosaveDraftParams): () => Promise<boolean> {
  const currentScope = useStudioScope();
  const connected = useStudioConnected();
  const scopeRef = useRef(currentScope);
  scopeRef.current = currentScope;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const autosaveSequence = useRef(0);
  const autosaveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const pendingSave = useRef<(() => Promise<boolean>) | null>(null);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  const flush = useCallback(async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (!connectedRef.current || scopeRef.current.signal.aborted) {
      if (!mounted.current) pendingSave.current = null;
      return false;
    }
    const pending = pendingSave.current;
    pendingSave.current = null;
    if (pending) autosaveQueue.current = autosaveQueue.current.catch(() => undefined).then(pending);
    return autosaveQueue.current;
  }, []);
  useEffect(() => {
    if (connected && pendingSave.current && !currentScope.signal.aborted) {
      void flush();
    }
  }, [connected, currentScope, flush]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      autosaveSequence.current += 1;
      void flush();
    };
  }, [draftKey, flush]);

  useEffect(() => {
    if (draftLoadState !== 'ready') return undefined;
    if (!edited) return undefined;
    const sequence = autosaveSequence.current + 1;
    autosaveSequence.current = sequence;
    setAutosave('saving', null);
    pendingSave.current = async () => {
      const scope = scopeRef.current;
      const result: CreationDraftPersistResult = await persistCreationDraft(scope, draftKey, draft);
      if (!result.ok) {
        if (mounted.current && autosaveSequence.current === sequence) {
          logCreateFlowFailure('create-flow.autosave', result.failure);
          setAutosave('failed', translateCreateFlowFailure(result.failure, t));
        }
        return false;
      }
      // Manual entry pre-fills the world, visibility and a portrait prompt.
      const hasContent = Object.entries(normalizedDraft).some(([field, value]) => {
        if (!value.length) return false;
        if (field === 'selectedWorldId') return value !== defaultWorldId;
        if (field === 'visibility') return value !== 'private';
        return field !== 'referenceImagePrompt' || value !== initialReferenceImagePromptFromDraft(normalizedDraft);
      });
      const historyResult = hasContent
        ? await upsertCreationDraftHistoryEntry(scope, {
          draftKey,
          displayName: draftHistoryLabel || t('portfolio.localDrafts.untitled'),
          ...(selectedWorldName ? { worldName: selectedWorldName } : {}),
          ...(normalizedDraft.personaArchetype
            ? { archetype: normalizedDraft.personaArchetype }
            : {}),
          updatedAt: result.record.updatedAt,
        })
        : await removeCreationDraftHistoryEntry(scope, draftKey);
      if (!historyResult.ok) {
        if (mounted.current && autosaveSequence.current === sequence) {
          logCreateFlowFailure('create-flow.autosave', historyResult.failure);
          setAutosave('failed', translateCreateFlowFailure(historyResult.failure, t));
        }
        return false;
      }
      dispatchCreationDraftHistoryUpdated();
      if (mounted.current && autosaveSequence.current === sequence) {
        setAutosave('saved', null);
      }
      return true;
    };
    timer.current = window.setTimeout(() => void flush(), CREATION_DRAFT_AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [
    draft,
    draftHistoryLabel,
    defaultWorldId,
    draftKey,
    draftLoadState,
    edited,
    normalizedDraft,
    selectedWorldName,
    setAutosave,
    t,
    flush,
  ]);
  return flush;
}
