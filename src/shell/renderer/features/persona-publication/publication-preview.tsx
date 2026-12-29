import { personaPath } from '@renderer/app-shell/persona-route.js';
import { type ReactNode, useEffect, useState } from 'react';
import { CheckCircle2, CircleDashed, CircleAlert, PencilLine, Globe2, Volume2 } from 'lucide-react';
import { Button } from '@nimiplatform/kit/ui';
import { useNavigate } from 'react-router-dom';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '../../i18n/studio-copy.js';
import { normalizeDisplaySafeHttpsUrl } from '../portfolio/persona-external-ref.js';
import { planFrom, chosenFiles, retainedRefs, compareIds, writingReady, publicMediaReady,
  type Official, type Plan, type Role, type StudioFile } from './publication-model.js';
import type { Desk } from './publication-client.js';

export function useMediaURL(file?: Blob) {
  const [state, set] = useState<{ file: Blob; url: string }>();
  useEffect(() => {
    if (!file) { set(undefined); return; }
    const url = URL.createObjectURL(file);
    set({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return state?.file === file ? state?.url : undefined;
}

export function previewFile(desk: Desk, plan: Plan, role: Role) {
  const chosen = chosenFiles(desk, plan).find(f => f.role === role);
  if (chosen) return chosen;
  const official = retainedRefs(desk, plan).find(item => item.role === role);
  if (!official?.receipt?.ready) return;
  return desk.files.find(file => file.role === role && file.selection.sha256 === official.receipt?.sha256);
}

function GalleryImage({ blob, label }: { blob: Blob; label: string }) {
  const url = useMediaURL(blob);
  return url ? <figure><img src={url} alt={label}/><figcaption>{label}</figcaption></figure> : null;
}

function previewAvatar(desk: Desk, files: StudioFile[], refs: Official[]): { blob?: Blob; pending?: boolean } | undefined {
  const chosen = files.find(file => file.role === 'avatar');
  if (chosen) return chosen;
  const designated = desk.persona.profile.presentation.avatarResourceRef;
  const avatar = refs.find(r => r.refId === designated &&
    (r.role === 'avatar' || r.role === 'referenceImage' || r.role === 'portrait')) ?? refs.find(r => r.role === 'avatar');
  if (avatar) return { blob: desk.originals?.get(avatar.refId) };

  // The public card takes the first reference in saved order. New files
  // acquire that order only once their resource IDs are available.
  const references = refs.filter(r => r.role === 'referenceImage')
    .map(r => ({ refId: r.refId, blob: desk.originals?.get(r.refId) }));
  const additions = files.filter(file => file.role === 'referenceImage');
  if (!references.length && additions.length === 1) return additions[0];
  for (const file of additions) {
    const refId = desk.states.get(file.key)?.receipt?.resourceId;
    if (!refId) return { pending: true };
    references.push({ refId, blob: file.blob });
  }
  if (references.length) return additions.length ? references.sort(compareIds)[0] : references[0];
  const portrait = refs.find(r => r.role === 'portrait');
  return portrait ? { blob: desk.originals?.get(portrait.refId) } : files.find(file => file.role === 'portrait');
}

// Public cards take the first matching external image in profile order.
// Describe that choice without requesting the URL or showing its contents.
function externalArtworkHint(desk: Desk, slot: 'avatar' | 'profileCover'): StudioCopyKey | undefined {
  const kinds = slot === 'avatar' ? ['avatar', 'referenceimage', 'portrait'] : ['profilecover', 'cover'];
  const link = desk.persona.profile.assets.externalRefs?.find(ref =>
    kinds.includes(ref.kind.trim().toLowerCase()) && /^https?:\/\//i.test(ref.uri.trim()));
  if (!link) return;
  if (!normalizeDisplaySafeHttpsUrl(link.uri)) {
    return slot === 'avatar' ? 'release.avatarLinkUnavailable' : 'release.coverLinkUnavailable';
  }
  if (slot === 'profileCover') return 'release.coverLink';
  switch (link.kind.trim().toLowerCase()) {
    case 'portrait': return 'release.avatarPortraitLink';
    case 'referenceimage': return 'release.avatarReferenceLink';
    default: return 'release.avatarLink';
  }
}

export function VisitorPreview({ desk, plan }: { desk: Desk; plan: Plan }) {
  const { t } = useStudioI18n();
  const { persona: { profile } } = desk;
  const [current, setCurrent] = useState(false);
  const compare = desk.official.length > 0 && (plan.selected.length > 0 || plan.remove.length > 0);
  const readingCurrent = current && compare;
  const shown = readingCurrent ? { ...planFrom(desk), selected: [] } : plan;
  const ref = retainedRefs(desk, shown);
  const files = chosenFiles(desk, shown);
  const image = previewAvatar(desk, files, ref);
  const avatar = useMediaURL(image?.blob);
  const avatarHint = image ? image.pending ? 'release.avatarPending' : undefined : externalArtworkHint(desk, 'avatar');
  const selectedCover = files.find(file => file.role === 'profileCover');
  const boundCover = ref.find(r => r.role === 'profileCover' && r.refId === profile.presentation.profileCoverResourceRef)
    ?? ref.find(r => r.role === 'profileCover');
  const cover = useMediaURL(selectedCover?.blob ?? (boundCover && desk.originals?.get(boundCover.refId)));
  const coverHint = selectedCover || boundCover ? undefined : externalArtworkHint(desk, 'profileCover');
  const voice = previewFile(desk, shown, 'voiceSample');
  const boundVoice = ref.find(r => r.role === 'voiceSample');
  const url = useMediaURL(voice?.blob ?? (boundVoice && desk.originals?.get(boundVoice.refId)));
  const gallery = [
    ...files.filter(f => f.role === 'portrait' || f.role === 'referenceImage'),
    ...ref.flatMap(r => {
      const blob = desk.originals?.get(r.refId);
      return blob && (r.role === 'portrait' || r.role === 'referenceImage') ? [{ key: r.refId, blob, role: r.role }] : [];
    }),
  ];
  return <PublicationCard name={profile.presentation.displayName} handle={profile.identity.handle} world={desk.worldName}
    avatar={avatar} cover={cover} voice={url} readingCurrent={readingCurrent} hasBoundVoice={!!boundVoice}
    hasBoundAvatar={!!image} avatarHint={avatarHint} coverHint={coverHint} greeting={profile.interactionProfile.greeting} summary={profile.identity.summary}
    controls={compare ? <div className="rps-compare" role="group" aria-label={t('release.preview')}>
      <Button size="sm" tone={readingCurrent ? 'primary' : 'ghost'} aria-pressed={readingCurrent} onClick={() => setCurrent(true)}>{t('release.boundView')}</Button>
      <Button size="sm" tone={!readingCurrent ? 'primary' : 'ghost'} aria-pressed={!readingCurrent} onClick={() => setCurrent(false)}>{t('release.candidateView')}</Button>
    </div> : null}>
      {gallery.length > 0 && <div className="rps-public-gallery" aria-label={t('release.gallery')}>
        {gallery.map(f => <GalleryImage key={f.key} blob={f.blob} label={t('release.role.' + f.role as StudioCopyKey)} />)}
      </div>}
      {ref.some(r => r.role && !desk.originals?.has(r.refId)) && <small>{t('release.originalMissing')}</small>}
  </PublicationCard>;
}

type CardProps = {
  name: string; handle?: string | null; world: string;
  summary?: string | null; greeting?: string | null;
  avatar?: string | null; cover?: string | null; voice?: string;
  hasBoundVoice?: boolean; hasBoundAvatar?: boolean; avatarHint?: StudioCopyKey; coverHint?: StudioCopyKey; readingCurrent?: boolean;
  controls?: ReactNode; children?: ReactNode;
};

export function PublicationCard({ name, handle, world, summary, greeting, avatar, cover, voice: url,
  hasBoundAvatar, avatarHint, coverHint, hasBoundVoice, readingCurrent, controls, children }: CardProps) {
  const { t } = useStudioI18n();
  return <article className="rps-public-card" aria-label={t('release.preview')}>
    {controls}
    <div className="rps-public-scene">
      {cover && <img className="rps-public-cover" alt="" src={cover} />}
      <span className="rps-preview-tag">{t(readingCurrent ? 'release.boundView' : 'release.preview')}</span>
      <div className="rps-public-title">
        {avatar ? <img src={avatar} alt={t('release.role.avatar')} /> :
          <span className="rps-public-initial" aria-label={t(avatarHint ?? (hasBoundAvatar ? 'release.noLocal' : 'release.noArtwork'))}>
            {Array.from(name)[0]}
          </span>}
        <div><h2>{name}</h2>
          <p>{[handle && '@' + handle, world].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
    </div>
    <div className="rps-public-content">
      {avatarHint && <small>{t(avatarHint)}</small>}
      {coverHint && <small>{t(coverHint)}</small>}
      <p>{summary || t('release.emptySummary')}</p>
      {greeting && <blockquote>{greeting}</blockquote>}
      {url ? <div className="rps-sample">
        <span><Volume2 size={16} />{t('release.voiceLabel')}</span>
        <audio controls aria-label={t('release.voiceLabel')} preload="metadata" src={url}/>
        <small>{t('release.previewOnly')}</small>
      </div> : <small>{t(hasBoundVoice ? 'release.noLocal' : 'release.noVoice')}</small>}
      {children}
      <small>{t(readingCurrent ? 'release.originalHint' : 'release.previewHint')}</small>
    </div>
  </article>;
}

export function sourceIssue(code: string): StudioCopyKey {
  switch (code) {
    case 'resource_unavailable': case 'resource_not_ready': case 'resource_type_mismatch': case 'resource_purpose_invalid':
    case 'resource_environment_mismatch': case 'resource_not_public': case 'resource_not_published': case 'resource_rendition_unavailable':
    case 'source_not_public': case 'world_not_public': case 'source_withdrawn': case 'world_access_denied': case 'source_invalid':
    case 'profile_incomplete': case 'source_not_ready': case 'character_declaration_missing': case 'world_declaration_missing':
    case 'media_unavailable': case 'dependency_invalid': return 'release.issue.' + code as StudioCopyKey;
    default: return 'release.unknown';
  }
}

export function PublicationChecks({ desk }: { desk: Desk }) {
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const { persona: p, live, worldVisibility } = desk;
  const coverage = p.materializationReadiness;
  const blockers = coverage.blockers.map(item => {
    if (item.path === 'assets.resourceRefs' && item.code === 'required-array-empty') return t('release.coverageMedia');
    if (item.path.includes('interactionModes')) return t('release.coverageModes');
    return t('release.missingField', { path: item.path });
  });
  const ready = coverage.status === 'ready' && !blockers.length;
  const worldBlocked = (!!worldVisibility && worldVisibility !== 'public') || live?.discoveryBlockers.includes('world_not_public') === true;
  const issueText = (list: readonly string[]) => [...new Set(list.map(code => t(sourceIssue(code))))].join(' ');
  function row(title: StudioCopyKey, result: boolean | undefined, summary: string, detail?: string) {
    const Icon = result === true ? CheckCircle2 : result === false ? CircleAlert : CircleDashed;
    return <div className="rps-public-check" data-result={String(result)}>
      <Icon size={16} aria-hidden /><strong>{t(title)}</strong><span>{summary}</span>
      {detail && <small>{detail}</small>}
    </div>;
  }
  return <section className="rps-public-section" aria-label={t('release.checks')}>
    <h3>{t('release.editionReview')}</h3>
    {row('release.writing', writingReady(p), t(writingReady(p) ? 'release.valid' : 'release.invalid'))}
    {row('release.coverage', ready, t(ready ? 'release.ok' : 'release.incomplete'), blockers.join(' '))}
    {row('release.delivery', desk.official.length === 0 ? undefined : live && publicMediaReady(desk),
      t(!desk.official.length ? 'release.noFiles' : !live ? 'release.unknown' : publicMediaReady(desk) ? 'release.ok' : 'release.unverified'),
      live && issueText(live.publicMediaIssues.map(issue => issue.code)))}
    {row('release.discovery', worldBlocked || p.visibility !== 'public' ? false : live && !live.discoveryBlockers.length,
      t(worldBlocked ? 'release.issue.world_not_public' : p.visibility !== 'public' ? 'release.sourceNotPublic'
        : !live ? 'release.unknown' : live.discoveryBlockers.length ? 'release.invalid' : 'release.available'),
      live && issueText(live.discoveryBlockers.filter(c => c === 'source_withdrawn')))}
    {row('release.packet', live && !live.packetBlockers.length,
      t(!live ? 'release.unknown' : live.packetBlockers.length ? 'release.invalid' : 'release.ok'),
      live?.packetBlockers.length ? issueText(live.packetBlockers) : t('release.packetNote'))}
    {(worldBlocked || !worldVisibility) && <div className="rps-public-world">
      <Globe2 size={17} />
      <p>{t(worldVisibility === 'system' ? 'release.systemHint' : worldVisibility ? 'release.worldHint' : 'settings.worldUnavailable',
        { world: desk.worldName || t('release.world') })}</p>
      <Button size="sm" tone="secondary" onClick={() => navigate(personaPath(p.id) + '/settings', { state: { focusWorld: true } })}>
        {t('release.move')}
      </Button>
    </div>}
  </section>;
}

export function WritingSummary({ desk }: { desk: Desk }) {
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const writing = desk.persona.lorebookDeclaration;
  return <section className="rps-public-section">
    <div className="rps-public-row">
      <h3>{t('release.source')}</h3>
      <Button size="sm" tone="ghost" leadingIcon={<PencilLine size={14} />}
        onClick={() => navigate(personaPath(desk.persona.id) + '/settings')}>{t('release.edit')}</Button>
    </div>
    <dl className="rps-writing-review">
      {([['release.identity', writing?.identity], ['release.behavior', writing?.behavior.join('\n')],
        ['release.speaking', writing?.speaking.join('\n')], ['release.boundaries', writing?.immutableBoundaries.join('\n')]] as const)
        .map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value || t('common.notSet')}</dd></div>)}
    </dl>
    {!!desk.persona.profile.authoring.notes?.length && <details>
      <summary>{t('release.notes')}</summary><p>{desk.persona.profile.authoring.notes.join('\n')}</p>
    </details>}
  </section>;
}
