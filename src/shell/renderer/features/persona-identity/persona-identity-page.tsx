import { personaPath, usePersonaId } from '@renderer/app-shell/persona-route.js';
import { StudioPictures, VoiceSamples } from './identity-choices.js';
import { useStudioMedia } from '../portfolio/use-studio-identity.js';
import { useWritingRequest } from '../portfolio/use-writing-request.js';
import { SavedVoicePlayer } from '../portfolio/saved-voice-player.js';
import { useLocalCreativeAssetHistory, type LocalCreativeAssetHistoryState } from '../portfolio/use-local-creative-asset-history.js';
import { StudioModelRecovery } from '../portfolio/studio-model-recovery.js';
import { useStudioConnected, useStudioScope } from '@renderer/app-shell/studio-scope.js';
// @nimi-authority: rule.realm-persona-studio.asset.r003
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Image, Mic2, PlayCircle } from 'lucide-react';
import { Avatar, Button, FieldShell, InlineAlert, nimiToast, StatusBadge, Surface, TextareaField } from '@nimiplatform/kit/ui';
import {
  PersonaShell,
  useOpenPersonaVisualIdentityEditor,
  useOpenPersonaVoiceEditor,
} from '@renderer/features/persona-detail/persona-shell.js';
import { synthesizeReviewedVoiceDemo, type RuntimeVoiceDemoSynthesisResult } from '@renderer/features/portfolio/portfolio-client.js';
import { appendLocalCreativeAssetHistory, voiceSampleScript } from '@renderer/features/portfolio/creative-asset-history.js';
import { buildReviewedVoiceDemoCandidatePayload, type VoiceDemoCandidateInput } from '@renderer/features/portfolio/media-voice-candidate.js';
import type { OwnerPortfolioPersonaDetail, SettingField } from '@renderer/features/portfolio/portfolio-data.js';
import { useStudioI18n } from '@renderer/i18n/use-studio-i18n.js';
import { StudioVoiceSelector, useAuditionVoice } from '../portfolio/studio-voice-selector.js';

function translateVoiceFailure(
  result: Extract<RuntimeVoiceDemoSynthesisResult, { ok: false }>,
  t: ReturnType<typeof useStudioI18n>['t'],
): string {
  if (result.failure === 'runtime-payload-invalid') return t('assets.error.runtimeVoicePayloadInvalid');
  if (result.failure === 'runtime-transport-unavailable') return t('assets.error.runtimeVoiceTransportUnavailable');
  if (result.failure === 'runtime-route-unbound') return t('assets.error.runtimeVoiceConfigurationUnavailable');
  if (result.failure === 'runtime-capability-unavailable') {
    return t('assets.error.runtimeMediaCandidateUnavailable');
  }
  if (result.failure === 'runtime-output-malformed' || result.failure === 'runtime-output-missing') {
    return t('assets.error.runtimeVoiceMissingArtifact');
  }
  return t('assets.error.runtimeVoiceFailed');
}

function createVoiceDraft(persona: OwnerPortfolioPersonaDetail): VoiceDemoCandidateInput {
  return {
    scriptText: persona.greeting.value || persona.bio.value || '',
    presetVoiceId: '',
  };
}

function hasValue(field: SettingField): boolean {
  return field.status === 'available' && field.value.trim().length > 0;
}

