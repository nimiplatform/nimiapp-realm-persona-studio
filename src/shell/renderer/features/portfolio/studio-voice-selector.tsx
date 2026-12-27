import { activeSpeechModel, matchedVoice, type SpeechModel, type VoiceChoice } from './voice-choice.js';
import { readSelection } from './studio-identity.js';
import { cloudVoiceModel, preferredSampleVoice, verifyAudition } from '../persona-publication/publication-voice.js';
import { STUDIO_VOICE_CHANGED } from './use-studio-identity.js';
import { StudioModelRecovery } from './studio-model-recovery.js';
import { useStudioConnected, useStudioScope, type StudioScope } from '@renderer/app-shell/studio-scope.js';
import { useCallback, useEffect, useState } from 'react';
import { Button, FieldShell, InlineAlert, SelectField } from '@nimiplatform/kit/ui';
import type { NimiAIConfigOptionsResult } from '@nimiplatform/sdk/ai';
import { getStudioClient } from '../../app-shell/studio-platform.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';

type PresetVoice = Extract<NimiAIConfigOptionsResult, { kind: 'preset-voices' }>['options'][number];

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r012
export function useStudioVoicePresets(personaId?: string) {
  const scope = useStudioScope();
  const connected = useStudioConnected();
  const [voices, setVoices] = useState<readonly PresetVoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [noteUnavailable, setNoteUnavailable] = useState(false);
  const [model, setModel] = useState<SpeechModel>();
  const [preferred, setPreferred] = useState<VoiceChoice>();
  const [recordedEtag, setRecordedEtag] = useState<string>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    function onSlotChange(event: Event) {
      if ((event as CustomEvent<{ slotId: string }>).detail.slotId === 'voice') refresh();
    }
    document.addEventListener('nimi:slot-change', onSlotChange);
    function onChoiceChange(event: Event) {
      if ((event as CustomEvent<string>).detail === personaId) refresh();
    }
    document.addEventListener(STUDIO_VOICE_CHANGED, onChoiceChange);
    return () => {
      document.removeEventListener('nimi:slot-change', onSlotChange);
      document.removeEventListener(STUDIO_VOICE_CHANGED, onChoiceChange);
    };
  }, [personaId, refresh]);
  useEffect(() => {
    let cancelled = false;
    const signal = scope.signal;
    setVoices([]);
    setModel(undefined);
    setPreferred(undefined);
    setRecordedEtag(undefined);
    setNoteUnavailable(false);
    setLoading(true);
    setUnavailable(!connected);
    if (!connected) { setLoading(false); return; }
    void Promise.resolve().then(async () => {
      const before = await activeSpeechModel(scope);
      const [result, saved] = await Promise.all([
        getStudioClient(scope).aiConfig.listOptions({ kind: 'preset-voices', slotId: 'voice' }),
        personaId ? readSelection(scope, personaId, 'voice') : null,
      ]);
      const recorded = !saved && personaId && 'auth' in scope.client
        ? await preferredSampleVoice(scope, personaId).catch(() => {
            signal.throwIfAborted();
            if (!cancelled) setNoteUnavailable(true);
            return undefined;
          })
        : undefined;
      if ((await activeSpeechModel(scope)).revision !== before.revision) throw new Error('Speech configuration changed');
      if (cancelled || signal.aborted) return;
      if (result.kind !== 'preset-voices') throw new Error('Unexpected voice catalogue response.');
      setModel(before);
      setPreferred(saved?.voiceChoice ?? recorded?.value.voice);
      setRecordedEtag(recorded?.etag);
      const counts = new Map<string, number>();
      for (const { voiceId } of result.options) counts.set(voiceId, (counts.get(voiceId) ?? 0) + 1);
      setVoices(result.options.filter(v => v.voiceId.trim() && counts.get(v.voiceId) === 1));
    }).catch(() => {
      if (!cancelled) { setVoices([]); setUnavailable(true); }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [scope, connected, scope.signal, personaId, revision]);
  return { voices, loading, unavailable, refresh, model, preferred, noteUnavailable, recordedEtag };
}

export function useAuditionVoice(personaId?: string) {
  const catalogue = useStudioVoicePresets(personaId);
  const { preferred, model, voices } = catalogue;
  const [manual, setManual] = useState<{ voices: typeof voices; id: string }>();
  const preferredMatches = Boolean(preferred && model && matchedVoice(preferred, model, voices));
  const value = manual?.voices === voices ? manual.id : preferredMatches ? preferred!.voiceId : '';
  const preset = voices.find(item => item.voiceId === value);
  const choice = preset && model
    ? { modelKey: model.key, model: model.name, name: preset.name, voiceId: preset.voiceId }
    : undefined;
  async function verify(captured: StudioScope) {
    if (!choice || !model) return false;
    const note = catalogue.recordedEtag && manual?.voices !== voices && personaId
      ? { personaId, etag: catalogue.recordedEtag } : undefined;
    try {
      await verifyAudition(captured, choice, model.revision, note);
      return !captured.signal.aborted;
    } catch {
      if (!captured.signal.aborted) catalogue.refresh();
      return false;
    }
  }
  return { catalogue, value, choice, expectedRevision: model?.revision, verify,
    choose: (id: string) => setManual({ voices, id }),
    ready: Boolean(choice && !catalogue.loading && !catalogue.unavailable),
  };
}

export function StudioVoiceSelector({ catalogue, value, onChange, disabled = false, dialog = false }: {
  catalogue: Pick<ReturnType<typeof useStudioVoicePresets>, 'voices' | 'loading' | 'unavailable' | 'refresh'> & {
    model?: SpeechModel; preferred?: VoiceChoice; noteUnavailable?: boolean;
  };
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  dialog?: boolean;
}) {
  const { t } = useStudioI18n();
  if (catalogue.loading) {
    return <span role="status">{t('common.loading')}</span>;
  }
  if (catalogue.unavailable || catalogue.voices.length === 0) {
    return (
      <InlineAlert tone="warning" action={
        <div className="flex flex-wrap gap-2">
          <StudioModelRecovery slotId="voice" />
          <Button tone="secondary" size="sm" onClick={catalogue.refresh}>{t('common.retry')}</Button>
        </div>
      }>
        {t('voiceConfig.preset.unavailable')}
      </InlineAlert>
    );
  }
  const { preferred, model } = catalogue;
  const cloud = model && cloudVoiceModel(model.key);
  const mismatch = preferred && model && !matchedVoice(preferred, model, catalogue.voices);
  return (
    <div className="grid gap-2">
    {catalogue.noteUnavailable && <InlineAlert tone="warning" action={<Button size="sm" tone="ghost" onClick={catalogue.refresh}>{t('common.retry')}</Button>}>
      {t('release.presetNoteLookup')}
    </InlineAlert>}
    {mismatch && <InlineAlert tone="warning" action={<StudioModelRecovery slotId="voice" />}>
      {t('look.voiceMismatch', { name: preferred.name, model: preferred.model })}
    </InlineAlert>}
    <FieldShell label={t('voiceConfig.preset.label')} message={t(preferred && !mismatch && value === preferred.voiceId ? 'look.reuseHint' : 'voiceConfig.preset.hint')}>
      <SelectField
        contentLayer={dialog ? 'dialog' : undefined}
        aria-label={t('voiceConfig.preset.label')}
        value={catalogue.voices.some((voice) => voice.voiceId === value) ? value : ''}
        placeholder={t('voiceConfig.preset.choose')}
        options={catalogue.voices.map((voice) => ({
          value: voice.voiceId,
          label: !mismatch && voice.voiceId === preferred?.voiceId ? t('look.preferredOption', { name: voice.name }) : voice.name,
        }))}
        disabled={disabled}
        onValueChange={onChange}
      />
    </FieldShell>
    {cloud && <small className="break-words text-[var(--nimi-text-secondary)]">
      {t('release.presetCost', { provider: cloud.provider, model: cloud.model })}
    </small>}
    </div>
  );
}
