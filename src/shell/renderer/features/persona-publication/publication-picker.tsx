import { useRef, useState } from 'react';
import { Button, DialogTitle, InlineAlert, OverlayShell } from '@nimiplatform/kit/ui';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '../../i18n/studio-copy.js';
import { importRoles, type ImportRole } from './publication-files.js';
import { acceptImage, acceptSample, localPick, type LocalPick } from './publication-intake.js';
import { PublicationError, type PublicationProblem } from './publication-model.js';
import { useMediaURL } from './publication-preview.js';

type Selected = { value: LocalPick; ready: boolean; failure?: PublicationProblem };
function FileSlot({ role, item, change }: { role: ImportRole; item?: Selected; change: (item?: Selected) => void }) {
  const { t } = useStudioI18n();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<PublicationProblem>();
  const url = useMediaURL(item?.value.file);
  const audio = role === 'voiceSample';
  const name = t('release.role.' + role as StudioCopyKey);
  const accept = (file?: File) => {
    setProblem(undefined);
    try { change(file ? {value: localPick(role, file), ready:false} : undefined); }
    catch (error) {
      change(undefined);
      setProblem(error instanceof PublicationError ? error.problem : 'fileUnreadable');
    }
  };
  const mark = (ok: boolean) => {
    if (!item) return;
    change({value:item.value, ready:ok, ...(!ok && {failure:'fileUnreadable' as const})});
  };
  const error = problem ?? item?.failure;
  return <section className="rps-intake-slot">
    <div className="rps-public-row">
      <strong>{name}</strong>
      <input ref={input} type="file" hidden aria-label={name} accept={audio ? acceptSample : acceptImage}
        onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value=''; if (file) accept(file); }}/>
      <div className="rps-public-buttons">
        {item && <Button size="sm" tone="ghost" onClick={() => accept()}>{t('release.clearOriginal')}</Button>}
        <Button size="sm" tone="secondary" onClick={() => input.current?.click()}>
          {t(item ? 'release.changeOriginal' : audio ? 'release.importSample' : 'release.importImage')}
        </Button>
      </div>
    </div>
    {item && url && <div className="rps-intake-preview">
      {audio ? <audio src={url} key={url} controls preload="metadata" aria-label={name} onLoadedMetadata={e => mark(e.currentTarget.duration > 0 && Number.isFinite(e.currentTarget.duration))} onError={() => mark(false)} />
        : <img src={url} key={url} alt={name} onLoad={() => mark(true)} onError={() => mark(false)}/>}
      <small>{item.value.file.name}</small>
    </div>}
    {error && <InlineAlert tone="warning">{t('release.error.'+error as StudioCopyKey)}</InlineAlert>}
  </section>;
}

export function PublicationPicker({ title, close, accept }: {title: string; close: () => void; accept: (picks: LocalPick[]) => void}) {
  const { t } = useStudioI18n();
  const [files, setFiles] = useState<Partial<Record<ImportRole, Selected>>>({});
  const chosen = importRoles.flatMap(role => files[role] ?? []);
  return <OverlayShell open kind="dialog" size="md" onClose={close} contentClassName="rps-public-dialog">
    <DialogTitle>{t('release.importFiles')}</DialogTitle>
    <p><strong>{title}</strong> · {t('release.importHint')}</p>
    {importRoles.map(role => <FileSlot key={role} role={role} item={files[role]}
      change={value => setFiles(previous => ({...previous,[role]:value}))}/>)}
    <small>{t('release.importNotes')}</small>
    <div className="rps-public-buttons">
      <Button tone="secondary" onClick={close}>{t('common.cancel')}</Button>
      <Button disabled={!chosen.length || chosen.some(item => !item.ready)} onClick={() => accept(chosen.map(item => item.value))}>
        {t('release.addOriginals')}
      </Button>
    </div>
  </OverlayShell>;
}
