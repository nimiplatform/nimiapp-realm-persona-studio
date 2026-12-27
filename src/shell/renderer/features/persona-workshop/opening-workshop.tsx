import { useId, useState } from 'react';
import { AudioLines, Feather, Sparkles } from 'lucide-react';
import { Button, InlineAlert } from '@nimiplatform/kit/ui';
import { useStudioConnected } from '../../app-shell/studio-scope.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import { useWritingRequest } from '../portfolio/use-writing-request.js';
import { StudioModelRecovery } from '../portfolio/studio-model-recovery.js';
import { StudioVoiceSelector, useAuditionVoice } from '../portfolio/studio-voice-selector.js';
import { buildReviewedVoiceSynthesisPayload } from '../portfolio/media-voice-candidate.js';
import { runStudioVoiceCandidate, type StudioMediaCandidateFailure } from '../portfolio/studio-media-candidate.js';
import { openingPrompt, proposeOpenings, type OpeningContext, type OpeningFailure, type OpeningPair } from './opening-lines.js';

const TEXT_ERRORS = {
  model: 'create.error.aiRouteUnbound',
  invalid: 'opening.invalid',
  truncated: 'create.error.textOutputTruncated',
  filtered: 'create.error.textOutputFiltered',
  unavailable: 'opening.unavailable',
} as const;

const VOICE_ERRORS = {
  'runtime-call-failed': 'assets.error.runtimeVoiceFailed',
  'runtime-payload-invalid': 'assets.error.runtimeVoicePayloadInvalid',
  'runtime-capability-unavailable': 'assets.error.runtimeMediaCandidateUnavailable',
  'runtime-route-unbound': 'assets.error.runtimeVoiceConfigurationUnavailable',
  'runtime-output-malformed': 'assets.error.runtimeVoiceMissingArtifact',
  'runtime-transport-unavailable': 'assets.error.runtimeVoiceTransportUnavailable',
} as const;

function Audition({ greeting, dialog, personaId }: { greeting: string; dialog: boolean; personaId?: string }) {
  const { t } = useStudioI18n();
  const connected = useStudioConnected();
  const { catalogue, value: preset, choose: setPreset, expectedRevision, verify, ready: selected } = useAuditionVoice(personaId);
  const { busy, run, cancel } = useWritingRequest(personaId ?? 'audition');
  const [failure, setFailure] = useState<StudioMediaCandidateFailure | 'changed' | null>(null);
  const [sample, setSample] = useState<{ text: string; url: string; preset: string; revision?: string } | null>(null);
  const ready = connected && selected;
  const current = sample && ready && sample.text === greeting && sample.preset === preset && sample.revision === expectedRevision;

  async function audition() {
    const { payload } = buildReviewedVoiceSynthesisPayload({ scriptText: greeting, presetVoiceId: preset, expectedRevision });
    if (!ready || !payload || busy) return;
    setFailure(null);
    setSample(null);
    await run(async (scope) => {
      try {
        if (!await verify(scope)) {
          if (!scope.signal.aborted) setFailure('changed');
          return;
        }
        const result = await runStudioVoiceCandidate(scope, payload);
        if (scope.signal.aborted) return;
        if (!result.ok) return setFailure(result.failure);
        const url = result.artifacts.find((item) => item.previewUrl)?.previewUrl;
        if (!url) return setFailure('runtime-output-malformed');
        setSample({ text: greeting, url, preset, revision: expectedRevision });
      } catch {
        if (!scope.signal.aborted) setFailure('runtime-call-failed');
      }
    });
  }

  return (
    <div className="ras-opening__panel">
      <StudioVoiceSelector catalogue={catalogue} value={preset} disabled={busy} dialog={dialog}
        onChange={(voice) => { setPreset(voice); setSample(null); setFailure(null); }} />
      {busy ? <div className="ras-opening__actions">
        <span role="status">{t('opening.recording')}</span>
        <Button tone="secondary" size="sm" onClick={cancel}>{t('workshop.idea.stop')}</Button>
      </div> : <Button tone="secondary" size="sm" disabled={!ready || !greeting.trim()}
        onClick={() => void audition()}>{t('opening.synthesize')}</Button>}
      {failure && <InlineAlert tone="warning" action={failure === 'runtime-route-unbound' && <StudioModelRecovery slotId="voice" />}>
        {t(failure === 'changed' ? 'release.presetRecheck' : VOICE_ERRORS[failure])}
      </InlineAlert>}
      {current && <audio aria-label={t('opening.listen')} controls src={sample.url}
        onError={() => { setFailure('runtime-output-malformed'); setSample(null); }} />}
    </div>
  );
}

const SCENES = ['meet', 'busy', 'surprise'] as const;
type Scene = typeof SCENES[number];

