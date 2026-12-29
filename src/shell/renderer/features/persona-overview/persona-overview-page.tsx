import { personaPath, usePersonaId } from '@renderer/app-shell/persona-route.js';
import { CastingCard } from '../persona-casting/casting-card.js';
import { useStudioMedia } from '@renderer/features/portfolio/use-studio-identity.js';
import { useEffect, useMemo, useState } from 'react';
import { useStudioScope } from '../../app-shell/studio-scope.js';
import { loadLocalPostDrafts, type LocalPostDraftRecord } from '../portfolio/local-post-draft-store.js';
import { useNavigate } from 'react-router-dom';
import { AudioLines, CalendarClock, Image, PenLine, Quote, Send, TriangleAlert } from 'lucide-react';
import { Button, InlineAlert, Statistic, StatusBadge, Surface } from '@nimiplatform/kit/ui';
import {
  PersonaShell,
  useOpenPersonaVoiceEditor,
} from '@renderer/features/persona-detail/persona-shell.js';
import { CreativeAssetActivityFeed } from '@renderer/features/portfolio/OwnerPortfolio.assets.js';
import type { LocalPostScheduleRecord } from '@renderer/features/portfolio/local-post-schedule-store.js';
import { useLocalPostSchedule } from '@renderer/features/portfolio/use-local-post-schedule.js';
import type { OwnerPortfolioPersonaDetail, SettingField } from '@renderer/features/portfolio/portfolio-data.js';
import { settingFieldDisplayValue } from '@renderer/features/portfolio/OwnerPortfolio.shared.js';
import { useStudioI18n } from '@renderer/i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '@renderer/i18n/studio-copy.js';

type OverviewHint = {
  id: 'profile-source-gap' | 'identity-source-gap' | 'identity-missing' | 'review-schedule';
  copyKey: StudioCopyKey;
  copyOptions?: { time: string };
  actionLabelKey: StudioCopyKey;
  actionPath: string;
};

const HINT_ICONS: Record<OverviewHint['id'], typeof TriangleAlert> = {
  'profile-source-gap': TriangleAlert,
  'identity-source-gap': TriangleAlert,
  'identity-missing': Image,
  'review-schedule': CalendarClock,
};

function isSourceGap(field: SettingField): boolean {
  return field.status === 'source-unavailable';
}

function hasValue(field: SettingField): boolean {
  return field.status === 'available' && field.value.trim().length > 0;
}

/**
 * Next-step hints derived only from loaded persona state: Realm source gaps,
 * missing visual identity, and the single app-local post schedule. Every hint
 * links to the workspace that owns the underlying field; nothing is inferred
 * from private or unavailable state.
 */
function deriveOverviewHints(persona: OwnerPortfolioPersonaDetail, localSchedule: LocalPostScheduleRecord | null, hasPortrait: boolean, hasCover: boolean): OverviewHint[] {
  const base = personaPath(persona.id);
  const hints: OverviewHint[] = [];

  if ([persona.displayName, persona.handle, persona.bio, persona.greeting].some(isSourceGap)) {
    hints.push({
      id: 'profile-source-gap',
      copyKey: 'overview.hint.profileSourceGap',
      actionLabelKey: 'overview.action.openSettings',
      actionPath: `${base}/settings`,
    });
  }

  if (!hasCover && isSourceGap(persona.profileCoverUrl)) {
    hints.push({
      id: 'identity-source-gap',
      copyKey: 'overview.hint.identitySourceGap',
      actionLabelKey: 'overview.action.openIdentity',
      actionPath: `${base}/identity`,
    });
  } else if ((!persona.avatarUrl && !hasPortrait) || (!hasValue(persona.profileCoverUrl) && !hasCover)) {
    hints.push({
      id: 'identity-missing',
      copyKey: 'overview.hint.identityMissing',
      actionLabelKey: 'overview.action.openIdentity',
      actionPath: `${base}/identity`,
    });
  }

  if (localSchedule) {
    hints.push({
      id: 'review-schedule',
      copyKey: 'overview.hint.reviewSchedule',
      copyOptions: { time: new Date(localSchedule.localRunAt).toLocaleString() },
      actionLabelKey: 'overview.action.openPosts',
      actionPath: `${base}/posts`,
    });
  }

  return hints;
}

