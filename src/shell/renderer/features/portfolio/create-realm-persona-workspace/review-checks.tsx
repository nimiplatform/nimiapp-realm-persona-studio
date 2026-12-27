import { Check, ChevronRight, ListChecks } from 'lucide-react';
import { useStudioI18n } from '../../../i18n/use-studio-i18n.js';
import type { CreateFlowFailureKind } from '../create-flow-failure.js';
import type { StudioCopyKey } from '../../../i18n/studio-copy.js';
import { PERSONA_TRAIT_MAX } from '../create-persona-draft.js';
import { CREATE_VALIDATION_FIELD_ORDER, translateCreateFlowFailure } from './create-flow-copy.js';
import type { CreateFieldErrors, CreateValidationField } from './types.js';

export const fieldTabs = {
  displayName: 'profile', handle: 'profile', concept: 'character', personaArchetype: 'character',
  personaTraits: 'character', ruleText: 'character', speechSupplement: 'character',
  boundarySupplement: 'character', selectedWorldId: 'finish', visibility: 'finish', referenceImage: 'visual',
} as const;

const fieldLabels = {
  displayName: 'create.displayNameLabel', handle: 'create.handleLabel', concept: 'workshop.character.characterIdentity',
  personaArchetype: 'create.personaArchetypeLabel', personaTraits: 'create.personaTraitsLabel',
  ruleText: 'workshop.character.behaviorText', speechSupplement: 'workshop.character.speakingText',
  boundarySupplement: 'workshop.character.boundariesText', selectedWorldId: 'create.worldLabel',
  visibility: 'create.visibilityLabel', referenceImage: 'workshop.tab.visual',
} as const;

const prompts: Partial<Record<CreateFlowFailureKind, StudioCopyKey>> = {
  'display-name-missing': 'workshop.check.name',
  'handle-missing': 'workshop.check.id',
  'concept-missing': 'workshop.check.identity',
  'rule-text-missing': 'workshop.check.action',
  'speech-supplement-missing': 'workshop.check.speech',
  'boundary-supplement-missing': 'workshop.check.boundary',
  'persona-archetype-missing': 'workshop.check.personality',
  'selected-world-missing': 'workshop.check.world',
  'visibility-missing': 'workshop.check.visibility',
};

// @nimi-authority: rule.realm-persona-studio.create-flow.r016
export function ReviewChecks({ errors, checking, worldsLoading, worldsUnavailable, onGo }: {
  errors: CreateFieldErrors;
  checking: boolean;
  worldsLoading: boolean;
  worldsUnavailable: boolean;
  onGo: (field: CreateValidationField) => void;
}) {
  const { t } = useStudioI18n();
  const fields = CREATE_VALIDATION_FIELD_ORDER.filter((field) => errors[field] || (field === 'selectedWorldId' && (worldsLoading || worldsUnavailable)));
  const ready = !fields.length && !checking && !worldsLoading && !worldsUnavailable;
  return (
    <section className="ras-review-checks">
      <div className="ras-workshop-readiness" data-ready={ready} role="status">
        {ready ? <Check size={18} aria-hidden="true" /> : <ListChecks size={18} aria-hidden="true" />}
        <span>{ready ? t('workshop.finish.complete') : t('workshop.finish.issues', { total: fields.length })}</span>
      </div>
      {fields.map((field) => {
        const label = t(fieldLabels[field], { max: PERSONA_TRAIT_MAX });
        const waiting = field === 'handle' && checking;
        const unavailable = field === 'selectedWorldId' && (worldsLoading || worldsUnavailable);
        if (unavailable && worldsUnavailable) return null;
        const issue = errors[field];
        const prompt = issue && prompts[issue.kind];
        const advice = prompt ? t(prompt) : issue ? translateCreateFlowFailure(issue, t) : '';
        return (
          <button key={field} type="button" disabled={waiting || unavailable}
            onClick={() => onGo(field)}>
            <strong>{label}</strong>
            <span>{waiting ? t('workshop.finish.checking') : unavailable ? t('workshop.finish.worldLoading')
              : advice}</span>
            {!waiting && !unavailable && <ChevronRight size={16} aria-hidden="true" />}
          </button>
        );
      })}
    </section>
  );
}
