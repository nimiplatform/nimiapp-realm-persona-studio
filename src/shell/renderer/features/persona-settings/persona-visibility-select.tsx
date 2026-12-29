import { personaPath } from '@renderer/app-shell/persona-route.js';
import { useStudioScope } from '@renderer/app-shell/studio-scope.js';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { EyeOff, Globe, Lock, ShieldCheck, TriangleAlert } from 'lucide-react';
import { SelectField, type SelectFieldOption } from '@nimiplatform/kit/ui';
import type { OwnerPortfolioPersonaDetail } from '@renderer/features/portfolio/portfolio-data.js';
import {
  getPersonaVisibilitySettings,
  PERSONA_VISIBILITY_VALUES,
} from '@renderer/features/portfolio/portfolio-client.js';
import { useStudioI18n } from '@renderer/i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '@renderer/i18n/studio-copy.js';

/**
 * Compact source-unavailable marker. Fields that read normally render no
 * status decoration at all; only a genuine source gap gets this inline chip,
 * keeping the fail-closed state explicit without turning the page into a
 * debug panel.
 */
export function FieldSourceAlert() {
  const { t } = useStudioI18n();
  return (
    <span className="ras-field-alert" role="status">
      <TriangleAlert size={13} strokeWidth={2} aria-hidden="true" />
      {t('common.sourceUnavailable')}
    </span>
  );
}

const VISIBILITY_SELECT_ICONS = {
  public: Globe,
  unlisted: EyeOff,
  private: Lock,
  system: ShieldCheck,
} as const;

function visibilityOptionLabel(icon: typeof Globe, text: string) {
  const Icon = icon;
  return (
    <span className="ras-visibility-option-label">
      <Icon size={14} strokeWidth={2} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

// Selecting a wider audience opens the publication review. A select event
// must never be a public write, even when the current client can replace.
export function VisibilityInlineSelect({
  persona,
}: {
  persona: OwnerPortfolioPersonaDetail;
}) {
  const scope = useStudioScope();
  const { t } = useStudioI18n();
  const visibilityQuery = useQuery({
    queryKey: ['realm-persona-studio', 'owner-persona-visibility', persona.id],
    queryFn: () => getPersonaVisibilitySettings(scope, persona.id),
  });
  const navigate = useNavigate();

  if (persona.visibility.status !== 'available') {
    return <FieldSourceAlert />;
  }
  const currentValue = visibilityQuery.data?.visibility ?? persona.visibility.value;
  const knownValue = currentValue === 'system'
    || (PERSONA_VISIBILITY_VALUES as readonly string[]).includes(currentValue);
  if (!knownValue) {
    return <FieldSourceAlert />;
  }

  function changeVisibility(next: string) {
    if (next === currentValue || !(PERSONA_VISIBILITY_VALUES as readonly string[]).includes(next)) return;
    navigate(personaPath(persona.id) + '/publication', { state: { audience: next } });
  }

  const options: SelectFieldOption[] = PERSONA_VISIBILITY_VALUES.map((value) => ({
    value,
    label: visibilityOptionLabel(
      VISIBILITY_SELECT_ICONS[value],
      t(`visibility.value.${value}` as StudioCopyKey),
    ),
  }));
  if (currentValue === 'system') {
    options.push({
      value: 'system',
      label: visibilityOptionLabel(ShieldCheck, t('visibility.value.system')),
      disabled: true,
    });
  }

  return (
    <SelectField
      aria-label={t('settingField.visibility')}
      value={currentValue}
      options={options}
      disabled={currentValue === 'system' || !visibilityQuery.data}
      onValueChange={(next) => void changeVisibility(next)}
      selectClassName="ras-visibility-select-field"
    />
  );
}