function OverviewNextSteps({ persona }: { persona: OwnerPortfolioPersonaDetail }) {
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const scheduleState = useLocalPostSchedule(persona.id);
  const portrait = useStudioMedia(persona.id, 'portrait', 'display');
  const cover = useStudioMedia(persona.id, 'cover', 'display');
  const hints = useMemo(() => deriveOverviewHints(persona, scheduleState.schedule, Boolean(portrait.url), Boolean(cover.url)),
    [persona, scheduleState.schedule, portrait.url, cover.url]);

  if (!scheduleState.unavailable && hints.length === 0) return null;
  return (
    <Surface tone="card" padding="lg" className="ras-radius-xl">
      <div className="ras-workspace-intro">
        <div className="ras-workspace-intro__copy">
          <h2 className="ras-workspace-intro__title">{t('overview.nextSteps.title')}</h2>
        </div>
      </div>
      {scheduleState.unavailable ? <InlineAlert tone="warning">{t('posts.schedule.loadFailed')}</InlineAlert> : null}
      {hints.length > 0 && (
        <ul className="m-0 mt-3 grid list-none gap-2 p-0">
          {hints.map((hint) => {
            const HintIcon = HINT_ICONS[hint.id];
            return (
              <li key={hint.id} className="flex min-w-0 flex-wrap items-center gap-3">
                <HintIcon size={15} strokeWidth={1.9} className="shrink-0 text-[var(--nimi-text-muted)]" aria-hidden="true" />
                <span className="min-w-0 flex-1 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-primary)]">
                  {t(hint.copyKey, hint.copyOptions)}
                </span>
                <Button tone="ghost" size="sm" onClick={() => navigate(hint.actionPath)}>
                  {t(hint.actionLabelKey)}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Surface>
  );
}

export function LatestPostDraft({ personaId }: { personaId: string }) {
  const { t, locale } = useStudioI18n();
  const scope = useStudioScope();
  const navigate = useNavigate();
  const [latest, setLatest] = useState<LocalPostDraftRecord | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let retired = false;
    const signal = scope.signal;
    setLatest(null);
    setUnavailable(false);
    if (signal.aborted) return;
    void loadLocalPostDrafts(scope, personaId).then((result) => {
      if (retired || signal.aborted) return;
      if (result.ok) setLatest(result.records[0] ?? null);
      else setUnavailable(true);
    });
    return () => { retired = true; };
  }, [scope, scope.signal, personaId]);
  if (unavailable) return <InlineAlert tone="warning">{t('workshop.notes.unavailable')}</InlineAlert>;
  if (!latest || latest.personaId !== personaId) return null;
  return <section className="ras-resume">
    <PenLine size={18} aria-hidden="true" />
    <div>
      <span>{t('workshop.notes.latest')} · <time dateTime={latest.updatedAt}>{new Date(latest.updatedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time></span>
      <h2>{latest.caption.split('\n')[0]?.slice(0, 56)}</h2>
    </div>
    <Button tone="secondary" size="sm" onClick={() => navigate(`${personaPath(personaId)}/posts?draft=${encodeURIComponent(latest.id)}`)}>
      {t('workshop.notes.continue')}
    </Button>
  </section>;
}

function OverviewBody({ persona }: { persona: OwnerPortfolioPersonaDetail }) {
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const openVoiceEditor = useOpenPersonaVoiceEditor();
  return (
    <>
      <section className="ras-overview-writing" aria-label={t('workshop.overview.actions')}>
        <div className="ras-overview-writing__copy">
          <span><Quote size={15} aria-hidden="true" />{t('workshop.preview.greeting')}</span>
          <blockquote>{settingFieldDisplayValue(persona.greeting, t('workshop.overview.noLine'), t)}</blockquote>
        </div>
        <div className="ras-opening__actions">
          <Button tone="secondary" size="sm" onClick={() => navigate(`${personaPath(persona.id)}/settings`, { state: { focusGreeting: true } })}>
            {t('workshop.overview.tune')}
          </Button>
          <Button tone="secondary" size="sm" leadingIcon={<AudioLines size={15} />} onClick={openVoiceEditor}>
            {t('workshop.overview.voice')}
          </Button>
          <Button tone="secondary" size="sm" leadingIcon={<PenLine size={15} />} onClick={() => navigate(`${personaPath(persona.id)}/posts`)}>
            {t('workshop.overview.post')}
          </Button>
        </div>
      </section>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid content-start gap-4">
          <Surface tone="card" padding="lg" className="ras-review-entry">
            <div className="ras-section-head">
              <h2 className="m-0 text-base font-semibold">{t('persona.tabs.publication')}</h2>
              <Button size="sm" tone="primary" leadingIcon={<Send size={14} />}
                onClick={() => navigate(personaPath(persona.id) + '/publication')}>{t('release.open')}</Button>
            </div>
            <p className="mt-2 mb-0 text-sm text-[var(--nimi-text-secondary)]">
              {t('release.entry', { number: persona.canonical?.contentRevision ?? '—' })}
            </p>
          </Surface>
          <CastingCard key={persona.id} persona={persona} />
          <Surface tone="panel" padding="lg">
            <div className="ras-section-head">
              <h2 className="m-0 text-base font-semibold">{t('overview.preview.publicDescription')}</h2>
              <StatusBadge tone="info">{t('overview.preview.savedInRealm')}</StatusBadge>
            </div>
            <p className="ras-break-anywhere whitespace-pre-wrap leading-relaxed">
              {settingFieldDisplayValue(persona.bio, t('shared.profileDescriptionNotSet'), t)}
            </p>
            <p className="text-xs text-[var(--nimi-text-secondary)]">{t('overview.preview.boundary')}</p>
          </Surface>
          <LatestPostDraft key={persona.id} personaId={persona.id} />
          <OverviewNextSteps persona={persona} />
        </div>
        <div className="grid content-start gap-4">
          {persona.friendCount.status === 'available' ?
            <Statistic label={t('persona.profile.friendCountLabel')} value={persona.friendCount.value} tone="primary" /> : null}
          <Surface tone="card" padding="md">
            <CreativeAssetActivityFeed personaId={persona.id} />
            {persona.friendCount.status === 'source-unavailable' &&
              <p className="mb-0 mt-3 text-xs text-[var(--nimi-text-secondary)]">{t('portfolio.card.friendCountUnavailable')}</p>}
          </Surface>
        </div>
      </div>
    </>
  );
}

export function PersonaOverviewPage() {
  const { t } = useStudioI18n();
  const personaId = usePersonaId();

  if (!personaId) {
    return (
      <Surface tone="panel" material="glass-regular" padding="lg">
        <InlineAlert tone="danger">{t('common.personaIdMissing')}</InlineAlert>
      </Surface>
    );
  }

  return (
    <PersonaShell personaId={personaId} current="overview">
      {(persona) => <OverviewBody persona={persona} />}
    </PersonaShell>
  );
}