export function OpeningWorkshop({ context, onAdopt, dialog = false, personaId }: {
  personaId?: string;
  context: OpeningContext;
  onAdopt: (greeting: string) => void;
  dialog?: boolean;
}) {
  const { t, locale } = useStudioI18n();
  const connected = useStudioConnected();
  const id = useId();
  const [mode, setMode] = useState<'write' | 'listen' | null>(null);
  const [scene, setScene] = useState<Scene>('meet');
  const { busy, run, cancel } = useWritingRequest('openings');
  const [suggestion, setSuggestion] = useState<{ source: string; pair: OpeningPair; original: string } | null>(null);
  const [failure, setFailure] = useState<OpeningFailure | null>(null);
  const hasWriting = [context.identity, context.introduction, context.greeting, context.speaking].some((value) => value.trim());
  const prompt = openingPrompt(context, t(`opening.scene.${scene}Hint`), locale);
  const stale = suggestion?.source !== prompt.userText;
  async function generate() {
    if (busy || !connected || !hasWriting) return;
    setFailure(null);
    await run(async (captured) => {
      const result = await proposeOpenings(captured, prompt, context.greeting);
      if (captured.signal.aborted) return;
      if (result.ok) setSuggestion({ source: prompt.userText, pair: result.pair, original: context.greeting });
      else setFailure(result.failure);
    });
  }
  function choose(greeting: string) {
    if (!suggestion || stale || busy) return;
    onAdopt(greeting);
    const next = openingPrompt({ ...context, greeting }, t(`opening.scene.${scene}Hint`), locale);
    setSuggestion({ ...suggestion, source: next.userText });
    setFailure(null);
  }
  return (
    <section className="ras-opening" aria-label={t('opening.title')}>
      <div className="ras-opening__actions">
        <Button tone={mode === 'write' ? 'primary' : 'secondary'} size="sm"
          aria-expanded={mode === 'write'} aria-controls={id + '-write'} leadingIcon={<Feather size={15} aria-hidden="true" />}
          onClick={() => setMode(mode === 'write' ? null : 'write')}>{t('opening.write')}</Button>
        <Button tone={mode === 'listen' ? 'primary' : 'secondary'} size="sm"
          aria-expanded={mode === 'listen'} aria-controls={id + '-listen'} leadingIcon={<AudioLines size={15} aria-hidden="true" />}
          disabled={!context.greeting.trim() && mode !== 'listen'}
          onClick={() => setMode(mode === 'listen' ? null : 'listen')}>{t('opening.listen')}</Button>
      </div>
      <div id={id + '-write'} hidden={mode !== 'write'}>
        <div className="ras-opening__panel">
          <div className="ras-opening__scenes" role="group" aria-label={t('opening.choose')}>
            {SCENES.map((value) => <button key={value} type="button" aria-pressed={scene === value}
              disabled={busy} onClick={() => { if (scene === value) return; setScene(value); setSuggestion(null); setFailure(null); }}>
              {t(`opening.scene.${value}`)}
            </button>)}
          </div>
          <p>{t(`opening.scene.${scene}Hint`)}</p>
          <p className="ras-opening__hint">{t(hasWriting ? 'opening.hint' : 'opening.needsWriting')}</p>
          <Button size="sm" tone="secondary" disabled={!connected || busy || !hasWriting} loading={busy}
            onClick={() => void generate()} leadingIcon={<Sparkles size={14} aria-hidden="true" />}>
            {t(busy ? 'opening.generating' : 'opening.generate')}
          </Button>
          {busy && <Button size="sm" tone="secondary" onClick={cancel}>{t('workshop.idea.stop')}</Button>}
          {failure && <InlineAlert tone="warning" action={failure === 'model' && <StudioModelRecovery slotId="main" />}>
            {t(TEXT_ERRORS[failure])}
          </InlineAlert>}
          {suggestion && (stale ? <p role="status">{t('opening.changed')}</p> :
            <div aria-live="polite" className="ras-opening__pair">
              {(['original', 'direct', 'detail'] as const).map((style) => {
                const text = style === 'original' ? suggestion.original : suggestion.pair[style];
                const selected = context.greeting === text;
                return (
                  <div key={style} data-selected={selected}>
                    <strong>{t(`opening.${style}`)}</strong>
                    <blockquote>{text || t('opening.empty')}</blockquote>
                    {selected ? <span role="status">{t('opening.current')}</span> :
                      <Button size="sm" tone="secondary" disabled={busy} onClick={() => choose(text)}>
                        {style === 'original' ? t('opening.restore') : t('opening.adopt', { style: t(`opening.${style}`) })}
                      </Button>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div id={id + '-listen'} hidden={mode !== 'listen'}>
        {mode === 'listen' && <Audition personaId={personaId} greeting={context.greeting} dialog={dialog} />}
      </div>
    </section>
  );
}
