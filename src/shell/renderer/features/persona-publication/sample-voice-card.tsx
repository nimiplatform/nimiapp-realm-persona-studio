import { useEffect, useState } from 'react';
import { getNimiShell } from '@nimiplatform/app-shell';
import { Button, FieldShell, InlineAlert, SelectField, StatusBadge } from '@nimiplatform/kit/ui';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import { useStudioScope } from '../../app-shell/studio-scope.js';
import { StudioModelRecovery } from '../portfolio/studio-model-recovery.js';
import { useStudioVoicePresets } from '../portfolio/studio-voice-selector.js';
import { STUDIO_VOICE_CHANGED } from '../portfolio/use-studio-identity.js';
import { reusableVoice, type VoiceChoice } from '../portfolio/voice-choice.js';
import { cloudVoiceModel, readPresetNote, recordSampleVoice, sameVoiceSample, type PresetNote } from './publication-voice.js';
import { delivered, type Plan } from './publication-model.js';
import type { Saved } from './publication-files.js';
import type { Desk } from './publication-client.js';

type Controls = {
  desk: Desk;
  disabled: boolean;
  run: (action: () => Promise<void>, recover?: boolean) => Promise<void>;
};

function PresetPicker({ desk, disabled, onSave, cancel }: Pick<Controls, 'desk' | 'disabled'> & {
  onSave: (choice: VoiceChoice, revision: string) => void;
  cancel: () => void;
}) {
  const { t } = useStudioI18n();
  const { voices, model, loading, unavailable, refresh } = useStudioVoicePresets(desk.persona.id);
  const [selected, setSelected] = useState<{ catalogue: typeof voices; id: string; reviewed: boolean }>();
  const cloud = model && cloudVoiceModel(model.key);
  const options = voices.filter(v => model && reusableVoice({ ...v, modelKey: model.key, model: model.name }));
  const chosen = selected?.catalogue === voices && options.find(v => v.voiceId === selected.id);
  const current = chosen && model ? { name: chosen.name, voiceId: chosen.voiceId, model: model.name, modelKey: model.key } : undefined;

  return <>
    {loading ? <small>{t('release.voiceChecking')}</small> : unavailable || !cloud || !options.length ? <>
      <InlineAlert tone="warning">{t('release.presetNoteCloud')}</InlineAlert>
      <StudioModelRecovery slotId="voice" onRetry={refresh}/>
    </> : <>
      <p>{t('release.presetNoteReceipt')}</p>
      <div><small>{t('release.presetNoteModel')}</small><p>{cloud.provider} · {cloud.model}</p></div>
      <FieldShell label={t('release.presetNoteChoice')}>
        <SelectField aria-label={t('release.presetNoteChoice')} value={current?.voiceId ?? ''}
          placeholder={t('release.presetChoose')} disabled={disabled}
          options={options.map(v => ({ value: v.voiceId, label: v.name.toLowerCase() === v.voiceId.toLowerCase() ? v.name : v.name + ' · ' + v.voiceId }))}
          onValueChange={id => setSelected({ catalogue: voices, id, reviewed: false })} />
      </FieldShell>
      {current && <small>{cloud.dialect} · {current.voiceId}</small>}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" disabled={!current || disabled} checked={Boolean(current && selected?.reviewed)}
          onChange={e => { if (selected) setSelected({ ...selected, reviewed: e.target.checked }); }}/>
        {t('release.presetNoteReview')}
      </label>
    </>}
    <div className="rps-public-buttons">
      <Button size="sm" tone="ghost" disabled={disabled} onClick={cancel}>{t('common.cancel')}</Button>
      {cloud && <Button size="sm" tone="primary" disabled={!current || !selected?.reviewed || disabled}
        onClick={() => { if (selected?.reviewed && current && model) onSave(current, model.revision); }}>{t('release.presetNoteSave')}</Button>}
    </div>
  </>;
}

export function SampleVoiceCard({ desk, plan, disabled, run }: Controls & { plan: Plan }) {
  const { t } = useStudioI18n();
  const scope = useStudioScope();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<Saved<PresetNote> | null>();
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const id = desk.persona.id;
  const samples = desk.official.filter(item => item.role === 'voiceSample');
  const receipt = samples[0]?.receipt;
  useEffect(() => {
    let active = true;
    setEditing(false); setFailed(false); setSaved(undefined); setDone(false);
    if (receipt) void readPresetNote(scope, id).then(result => {
      if (active && !scope.signal.aborted) setSaved(result);
    }).catch(() => { if (active && !scope.signal.aborted) setFailed(true); });
    return () => { active = false; };
  }, [scope, id, receipt]);
  if (desk.files.some(f => f.role === 'voiceSample' && f.selection.voiceChoice && f.selection.sha256 === receipt?.sha256)) return null;
  if (!samples.length || samples.some(item => plan.remove.includes(item.refId))
    || desk.files.some(f => f.role === 'voiceSample' && plan.selected.includes(f.key))) return null;
  const verified = samples.length === 1 && delivered(receipt) && desk.originals?.has(receipt.resourceId) && desk.service === 'available';
  const note = saved?.value;
  const match = note && receipt && note.source.id === id && note.source.worldId === desk.persona.worldId
    && sameVoiceSample(note, receipt) ? note : null;
  const target = match && cloudVoiceModel(match.voice.modelKey);
  function review() {
    const gate = getNimiShell()?.requireRuntime({ feature: t('release.presetIdentity'), action: 'models', slotId: 'voice' });
    if (gate?.ok && gate.scope.client === scope.client && gate.scope.signal === scope.signal) {
      setEditing(true); setDone(false);
    }
  }
  function save(choice: VoiceChoice, configRevision: string) {
    if (!verified || disabled || saved === undefined) return;
    void run(async () => {
      const next = await recordSampleVoice(scope, desk, { choice, configRevision, previousEtag: saved?.etag });
      if (scope.signal.aborted) return;
      setSaved(next); setEditing(false); setDone(true);
      document.dispatchEvent(new CustomEvent(STUDIO_VOICE_CHANGED, { detail: id }));
    }, true);
  }
  return <section className="rps-public-section rps-sample-preset" aria-label={t('release.presetIdentity')}>
    <div className="rps-public-row"><h3>{t('release.presetIdentity')}</h3>
      <StatusBadge tone="neutral">{t('release.presetPlaybackOnly')}</StatusBadge></div>
    {failed ? <InlineAlert tone="warning">{t('release.error.storage')}</InlineAlert>
      : !verified ? <small>{t('release.presetNoteUnverified')}</small>
        : saved === undefined ? <small>{t('release.voiceChecking')}</small>
          : <>
            {match && target ? <div>
              <small>{t('release.presetLocal')} · {t('release.presetNoteRevision', { number: match.source.revision })}</small>
              <p><strong>{match.voice.name}</strong> · {target.provider} / {target.model}</p>
              <small>{target.dialect} · {match.voice.voiceId}</small>
            </div> : !editing && <p>{t(note ? 'release.presetNoteDrift' : 'release.presetHelp')}</p>}
            <small>{t('release.presetPending')}</small>
            {done && <small role="status">{t('release.presetNoteSaved')}</small>}
            {editing ? <PresetPicker desk={desk} disabled={disabled} onSave={save} cancel={() => setEditing(false)} />
              : <div className="rps-public-buttons"><Button size="sm" tone="secondary" disabled={disabled} onClick={review}>
                {t(match ? 'release.presetNoteEdit' : 'release.presetNoteStart')}</Button></div>}
          </>}
  </section>;
}
