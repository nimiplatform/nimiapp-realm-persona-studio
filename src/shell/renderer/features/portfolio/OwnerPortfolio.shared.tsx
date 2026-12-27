import { useStudioMedia } from '@renderer/features/portfolio/use-studio-identity.js';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@nimiplatform/kit/ui';
import { translateStudioCopy, type StudioTranslateOptions } from '../../i18n/studio-i18n.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '../../i18n/studio-copy.js';
import type { OwnerPortfolioPersona, SettingField, SettingFieldKey } from './portfolio-data.js';
import { failureKindCopyKey } from './failure-copy.js';

type StudioTranslator = (key: StudioCopyKey, options?: StudioTranslateOptions) => string;

export type PersonaLibraryStatus = 'local-draft' | 'public' | 'unlisted' | 'private' | 'system';

const PERSONA_LIBRARY_STATUS_PRESENTATION: Record<
  PersonaLibraryStatus,
  { labelKey: StudioCopyKey; tone: 'info' | 'warning' | 'success' }
> = {
  'local-draft': { labelKey: 'portfolio.status.localDraft', tone: 'info' },
  public: { labelKey: 'persona.workspace.public', tone: 'success' },
  unlisted: { labelKey: 'visibility.value.unlisted', tone: 'info' },
  private: { labelKey: 'persona.workspace.private', tone: 'warning' },
  system: { labelKey: 'visibility.value.system', tone: 'warning' },
};

const SETTING_FIELD_LABEL_KEYS: Record<SettingFieldKey, StudioCopyKey> = {
  displayName: 'settingField.displayName',
  handle: 'settingField.handle',
  bio: 'settingField.bio',
  greeting: 'settingField.greeting',
  profileCoverUrl: 'settingField.profileCoverUrl',
  ownership: 'settingField.ownership',
  world: 'settingField.world',
  visibility: 'settingField.visibility',
};

export function friendCountLabel(persona: OwnerPortfolioPersona, t: StudioTranslator = translateStudioCopy) {
  if (persona.friendCount.status === 'available') {
    return t('shared.friendCount.available', { count: persona.friendCount.value });
  }
  return t('shared.friendCount.unavailable');
}

export function settingFieldLabel(field: SettingField, t: StudioTranslator = translateStudioCopy): string {
  return t(SETTING_FIELD_LABEL_KEYS[field.key]);
}

export function settingFieldDisplayValue(
  field: SettingField,
  emptyLabel = translateStudioCopy('common.notSet'),
  t: StudioTranslator = translateStudioCopy,
): string {
  if (field.value) return field.value;
  if (field.status === 'available-empty') return emptyLabel;
  const unavailable = t('shared.fieldStatus.sourceUnavailable');
  return field.sourceFailure ? `${unavailable} · ${t(failureKindCopyKey(field.sourceFailure))}` : unavailable;
}

export function PersonaLibraryStatusBadge({ status }: { status: PersonaLibraryStatus }) {
  const { t } = useStudioI18n();
  const presentation = PERSONA_LIBRARY_STATUS_PRESENTATION[status];
  return (
    <StatusBadge tone={presentation.tone} className="ras-persona-library-status">
      {t(presentation.labelKey)}
    </StatusBadge>
  );
}

export function personaLibraryStatusFromVisibility(
  visibility: OwnerPortfolioPersona['visibility'],
): PersonaLibraryStatus {
  return visibility;
}

export function PersonaCard({
  persona,
  worldBannerUrl,
  worldName = persona.worldName,
  active,
  onSelect,
}: {
  persona: OwnerPortfolioPersona;
  worldBannerUrl: string | null;
  worldName?: string | null;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useStudioI18n();
  const [failedPortrait, setFailedPortrait] = useState<string | null>(null);
  const local = useStudioMedia(persona.id, 'portrait', 'display');
  const source = local.url || persona.avatarUrl;
  const portrait = source !== failedPortrait ? source : null;
  return (
    <article className="ras-world-persona-card" data-active={active || undefined}>
      <div className="ras-world-persona-card__visual">
        {portrait ? (
          <img
            className="ras-world-persona-card__portrait"
            src={portrait}
            onError={() => setFailedPortrait(portrait)}
            alt={persona.displayName}
          />
        ) : persona.openingLine ? (
          <blockquote className="ras-world-persona-card__opening" aria-label={t('workshop.preview.greeting')}>
            <span>{persona.openingLine}</span>
          </blockquote>
        ) : worldBannerUrl ? (
          <>
            <img
              className="ras-world-persona-card__world-backdrop"
              src={worldBannerUrl}
              alt=""
            />
            <span className="ras-world-persona-card__image-unavailable">
              {t('portfolio.card.imageUnavailable')}
            </span>
          </>
        ) : (
          <span className="ras-world-persona-card__image-unavailable">
            {t('portfolio.card.imageUnavailable')}
          </span>
        )}
        {local.url && <span className="ras-studio-mark">{t(local.boundOriginal ? 'release.linkedLocal' : 'look.studio')}</span>}
        <span
          className="ras-world-persona-card__world-label"
          data-unavailable={worldName ? undefined : true}
        >
          {worldName || t('shared.worldUnavailable')}
        </span>
      </div>
      <div className="ras-world-persona-card__panel">
        <div className="ras-world-persona-card__identity">
          <div className="ras-world-persona-card__title-row">
            <h2>{persona.displayName}</h2>
            <PersonaLibraryStatusBadge status={personaLibraryStatusFromVisibility(persona.visibility)} />
          </div>
          <p>
            {persona.handle === null
              ? t('shared.fieldStatus.sourceUnavailable')
              : persona.handle
                ? `@${persona.handle}`
                : t('shared.handleNotSet')}
          </p>
        </div>
        <div className="ras-world-persona-card__footer">
          <div className="ras-world-persona-card__friend-count">
            {persona.friendCount.status === 'available'
              ? <StatusBadge tone="success" shape="dot">{friendCountLabel(persona, t)}</StatusBadge>
              : <span className="text-xs text-[var(--nimi-text-secondary)]">{t('portfolio.card.friendCountUnavailable')}</span>}
          </div>
          <button
            type="button"
            className="ras-world-persona-card__enter"
            aria-label={t('portfolio.card.enter', { persona: persona.displayName })}
            title={t('portfolio.card.enter', { persona: persona.displayName })}
            onClick={onSelect}
          >
            <span><ArrowRight size={22} strokeWidth={1.8} aria-hidden="true" /></span>
          </button>
        </div>
      </div>
    </article>
  );
}
