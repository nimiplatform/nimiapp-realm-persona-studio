import { personaPath, usePersonaId } from '@renderer/app-shell/persona-route.js';
import { SavedVoicePlayer } from '../portfolio/saved-voice-player.js';
import { useStudioScope } from '@renderer/app-shell/studio-scope.js';
// @nimi-authority: rule.realm-persona-studio.post.r001
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, CalendarClock, FileText, Image, Mic2 } from 'lucide-react';
import { Button, EmptyState, InlineAlert, StatusBadge, Surface } from '@nimiplatform/kit/ui';
import { PersonaShell, WorkspaceIntro } from '@renderer/features/persona-detail/persona-shell.js';
import { loadLocalPostDrafts, type LocalPostDraftRecord } from '@renderer/features/portfolio/local-post-draft-store.js';
import { buildDraftBoxEntries, type DraftBoxEntry } from '@renderer/features/portfolio/draft-box.js';
import { creativeHistoryTitleKey } from '@renderer/features/portfolio/creative-asset-history.js';
import { useLocalCreativeAssetHistory } from '@renderer/features/portfolio/use-local-creative-asset-history.js';
import { useLocalPostSchedule } from '@renderer/features/portfolio/use-local-post-schedule.js';
import { formatDraftUpdatedAt } from '@renderer/features/persona-list/persona-list-page.js';
import type { OwnerPortfolioPersonaDetail } from '@renderer/features/portfolio/portfolio-data.js';
import { useStudioI18n } from '@renderer/i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '@renderer/i18n/studio-copy.js';

const ENTRY_STATUS_KEYS: Record<DraftBoxEntry['status'], StudioCopyKey> = {
  'needs-review': 'draftBox.status.needsReview',
  'saved-locally': 'draftBox.status.savedLocally',
  'ready-when-due': 'draftBox.status.readyWhenDue',
};

const ENTRY_BOUNDARY_KEYS: Record<DraftBoxEntry['truthBoundary'], StudioCopyKey> = {
  'candidate-only': 'draftBox.boundary.candidateOnly',
  'local-only': 'draftBox.boundary.localOnly',
};

const ENTRY_DESTINATION_KEYS: Record<DraftBoxEntry['destination'], StudioCopyKey> = {
  identity: 'draftBox.destination.identity',
  voice: 'draftBox.destination.voice',
  content: 'draftBox.destination.content',
  schedule: 'draftBox.destination.schedule',
};

function entryIcon(kind: DraftBoxEntry['kind']) {
  if (kind === 'voice-demo') return <Mic2 size={18} strokeWidth={1.8} />;
  if (kind === 'scheduled-post') return <CalendarClock size={18} strokeWidth={1.8} />;
  if (kind === 'identity-image' || kind === 'avatar-package' || kind === 'identity-upload') {
    return <Image size={18} strokeWidth={1.8} />;
  }
  return <FileText size={18} strokeWidth={1.8} />;
}

function statusTone(status: DraftBoxEntry['status']): 'info' | 'warning' | 'success' {
  if (status === 'ready-when-due') return 'info';
  if (status === 'saved-locally') return 'success';
  return 'warning';
}

function DraftBoxEntryCard({ entry }: { entry: DraftBoxEntry }) {
  const { locale, t } = useStudioI18n();
  const navigate = useNavigate();
  const titleKey = entry.kind === 'scheduled-post'
    ? 'draftBox.scheduledPostTitle'
    : entry.kind === 'post-draft' ? null : creativeHistoryTitleKey(entry.title);
  return (
    <Surface tone="card" padding="md">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--nimi-radius-field)] bg-[var(--nimi-surface-panel)] text-[var(--nimi-text-secondary)]">
          {entryIcon(entry.kind)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{titleKey ? t(titleKey) : entry.title}</h3>
            <StatusBadge tone={statusTone(entry.status)}>{t(ENTRY_STATUS_KEYS[entry.status])}</StatusBadge>
            {entry.truthBoundary === 'local-only' && <StatusBadge tone="neutral">{t(ENTRY_BOUNDARY_KEYS[entry.truthBoundary])}</StatusBadge>}
          </div>
          {entry.voice ? <SavedVoicePlayer {...entry.voice} createdAt={entry.createdAt} /> :
            <p className="ras-break-anywhere m-0 mt-2 whitespace-pre-wrap text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-primary)]">
              {entry.detail}
            </p>}
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 text-[length:var(--nimi-type-body-xs-size)] text-[var(--nimi-text-muted)]">
            <span>{t(ENTRY_DESTINATION_KEYS[entry.destination])}</span>
            <time dateTime={entry.createdAt}>{formatDraftUpdatedAt(entry.createdAt, locale)}</time>
          </div>
        </div>
        {!entry.voice && <Button tone="secondary" size="sm" onClick={() => navigate(entry.actionPath)}>
          {t('draftBox.open')}
        </Button>}
      </div>
    </Surface>
  );
}

