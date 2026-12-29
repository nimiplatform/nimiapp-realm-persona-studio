import { personaPath } from '@renderer/app-shell/persona-route.js';
import { useEffect, useRef, useState } from 'react';
import { getNimiShell, type NimiAppScope } from '@nimiplatform/app-shell';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { getLocalIntegrationProvider } from '@nimiplatform/sdk/app';
import { Button, DialogTitle, InlineAlert, OverlayShell, Surface } from '@nimiplatform/kit/ui';
import { ArrowUpRight, AudioLines, Images, X } from 'lucide-react';
import { useStudioConnected, useStudioScope } from '../../app-shell/studio-scope.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import { useRefreshOwnerPersonaReads } from '../persona-detail/use-persona-detail-query.js';
import type { OwnerPortfolioPersonaDetail } from '../portfolio/portfolio-data.js';
import { SavedVoicePlayer } from '../portfolio/saved-voice-player.js';
import { useStudioMedia } from '../portfolio/use-studio-identity.js';
import { offerRole, type CastingStatus } from './casting-session.js';
import { castingReadiness, readRoleReview, sameRoleReview, type RoleReview } from './role-review.js';
import { prepareRoleEdition, type RoleEdition } from './role-edition.js';
import './casting-card.css';

type Prepared = { review: RoleReview; edition: RoleEdition };

export function CastingCard({ persona }: { persona: OwnerPortfolioPersonaDetail }) {
  const scope = useStudioScope();
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const connected = useStudioConnected();
  const [opened, setOpened] = useState<NimiAppScope>();
  const readiness = castingReadiness(persona.canonical);
  const portrait = useStudioMedia(persona.id, 'portrait');
  const cover = useStudioMedia(persona.id, 'cover');
  const voice = useStudioMedia(persona.id, 'voice');
  const local = Boolean(scope.client.integration && getLocalIntegrationProvider(scope.client));
  function reviewRole() {
    const gate = getNimiShell()?.requireRuntime({ feature: t('cast.title'), action: 'storage' });
    if (gate?.ok && gate.scope.client === scope.client && gate.scope.signal === scope.signal && !scope.signal.aborted) setOpened(gate.scope);
  }
  const needsWriting = readiness === 'writing' || readiness === 'blocked';
  const preview = persona.canonical && {
    persona: persona.canonical,
    selections: { portrait: portrait.selection ?? null, cover: cover.selection ?? null, voice: voice.selection ?? null },
  };
  const loading = portrait.loading || cover.loading || voice.loading;
  const missing = portrait.unavailable || cover.unavailable || voice.unavailable;
  const ready = readiness === 'ready' && connected && !loading && !missing && Boolean(portrait.url)
    && (!cover.selection || Boolean(cover.url)) && (!voice.selection || Boolean(voice.url));
  return <Surface tone="panel" padding="lg" className="ras-cast">
    <div className="ras-cast__head">
      <div>
        <h2>{t('cast.title')}</h2>
        <p>{t(!local ? 'cast.desktop' : loading ? 'common.loadingEllipsis' : missing ? 'look.loadFailure' : readiness === 'blocked' ? 'cast.blocked' : needsWriting ? 'cast.writing'
          : !portrait.selection ? 'cast.portrait' : 'cast.hint')}</p>
      </div>
      {local && !loading && readiness !== 'unavailable' && (needsWriting || missing || !portrait.selection
        ? <Button tone="secondary" size="sm" onClick={() => navigate(personaPath(persona.id) + (needsWriting ? '/settings' : '/identity'))}>
          {t(needsWriting ? 'overview.action.openSettings' : 'overview.action.openIdentity')}
        </Button>
        : <Button size="sm" tone="primary" disabled={!ready} onClick={reviewRole} trailingIcon={<ArrowUpRight size={15} />}>
          {t('cast.preview')}
        </Button>)}
    </div>
    {!loading && <div className="ras-cast__info">
      <Images size={15} aria-hidden="true" />{t(portrait.selection && cover.selection ? 'cast.pictures' : portrait.selection ? 'look.portrait' : 'cast.noPortrait')}
      <AudioLines size={15} aria-hidden="true" />{voice.selection?.voiceChoice?.name ?? t('cast.noVoice')}
    </div>}
    {!loading && portrait.selection && <p className="ras-cast__readiness">{t('cast.localFiles')}</p>}
    {opened && connected && opened.signal === scope.signal && !opened.signal.aborted && preview && ready && <CastingReview
      scope={opened} review={preview} portrait={portrait.url!} cover={cover.url} sample={voice.url} close={() => setOpened(undefined)} />}
  </Surface>;
}