function VisualIdentitySection({ persona, history }: { persona: OwnerPortfolioPersonaDetail; history: LocalCreativeAssetHistoryState }) {
  const { t } = useStudioI18n();
  const openVisualIdentityEditor = useOpenPersonaVisualIdentityEditor();
  const portrait = useStudioMedia(persona.id, 'portrait', 'display');
  const cover = useStudioMedia(persona.id, 'cover', 'display');
  const coverAvailable = hasValue(persona.profileCoverUrl);
  const coverSourceGap = persona.profileCoverUrl.status === 'source-unavailable';

  return (
    <Surface tone="card" padding="lg" className="ras-radius-xl">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar
            src={portrait.url || persona.avatarUrl}
            alt={persona.displayName.value || t('persona.header.personaCharacterAlt')}
            size="lg"
            shape="circle"
            tone="accent"
            fallback={<span className="text-2xl font-semibold">{(persona.displayName.value || persona.id).charAt(0).toUpperCase()}</span>}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Image size={17} strokeWidth={1.8} aria-hidden="true" />
              <h2 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{t('identity.visual.title')}</h2>
            </div>
            <p className="m-0 mt-1 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
              {t('identity.visual.description')}
            </p>
          </div>
        </div>
        <Button tone="primary" onClick={openVisualIdentityEditor}>
          {t('identity.visual.open')}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <StatusBadge tone={portrait.url || persona.avatarUrl ? 'success' : 'neutral'}>
          {portrait.url ? t(portrait.boundOriginal ? 'release.linkedAvatar' : 'look.portrait') : persona.avatarUrl ? t('identity.visual.avatarSet') : t('identity.visual.avatarMissing')}
        </StatusBadge>
        <StatusBadge tone={cover.url || coverAvailable ? 'success' : coverSourceGap ? 'warning' : 'neutral'}>
          {cover.url ? t(cover.boundOriginal ? 'release.linkedCover' : 'look.cover') : coverAvailable
            ? t('identity.visual.coverAvailable')
            : coverSourceGap
              ? t('identity.visual.coverSourceUnavailable')
              : t('identity.visual.coverMissing')}
        </StatusBadge>
      </div>
      <p className="ras-look-note">{t('look.private')}</p>
      {(portrait.unavailable || cover.unavailable) && <InlineAlert tone="warning">{t('look.loadFailure')}</InlineAlert>}
      <StudioPictures personaId={persona.id} records={history.records} />
    </Surface>
  );
}

