import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readGallery, changeGallery } from '../persona-publication/publication-files.js';
import { Button, InlineAlert, StatusBadge } from '@nimiplatform/kit/ui';
import { useStudioConnected, useStudioScope } from '../../app-shell/studio-scope.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { CreativeAssetHistoryRecord } from '../portfolio/creative-asset-history.js';
import { useChooseStudioMedia, useStudioMedia } from '../portfolio/use-studio-identity.js';
import { reusableVoice } from '../portfolio/voice-choice.js';
import { SavedVoicePlayer } from '../portfolio/saved-voice-player.js';

export function ArtworkChoice({ personaId, record }: { personaId: string; record: CreativeAssetHistoryRecord }) {
  const { t } = useStudioI18n();
  const portrait = useStudioMedia(personaId, 'portrait');
  const cover = useStudioMedia(personaId, 'cover');
  const change = useChooseStudioMedia(personaId);
  const connected = useStudioConnected();
  if (record.personaId !== personaId || record.kind === 'voice-demo-candidate' || !record.artifactIds?.[0]) return null;
  return (
    <div className="ras-look__actions">
      {(['portrait', 'cover'] as const).map((role) => {
        const active = (role === 'portrait' ? portrait : cover).selection?.historyId === record.id;
        return <Button key={role} tone={active ? 'ghost' : 'secondary'} size="sm"
          disabled={!connected || change.isPending} loading={change.isPending && change.variables?.role === role}
          onClick={() => change.mutate({ role, historyId: active ? undefined : record.id })}>
          {t(active ? `look.clear.${role}` : `look.use.${role}`)}
        </Button>;
      })}
      {change.isError && <InlineAlert tone="warning">{t('look.saveFailure')}</InlineAlert>}
      {change.isSuccess && <span role="status">{t('look.updated')}</span>}
    </div>
  );
}

function PublicationPicture({ personaId, historyId }: { personaId: string; historyId: string }) {
  const { t } = useStudioI18n();
  const scope = useStudioScope();
  const cache = useQueryClient();
  const connected = useStudioConnected();
  const queryKey = ['publication-gallery', personaId];
  const query = useQuery({ queryKey, queryFn: () => readGallery(scope, personaId), enabled: connected, retry: false });
  const role = query.data?.value.items.find(item => item.selection.historyId === historyId)?.role;
  const write = useMutation({
    mutationFn: (kind: 'portrait' | 'referenceImage') => changeGallery(scope, personaId, historyId, kind, query.data ?? null),
    onSuccess: result => { if (!scope.signal.aborted) cache.setQueryData(queryKey, result); },
    onError: () => { if (!scope.signal.aborted) void query.refetch(); },
  });
  const disabled = !connected || query.isPending || query.isError || write.isPending;
  return <div>
    <div className="ras-look__actions">
      <Button tone="secondary" size="sm" disabled={disabled} onClick={() => write.mutate('portrait')}>
        {t(role === 'portrait' ? 'release.unchoosePortrait' : 'release.keepPortrait')}
      </Button>
      <Button tone="secondary" size="sm" disabled={disabled} onClick={() => write.mutate('referenceImage')}>
        {t(role === 'referenceImage' ? 'release.unchooseReference' : 'release.addReference')}
      </Button>
    </div>
    <p>{t('release.galleryHint')}</p>
    {(query.isError || write.isError) && <InlineAlert tone="warning">{t('look.saveFailure')}</InlineAlert>}
  </div>;
}

export function StudioPictures({ personaId, records }: { personaId: string; records: CreativeAssetHistoryRecord[] }) {
  const { t } = useStudioI18n();
  const [picked, setPicked] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const portrait = useStudioMedia(personaId, 'portrait');
  const cover = useStudioMedia(personaId, 'cover');
  const pictures = records.filter((item) => item.personaId === personaId && item.artifactIds?.[0]
    && item.kind !== 'voice-demo-candidate' && item.kind !== 'avatar-package-candidate' && item.previewUrl);
  const selected = pictures.find((item) => item.id === picked) ?? pictures[0];
  if (!selected) return null;
  return (
    <section className="ras-picture-choice" aria-label={t('look.pictures')}>
      <div className="ras-picture-choice__thumbs">
        {pictures.map((item, index) => (
          <button type="button" key={item.id} aria-pressed={item.id === selected.id}
            aria-label={t('look.pictureNumber', { number: index + 1 })} onClick={() => setPicked(item.id)}>
            <img src={item.previewUrl} alt="" />
          </button>
        ))}
      </div>
      <div className="ras-picture-choice__preview">
        <img className="ras-picture-choice__square" src={selected.previewUrl} alt={t('look.portraitPreview')}
          onError={() => setFailed(selected.id)} />
        <img className="ras-picture-choice__wide" src={selected.previewUrl} alt={t('look.coverPreview')} />
      </div>
      <div className="ras-look__actions">
        {portrait.selection?.historyId === selected.id && <StatusBadge tone="info">{t('look.portrait')}</StatusBadge>}
        {cover.selection?.historyId === selected.id && <StatusBadge tone="info">{t('look.cover')}</StatusBadge>}
        {failed === selected.id ? <InlineAlert tone="warning">{t('portfolio.card.imageUnavailable')}</InlineAlert>
          : <ArtworkChoice key={selected.id} personaId={personaId} record={selected} />}
      </div>
      {failed !== selected.id && <PublicationPicture personaId={personaId} historyId={selected.id}/>}
    </section>
  );
}

