import { useWritingRequest } from '../use-writing-request.js';
import { useEffect, useState } from 'react';
import { nimiToast } from '@nimiplatform/kit/ui';
import {
  normalizeCreateRealmPersonaDraft,
  type CreateRealmPersonaDraftInput,
  type NormalizedCreateRealmPersonaDraft,
} from '../create-persona-draft.js';
import {
  generatePersonaSeedFromDescription,
  type PersonaSeedGenerationResult,
  type PersonaSeedPromptSupplements,
} from '../persona-seed-generator.js';
import { generatePersonaDescriptionCandidate } from '../persona-description-generator.js';
import type { StudioLocale } from '../../../i18n/studio-i18n.js';
import { logCreateFlowFailure, translateCreateFlowFailure } from './create-flow-copy.js';
import type { StudioTranslator } from './types.js';

type SeedActions = {
  prepareSeedRun: () => void;
  setStageReviewViaSeed: (
    result: Extract<PersonaSeedGenerationResult, { ok: true }>,
    seedDescription: string,
  ) => void;
  setSeedResult: (result: PersonaSeedGenerationResult | null) => void;
};

// @nimi-authority: rule.realm-persona-studio.create-flow.r012
// @nimi-authority: rule.realm-persona-studio.create-flow.r013
/**
 * AI seed draft fill. Candidate output only completes fields the owner left
 * empty; owner-written description and supplements always win (r013). The
 * merged draft stays an owner-editable local candidate (r012).
 */
export function useSeedGeneration({
  draftKey,
  draft,
  normalizedDraft,
  locale,
  actions,
  flushDraft,
}: {
  draftKey: string;
  draft: CreateRealmPersonaDraftInput;
  normalizedDraft: NormalizedCreateRealmPersonaDraft;
  locale: StudioLocale;
  actions: SeedActions;
  flushDraft: () => Promise<boolean>;
}) {
  const request = useWritingRequest(draftKey);
  async function runSeedGeneration() {
    const seedDescription = normalizeCreateRealmPersonaDraft(draft).originalDescription;
    const supplements: PersonaSeedPromptSupplements = {
      speechSupplement: normalizedDraft.speechSupplement,
      boundarySupplement: normalizedDraft.boundarySupplement,
      visualSupplement: normalizedDraft.visualSupplement,
      ownerWriting: {
        ...Object.fromEntries((['displayName', 'concept', 'description', 'greeting', 'ruleText', 'personaArchetype'] as const)
          .filter((key) => normalizedDraft[key].trim()).map((key) => [key, normalizedDraft[key]])),
        ...(normalizedDraft.personaTraits.length ? { personaTraits: normalizedDraft.personaTraits } : {}),
      },
    };
    await request.run(async (appScope) => {
      if (!await flushDraft() || appScope.signal.aborted) return;
      actions.prepareSeedRun();
      const result = await generatePersonaSeedFromDescription(appScope, seedDescription, undefined, supplements, { locale });
      if (appScope.signal.aborted) return;
      if (result.ok) {
        actions.setStageReviewViaSeed(result, seedDescription);
      } else {
        actions.setSeedResult(result);
        logCreateFlowFailure('create-flow.seed-generation', result.cause);
      }
    });
  }

  return { isGeneratingSeed: request.busy, runSeedGeneration, cancelSeed: request.cancel };
}

// @nimi-authority: rule.realm-persona-studio.create-flow.r015
/**
 * Description reroll ("gacha"). The candidate only rewrites the owner-editable
 * describe input; a failure preserves the owner's current text (r015).
 */
export function useDescriptionReroll({
  draftKey,
  normalizedDraft,
  locale,
  t,
  isGeneratingSeed,
  updateDraft,
  flushDraft,
}: {
  draftKey: string;
  normalizedDraft: NormalizedCreateRealmPersonaDraft;
  locale: StudioLocale;
  t: StudioTranslator;
  isGeneratingSeed: boolean;
  updateDraft: (patch: { originalDescription: string }) => void;
  flushDraft: () => Promise<boolean>;
}) {
  const request = useWritingRequest(draftKey);
  const [descriptionNeedsModel, setDescriptionNeedsModel] = useState(false);
  useEffect(() => { setDescriptionNeedsModel(false); }, [draftKey]);

  async function runDescriptionReroll() {
    if (isGeneratingSeed) return;
    setDescriptionNeedsModel(false);
    await request.run(async (appScope) => {
      if (!await flushDraft() || appScope.signal.aborted) return;
      const result = await generatePersonaDescriptionCandidate(appScope, {
        previousDescription: normalizedDraft.originalDescription,
        supplements: {
          speechSupplement: normalizedDraft.speechSupplement,
          boundarySupplement: normalizedDraft.boundarySupplement,
          visualSupplement: normalizedDraft.visualSupplement,
        },
        locale,
      });
      if (appScope.signal.aborted) return;
      if (result.ok) {
        updateDraft({ originalDescription: result.description });
      } else {
        logCreateFlowFailure('create-flow.description-reroll', result.cause);
        if (result.cause.kind === 'runtime-route-unbound') {
          setDescriptionNeedsModel(true);
        } else {
          nimiToast.danger(t('create.descriptionGenerationFailed', { message: translateCreateFlowFailure(result.cause, t) }));
        }
      }
    });
  }

  return { descriptionNeedsModel, isGeneratingDescription: request.busy, runDescriptionReroll, cancelDescription: request.cancel };
}