function CastingReview({ scope, review, portrait, cover, sample, close }: {
  scope: NimiAppScope; review: RoleReview; portrait: string; cover: string | null; sample: string | null; close: () => void;
}) {
  const { t } = useStudioI18n();
  const refresh = useRefreshOwnerPersonaReads(review.persona.id);
  const cache = useQueryClient();
  const opening = useRef(review);
  const [prepared, setPrepared] = useState<Prepared>();
  const [navigationFailed, setNavigationFailed] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<CastingStatus | { state: 'preparing' | 'opening' }>({ state: 'preparing' });
  const session = useRef<ReturnType<typeof offerRole> | null>(null);
  const alive = useRef(false);
  const changed = !sameRoleReview(opening.current, review);
  useEffect(() => {
    let canceled = false;
    alive.current = true;
    const original = opening.current;
    async function prepare() {
      const current = await readRoleReview(scope, original.persona.id);
      if (canceled) return;
      if (!sameRoleReview(current, original)) { setResult({ state: 'changed' }); return; }
      const edition = await prepareRoleEdition(scope, current);
      if (!canceled) {
        setPrepared({ review: current, edition });
        setResult({ state: 'stopped' });
      }
    }
    void prepare().catch(() => { if (!canceled) setResult({ state: 'failed' }); });
    return () => {
      canceled = true;
      alive.current = false;
      void session.current?.stop();
      session.current = null;
    };
  }, [scope]);

  useEffect(() => {
    if (changed) void session.current?.stop();
  }, [changed]);

  function start() {
    if (!prepared || changed || session.current || scope.signal.aborted) return;
    setResult({ state: 'opening' });
    try {
      session.current = offerRole(scope, prepared.review, prepared.edition, (status) => {
        if (alive.current) setResult(status);
      });
    } catch { setResult({ state: 'failed' }); }
  }
  async function dismiss() {
    if (stopping) return;
    if (session.current && result.state !== 'stopFailed') {
      setStopping(true);
      const stopped = await session.current.stop();
      if (!alive.current) return;
      if (!stopped) { setStopping(false); return; }
    }
    if (result.state === 'changed' || result.state === 'failed' || changed) {
      void cache.invalidateQueries({ queryKey: ['studio-identity', review.persona.id] });
      void refresh();
    }
    close();
  }
  async function manage() {
    setNavigationFailed(false);
    try {
      const { openDesktopIntent } = await import('@nimiplatform/kit/shell/renderer/bridge');
      scope.signal.throwIfAborted();
      const reply = await openDesktopIntent({ intent: { kind: 'open-integrations' } });
      if (alive.current && reply.status !== 'accepted') setNavigationFailed(true);
    } catch { if (alive.current) setNavigationFailed(true); }
  }

  const role = prepared?.edition.role;
  const state = changed && result.state !== 'stopFailed' ? 'changed' : result.state;
  const offering = ['waiting', 'request', 'read', 'copied', 'checked', 'opening'].includes(state);
  const failure = ['changed', 'failed', 'stopFailed'].includes(state);
  const notice = state === 'stopped' ? null : t(`cast.status.${state}`, {
    app: 'app' in result ? result.app : '',
    item: 'role' in result ? t(`cast.file.${result.role}`) : '',
  });
  return <OverlayShell open kind="dialog" size="md" onClose={dismiss} contentClassName="ras-cast-dialog">
    <div className="ras-cast__head">
      <DialogTitle>{t('cast.reviewTitle', { name: opening.current.persona.profile.presentation.displayName })}</DialogTitle>
      <Button size="sm" tone="ghost" aria-label={t('common.close')} onClick={dismiss}><X size={17} /></Button>
    </div>
    {role && !changed && <>
      <div className="ras-cast__art">
        {cover && <img className="ras-cast__cover" src={cover} alt={t('look.cover')} />}
        <img className="ras-cast__face" src={portrait} alt={t('look.portrait')} />
        <div><strong>{role.name}</strong><span>{t('cast.revision', { number: role.revision })}</span></div>
      </div>
      <p>{role.identity}</p>
      {role.voice && sample && review.selections.voice ?
        <div>
          <strong>{role.voice.name} · {role.voice.model}</strong>
          <SavedVoicePlayer url={sample} createdAt={review.selections.voice.selectedAt} />
        </div> : <p>{t('cast.noVoice')}</p>}
      <details>
        <summary>{t('cast.direction')}</summary>
        <dl>
          {([['overview.preview.publicDescription', [role.summary]], ['workshop.preview.greeting', [role.greeting]],
            ['workshop.character.behaviorText', role.behavior], ['workshop.character.speakingText', role.speaking],
            ['workshop.character.boundariesText', role.boundaries]] as const).map(([key, lines]) =>
            <div key={key}><dt>{t(key)}</dt><dd>{lines.join('\n') || t('common.notSet')}</dd></div>)}
        </dl>
      </details>
    </>}
    {failure && notice ? <InlineAlert tone="warning">{notice}</InlineAlert> : offering ?
      <div className="ras-cast__guide">
        <p role="status">{notice}</p>
        {result.state === 'request' ? <div className="ras-cast__decision">
          <p>{t('cast.checkRecipient')}</p>
          <Button tone="primary" size="sm" onClick={() => result.answer(true)}>{t('cast.confirmRecipient')}</Button>
          <Button tone="secondary" size="sm" onClick={() => result.answer(false)}>{t('cast.decline')}</Button>
        </div> : <ol><li>{t('cast.stepOne')}</li><li>{t('cast.stepReturn')}</li></ol>}
        <details>
          <summary>{t('cast.permission')}</summary>
          <p>{t('cast.stepTwo')}</p>
          <Button tone="secondary" size="sm" onClick={() => void manage()}>{t('cast.manage')}</Button>
          {navigationFailed && <p role="status">{t('cast.openFailed')}</p>}
        </details>
      </div> : <p role="status">{notice ?? t('cast.consent')}</p>}
    <div className="ras-cast__foot">
      {offering && <span>{t('cast.keepOpen')}</span>}
      <Button tone="secondary" size="sm" loading={stopping} onClick={dismiss}>{t(offering ? 'cast.stop' : 'common.close')}</Button>
      {!offering && !failure && <Button size="sm" tone="primary" disabled={!prepared} onClick={start}>{t('cast.start')}</Button>}
    </div>
  </OverlayShell>;
}
