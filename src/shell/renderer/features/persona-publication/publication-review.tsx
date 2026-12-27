import { useState } from 'react';
import { getNimiShell } from '@nimiplatform/app-shell';
import { Button } from '@nimiplatform/kit/ui';
import { useStudioScope } from '../../app-shell/studio-scope.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '../../i18n/studio-copy.js';
import { useStudioVoicePresets } from '../portfolio/studio-voice-selector.js';
import { matchedVoice, type VoiceChoice } from '../portfolio/voice-choice.js';
import { previewFile } from './publication-preview.js';
import type { Desk } from './publication-client.js';
import { planFrom, type Plan } from './publication-model.js';

function VoiceMatch({ id, voice }: { id: string; voice: VoiceChoice }) {
  const { t } = useStudioI18n();
  const { loading, unavailable, model, voices } = useStudioVoicePresets(id);
  return <small role="status">{t(loading ? 'release.voiceChecking' : unavailable || !model ? 'release.voiceUnknown'
    : matchedVoice(voice, model, voices) ? 'release.voiceMatch' : 'release.voiceChanged')}</small>;
}

export function VoiceReview({ desk, plan }: { desk: Desk; plan: Plan }) {
  const { t } = useStudioI18n();
  const scope = useStudioScope();
  const [check, request] = useState<{ key: string; count: number; available: boolean }>();
  const file = previewFile(desk, plan, 'voiceSample');
  const voice = file?.selection.voiceChoice;
  if (!file || !voice) return null;
  const key = file.key + '-' + file.selection.sha256;
  function verify() {
    const gate = getNimiShell()?.requireRuntime({ feature: t('release.voiceCheck'), action: 'models', slotId: 'voice' });
    const available = !!gate?.ok && gate.scope.client === scope.client && gate.scope.signal === scope.signal;
    request(last => ({ key, available, count: (last?.count ?? 0) + 1 }));
  }
  return <section className="rps-public-section rps-voice-review">
    <div className="rps-public-row"><h3>{t('release.voiceReview')}</h3>
      <Button size="sm" tone="secondary" onClick={verify}>{t('release.voiceCheck')}</Button></div>
    <div><strong>{voice.name}</strong> · {voice.model}</div>
    {check?.key === key ? (check.available
      ? <VoiceMatch key={check.count} id={desk.persona.id} voice={voice} /> : <small role="status">{t('release.voiceUnknown')}</small>)
      : <small>{t('release.voiceCheckHint')}</small>}
    {desk.sampleScript && <>
      <p>{desk.sampleScript}</p>
      <small>{desk.sampleScript === desk.persona.profile.interactionProfile.greeting
        ? t('release.sampleGreeting') : t('release.otherLine') + ' ' + t('release.authorSample')}</small>
    </>}
  </section>;
}

export function TextChanges({ desk, plan }: { desk: Desk; plan: Plan }) {
  const { t } = useStudioI18n();
  const previous = planFrom(desk);
  const fields = ([['bodyDescription','release.appearance'],['tone','release.tone'],['cadence','release.cadence']] as const)
    .filter(([field]) => previous[field] !== plan[field].trim());
  if (!fields.length) return null;
  return <div className="rps-description-diff">{fields.map(([field, label]) => <div key={field}>
    <strong>{t(label)}</strong>
    <p><span>{t('release.previousText')}</span> {previous[field] || t('common.notSet')}</p>
    <p><span>{t('release.newText')}</span> {plan[field].trim() || t('common.notSet')}</p>
  </div>)}</div>;
}

export function DraftComparison({ plan, other }: { plan: Plan; other?: Plan }) {
  const { t } = useStudioI18n();
  return <div className="rps-draft-compare">{([['release.thisDraft', plan], ['release.savedDraft', other]] as const)
    .map(([label, value]) => <div key={label}><strong>{t(label)}</strong>
      {value ? <>
        <p>{t('release.source.' + value.audience as StudioCopyKey)} · {t('release.selectionStats', {count: value.selected.length, removed: value.remove.length})}</p>
        {[value.bodyDescription, value.tone, value.cadence].map((line, i) => <p key={i}>{line || t('common.notSet')}</p>)}
      </> : <p>{t('common.notSet')}</p>}
    </div>)}</div>;
}