export function VoiceSamples({ personaId, records }: { personaId: string; records: CreativeAssetHistoryRecord[] }) {
  const { t, locale } = useStudioI18n();
  const saved = useStudioMedia(personaId, 'voice');
  const change = useChooseStudioMedia(personaId);
  const connected = useStudioConnected();
  const [expanded, setExpanded] = useState(false);
  const pinned = records.find((item) => item.personaId === personaId && item.id === saved.selection?.historyId);
  const takes = records.filter((item) => item.personaId === personaId && item.kind === 'voice-demo-candidate'
    && item.id !== saved.selection?.historyId && item.voiceChoice && item.previewUrl);
  const reference = pinned?.detail || takes[0]?.detail;
  // Put different performances of the same script side by side before recent lines.
  const heard = new Set([pinned?.voiceChoice?.modelKey + '/' + pinned?.voiceChoice?.voiceId]);
  const comparisons = takes.filter((take) => {
    if (take.detail !== reference || !take.voiceChoice) return false;
    const key = take.voiceChoice.modelKey + '/' + take.voiceChoice.voiceId;
    if (heard.has(key)) return false;
    heard.add(key);
    return true;
  });
  const ordered = [...comparisons, ...takes.filter((item) => !comparisons.includes(item))];
  const choice = saved.selection?.voiceChoice;
  if (!choice && !takes.length && !saved.unavailable) return null;
  return (
    <section className="ras-voice-comparison" aria-label={t('look.compare')}>
      <h3>{t('look.compare')}</h3>
      {choice && saved.selection && <div className="ras-voice-comparison__saved">
        <div className="ras-look__actions">
          <strong>{choice.name}</strong>
          <StatusBadge tone="info">{t('look.primaryVoice')}</StatusBadge>
          <Button tone="ghost" size="sm" disabled={!connected || change.isPending}
            onClick={() => change.mutate({ role: 'voice' })}>{t('look.forget')}</Button>
        </div>
        <p>{t('look.voiceScope', { model: choice.model })}</p>
        {saved.url && <SavedVoicePlayer url={saved.url} script={pinned?.detail} createdAt={saved.selection.selectedAt} />}
      </div>}
      {saved.unavailable && <InlineAlert tone="warning">{t('look.loadFailure')}</InlineAlert>}
      {pinned && comparisons.length > 0 && <p>{t('look.sameLine')}</p>}
      {ordered.slice(0, expanded ? undefined : 3).map((take) => (
        <div key={take.id} className="ras-voice-comparison__take">
          <div className="ras-look__actions">
            <strong>{take.voiceChoice!.name}</strong>
            <time dateTime={take.createdAt}>{new Date(take.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time>
          </div>
          <SavedVoicePlayer url={take.previewUrl} script={pinned?.detail === take.detail ? undefined : take.detail} createdAt={take.createdAt} />
          {reusableVoice(take.voiceChoice!) && <Button tone="secondary" size="sm" disabled={!connected || change.isPending}
            onClick={() => change.mutate({ role: 'voice', historyId: take.id })}>
            {t(choice && choice.voiceId === take.voiceChoice?.voiceId && choice.modelKey === take.voiceChoice.modelKey
              ? 'look.newSample' : 'look.remember', { name: take.voiceChoice!.name })}
          </Button>}
        </div>
      ))}
      {takes.length > 3 && <Button tone="ghost" onClick={() => setExpanded(!expanded)}>
        {t(expanded ? 'look.less' : 'look.all', { total: takes.length })}
      </Button>}
      {change.isError && <InlineAlert tone="warning">{t('look.voiceFailure')}</InlineAlert>}
      {change.isSuccess && <span role="status">{t('look.updated')}</span>}
    </section>
  );
}