function ContentManagementBody({ persona }: { persona: OwnerPortfolioPersonaDetail }) {
  const scope = useStudioScope();
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const creativeHistoryState = useLocalCreativeAssetHistory(persona.id);
  const scheduleState = useLocalPostSchedule(persona.id);
  const [postDrafts, setPostDrafts] = useState<LocalPostDraftRecord[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsUnavailable, setPostsUnavailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setPostDrafts([]);
    setPostsLoading(true);
    setPostsUnavailable(false);
    void loadLocalPostDrafts(scope, persona.id).then((result) => {
      if (cancelled) return;
      setPostsLoading(false);
      setPostsUnavailable(!result.ok);
      if (result.ok) setPostDrafts(result.records);
    });
    return () => { cancelled = true; };
  }, [persona.id]);
  const draftBoxEntries = useMemo(() => buildDraftBoxEntries({
    personaId: persona.id,
    creativeHistory: creativeHistoryState.records,
    postDrafts,
    localSchedule: scheduleState.schedule,
  }), [creativeHistoryState.records, persona.id, postDrafts, scheduleState.schedule]);
  const waiting = postsLoading || scheduleState.loading || creativeHistoryState.loading;
  const incomplete = postsUnavailable || scheduleState.unavailable || creativeHistoryState.unavailable;
  const localOnlyCount = draftBoxEntries.filter((entry) => entry.truthBoundary === 'local-only').length;
  const candidateCount = draftBoxEntries.filter((entry) => entry.truthBoundary === 'candidate-only').length;
  const dueCount = draftBoxEntries.filter((entry) => entry.status === 'ready-when-due').length;

  return (
    <>
      <WorkspaceIntro
        title={t('contentManagement.title')}
        badges={
          <>
            <StatusBadge tone="info">{t('contentManagement.badge')}</StatusBadge>
            <StatusBadge tone="warning">{t('contentManagement.localBadge')}</StatusBadge>
          </>
        }
        description={t('contentManagement.description')}
        actions={
          <>
            <Button tone="secondary" onClick={() => navigate(`${personaPath(persona.id)}/posts`)}>
              {t('contentManagement.compose')}
            </Button>
          </>
        }
      />

      {postsUnavailable ? <InlineAlert tone="warning">{t('contentManagement.postDraftsUnavailable')}</InlineAlert> : null}
      {scheduleState.unavailable ? <InlineAlert tone="warning">{t('posts.schedule.loadFailed')}</InlineAlert> : null}
      {creativeHistoryState.unavailable ? <InlineAlert tone="warning">{t('assets.history.unavailable')}</InlineAlert> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-4">
          <Surface tone="card" padding="lg" className="ras-radius-xl">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Archive size={18} strokeWidth={1.8} />
                  <h2 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{t('draftBox.title')}</h2>
                </div>
                <p className="m-0 mt-1 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
                  {t('draftBox.description')}
                </p>
              </div>
              <StatusBadge tone={draftBoxEntries.length > 0 ? 'info' : 'neutral'}>
                {waiting ? t('common.loading') : incomplete ? t('common.sourceUnavailable') : t('draftBox.count', { count: draftBoxEntries.length })}
              </StatusBadge>
            </div>
            <div className="mt-4 grid gap-3">
              {waiting ? <p>{t('common.loadingEllipsis')}</p> : !incomplete && draftBoxEntries.length === 0 ? (
                <EmptyState title={t('draftBox.emptyTitle')} description={t('draftBox.emptyDescription')} />
              ) : draftBoxEntries.map((entry) => (
                <DraftBoxEntryCard key={entry.id} entry={entry} />
              ))}
            </div>
          </Surface>
        </div>

        <div className="grid gap-4 content-start">
          <Surface tone="card" padding="md">
            <h3 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{t('contentManagement.summary.title')}</h3>
            <dl className="m-0 mt-3 grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">{t('contentManagement.summary.candidates')}</dt>
                <dd className="m-0 font-semibold">{waiting ? t('common.loading') : incomplete ? t('common.sourceUnavailable') : candidateCount}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">{t('contentManagement.summary.localOnly')}</dt>
                <dd className="m-0 font-semibold">{waiting ? t('common.loading') : incomplete ? t('common.sourceUnavailable') : localOnlyCount}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">{t('contentManagement.summary.due')}</dt>
                <dd className="m-0 font-semibold">{waiting ? t('common.loading') : incomplete ? t('common.sourceUnavailable') : dueCount}</dd>
              </div>
            </dl>
          </Surface>
          <Surface tone="card" padding="md">
            <h3 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{t('contentManagement.boundary.title')}</h3>
            <p className="m-0 mt-2 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
              {t('contentManagement.boundary.description')}
            </p>
          </Surface>
        </div>
      </div>
    </>
  );
}

export function PersonaContentManagementPage() {
  const { t } = useStudioI18n();
  const personaId = usePersonaId();

  if (!personaId) {
    return (
      <Surface tone="card" padding="lg">
        <InlineAlert tone="danger">{t('common.personaIdMissing')}</InlineAlert>
      </Surface>
    );
  }

  return (
    <PersonaShell personaId={personaId} current="posts">
      {(persona) => <ContentManagementBody persona={persona} />}
    </PersonaShell>
  );
}