function VoiceDemoSection({ persona, history }: { persona: OwnerPortfolioPersonaDetail; history: LocalCreativeAssetHistoryState }) {
  const scope = useStudioScope();
  const connected = useStudioConnected();
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const openVoiceEditor = useOpenPersonaVoiceEditor();
  const [scriptText, setScriptText] = useState(() => createVoiceDraft(persona).scriptText);
  const { catalogue: voices, value: presetVoiceId, choose, ready: voiceReady, choice, expectedRevision, verify } = useAuditionVoice(persona.id);
  const draft = useMemo(() => ({ scriptText, presetVoiceId, expectedRevision }), [scriptText, presetVoiceId, expectedRevision]);
  const [result, setResult] = useState<RuntimeVoiceDemoSynthesisResult | null>(null);
  const { run, busy: isSynthesizing, cancel } = useWritingRequest(persona.id);
  const latest = history.records.find((record) => record.kind === 'voice-demo-candidate');
  const [synthesisFailed, setSynthesisFailed] = useState(false);
  const payload = useMemo(() => buildReviewedVoiceDemoCandidatePayload(draft, persona), [persona, draft]);
  const previewUrl = result?.ok ? result.runtime.previewUrls[0] || '' : '';
  const voiceConfigured = Boolean(persona.voice?.voiceId || persona.voice?.description || persona.voice?.speechModelId);

  async function synthesizeVoiceDemo() {
    if (!voiceReady || isSynthesizing) return;
    setResult(null);
    setSynthesisFailed(false);
    await run(async (captured) => {
      if (!await verify(captured)) {
        if (!captured.signal.aborted) nimiToast.danger(t('release.presetRecheck'));
        return;
      }
      let next: RuntimeVoiceDemoSynthesisResult;
      try {
        next = await synthesizeReviewedVoiceDemo(captured, draft, persona);
      } catch {
        if (!captured.signal.aborted) setSynthesisFailed(true);
        return;
      }
      if (captured.signal.aborted) return;
      setResult(next);
      if (next.ok) {
        nimiToast.success(t('voiceConfig.generated'));
        const persisted = await appendLocalCreativeAssetHistory(scope, persona.id, {
          sourceContentHash: persona.contentHash,
          kind: 'voice-demo-candidate',
          sourceKind: 'generated',
          reviewState: 'candidate-only',
          label: 'assets.history.voiceDemoCandidate',
          source: next.source,
          ...(next.runtime.previewUrls[0] ? { previewUrl: next.runtime.previewUrls[0] } : {}),
          detail: draft.scriptText.trim(),
          voiceChoice: choice,
          artifactIds: next.runtime.artifactIds,
          ...(next.runtime.traceId ? { traceId: next.runtime.traceId } : {}),
        });
        if (!captured.signal.aborted && !persisted.ok) {
          nimiToast.danger(t('assets.history.persistFailed'));
        }
      } else {
        if (
          next.failure === 'runtime-capability-unavailable'
          || next.failure === 'runtime-route-unbound'
          || next.failure === 'runtime-transport-unavailable'
        ) {
          nimiToast.info(translateVoiceFailure(next, t));
        } else {
          nimiToast.danger(translateVoiceFailure(next, t));
        }
      }
    });
  }

  return (
    <div className="ras-audition-grid">
      <Surface tone="card" padding="lg" className="ras-radius-xl ras-audition-form">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Mic2 size={19} strokeWidth={1.8} aria-hidden="true" />
            <h2 className="m-0 text-[length:var(--nimi-type-body-size)] font-semibold">{t('voiceConfig.demo.title')}</h2>
            <StatusBadge tone={voiceConfigured ? 'success' : 'neutral'}>
              {voiceConfigured ? t('identity.voice.configured') : t('identity.voice.notConfigured')}
            </StatusBadge>
          </div>
          <Button tone="secondary" onClick={openVoiceEditor}>
            {t('assets.overview.editVoice')}
          </Button>
        </div>
        <p className="m-0 mt-2 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
          {t('voiceConfig.demo.description')}
        </p>
        {latest && !latest.voiceChoice && !previewUrl && (
          <div className="ras-latest-voice">
            <strong>{t('workshop.voice.latest')}</strong>
            <SavedVoicePlayer url={latest.previewUrl} createdAt={latest.createdAt} script={voiceSampleScript(latest)} />
          </div>
        )}
        {history.unavailable && <InlineAlert tone="warning">{t('assets.history.unavailable')}</InlineAlert>}
        <StudioVoiceSelector catalogue={voices} value={draft.presetVoiceId} disabled={isSynthesizing}
          onChange={(presetVoiceId) => { choose(presetVoiceId); setResult(null); }} />
        <FieldShell label={t('voiceConfig.script.label')} message={t('voiceConfig.script.message')}>
          <TextareaField
            value={draft.scriptText}
            rows={5}
            readOnly={isSynthesizing}
            placeholder={t('voiceConfig.script.placeholder')}
            onChange={(event) => {
              setScriptText(event.currentTarget.value);
              setResult(null);
            }}
          />
        </FieldShell>
        {!draft.scriptText.trim() && <InlineAlert tone="warning">{t('voiceConfig.scriptRequired')}</InlineAlert>}
        <div className="mt-3 flex flex-wrap gap-3">
          <Button
            tone="primary"
            disabled={!connected || !payload.changed || !voiceReady || isSynthesizing}
            loading={isSynthesizing}
            onClick={() => void synthesizeVoiceDemo()}
          >
            {t('voiceConfig.generate')}
          </Button>
          {isSynthesizing && <>
            <span role="status">{t('opening.recording')}</span>
            <Button tone="secondary" onClick={cancel}>{t('workshop.idea.stop')}</Button>
          </>}
          <Button tone="secondary" onClick={() => navigate(`${personaPath(persona.id)}/posts/manage`)}>
            {t('voiceConfig.openDraftBox')}
          </Button>
        </div>
        {previewUrl ? (
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-2 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
              <PlayCircle size={16} strokeWidth={1.8} aria-hidden="true" />
              {t('voiceConfig.playback')}
            </div>
            <audio src={previewUrl} controls className="w-full" />
          </div>
        ) : null}
        {synthesisFailed && <InlineAlert tone="danger">{t('assets.error.runtimeVoiceFailed')}</InlineAlert>}
        {result && !result.ok ? (
          <InlineAlert tone="danger" className="mt-3" action={result.failure === 'runtime-route-unbound' && <StudioModelRecovery slotId="voice" />}>
            {translateVoiceFailure(result, t)}
          </InlineAlert>
        ) : null}
      </Surface>

      <Surface tone="card" padding="md" className="content-start">
        <VoiceSamples personaId={persona.id} records={history.records} />
        <details className="ras-voice-notes">
        <summary>{t('voiceConfig.boundary.title')}</summary>
        <p className="m-0 mt-2 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
          {t('voiceConfig.boundary.description')}
        </p>
        <InlineAlert tone="info" className="mt-3">
          {t('voiceConfig.boundary.alert')}
        </InlineAlert>
        </details>
      </Surface>
    </div>
  );
}

function IdentityBody({ persona }: { persona: OwnerPortfolioPersonaDetail }) {
  const history = useLocalCreativeAssetHistory(persona.id);

  return (
    <>
      <VisualIdentitySection persona={persona} history={history} />
      <VoiceDemoSection key={persona.id} persona={persona} history={history} />
    </>
  );
}

export function PersonaIdentityPage() {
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
    <PersonaShell personaId={personaId} current="identity">
      {(persona) => <IdentityBody persona={persona} />}
    </PersonaShell>
  );
}
