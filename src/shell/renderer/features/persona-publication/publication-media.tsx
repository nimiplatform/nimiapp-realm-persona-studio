import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, DialogTitle, OverlayShell } from '@nimiplatform/kit/ui';
import { AudioLines, Image as ImageIcon, LockKeyhole, Globe2 } from 'lucide-react';
import { useStudioScope } from '../../app-shell/studio-scope.js';
import { localOriginal } from './publication-files.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import { type StudioCopyKey } from '../../i18n/studio-copy.js';
import { type Desk } from './publication-client.js';
import { type TransferAction, expired, transferAction } from './publication-commands.js';
import { type MediaReceipt, type StudioFile, type Access, type Plan, retainedRefs, chosenFiles, chooseEditionFile, delivered } from './publication-model.js';
import { TextChanges } from './publication-review.js';
import { sourceIssue, useMediaURL } from './publication-preview.js';

export type Decision = { kind: 'transfer'; action: TransferAction; file: StudioFile } |
  { kind: 'access'; receipt: MediaReceipt; target: Access } | { kind: 'commit' } | { kind: 'restrictProfile' };

const transferLabels = { prepare: 'release.store', resume: 'release.resume', cancel: 'release.cancel',
  resend: 'release.resend', restart: 'release.restart' } as const;

export function commitLabel(desk: Desk, plan: Plan): StudioCopyKey {
  if (plan.audience === 'private') return desk.persona.visibility === 'private' ? 'release.privateSave' : 'release.stopWithChanges';
  if (plan.audience === 'unlisted') return 'release.unlist';
  return desk.persona.visibility === 'public' ? 'release.update' : 'release.publish';
}

export function mediaStatus(receipt?: MediaReceipt): StudioCopyKey {
  if (!receipt) return 'release.localFile';
  if (receipt.uploadState === 'CANCELED') return 'release.canceled';
  if (receipt.deliveryState === 'REVOKING') return 'release.revoking';
  if (receipt.deliveryState === 'REVOKED') return 'release.revoked';
  if (receipt.uploadState === 'FAILED' || receipt.deliveryState === 'FAILED') return 'release.failed';
  if (expired(receipt)) return 'release.expired';
  if (receipt.uploadState === 'PREPARED') return 'release.readyToSend';
  if (['QUEUED','FREEZING','PROCESSING'].includes(receipt.uploadState)) return 'release.submitted';
  if (receipt.deliveryState === 'PUBLISHING' && receipt.deliveryAccess === 'PUBLIC') return 'release.processingPublic';
  if (receipt.deliveryState === 'UNAVAILABLE') return 'release.unavailableMedia';
  if (receipt.deliveryState === 'READY' && !receipt.ready) return 'release.issue.resource_rendition_unavailable';
  if (!receipt.ready) return 'release.processing';
  if (!delivered(receipt)) return 'release.unverified';
  return receipt.deliveryAccess === 'PUBLIC' ? 'release.public' : 'release.signed';
}

function AccessButton({ receipt, decide }: { receipt: MediaReceipt; decide: (value: Decision) => void }) {
  const { t } = useStudioI18n();
  const makePublic = receipt.deliveryAccess === 'SIGNED';
  if (!delivered(receipt)) return null;
  return <Button size="sm" tone="secondary" leadingIcon={makePublic ? <Globe2 size={14}/> : <LockKeyhole size={14}/>}
    onClick={() => decide({ kind: 'access', receipt: Object.freeze({ ...receipt }), target: makePublic ? 'PUBLIC' : 'SIGNED' })}>
    {t(makePublic ? 'release.makePublic' : 'release.restrict')}
  </Button>;
}

function ReceiptNote({ file }: { file: MediaReceipt }) {
  const { t, locale } = useStudioI18n();
  return <>
    {delivered(file) && <small>{t('release.fileVersion', { number: file.publicationGeneration })}</small>}
    {file.failureCode && <small>{t('release.receiptFailure', {code: file.failureCode})}</small>}
    {file.revocationNotBefore && <small>{t('release.revocation', { time: new Date(file.revocationNotBefore).toLocaleString(locale) })}</small>}
  </>;
}

function Thumbnail({ file }: { file: StudioFile }) {
  const src = useMediaURL(file.role !== 'voiceSample' ? file.blob : undefined);
  return src ? <img className="rps-media-thumb" src={src} alt="" /> :
    <span className="rps-media-thumb"><AudioLines size={18} /></span>;
}

type Props = { pick: () => void; inspectPrior: () => void; desk: Desk; plan: Plan; change: (next: Plan) => void; decide: (value: Decision) => void; disabled: boolean };
export function PublicationMedia({ desk, plan, change, decide, disabled, inspectPrior, pick }: Props) {
  const { t } = useStudioI18n();
  const navigate = useNavigate();
  const selected = chosenFiles(desk, plan);
  const keep = retainedRefs(desk, plan);
  const canTransfer = !disabled && desk.service === 'available';
  return <section className="rps-public-section">
    <div className="rps-public-row">
      <h3>{t('release.media')}</h3>
      <Button size="sm" tone="ghost" leadingIcon={<ImageIcon size={15}/>}
        onClick={() => navigate('/portfolio/' + desk.persona.id + '/identity')}>{t('release.art')}</Button>
    </div>
    <p className="rps-public-hint">{t('release.mediaHint')}</p>
    <Button size="sm" tone="secondary" disabled={disabled} onClick={pick}>{t('release.importFiles')}</Button>
    {!desk.files.length && !desk.official.length && <p>{t('release.noMedia')}</p>}
    {desk.missing.map(role => <p key={role} role="alert">{t('release.role.' + role as StudioCopyKey)} · {t('release.missing')}</p>)}
    {desk.files.map(file => {
      const enabled = selected.includes(file);
      const state = desk.states.get(file.key);
      const receipt = state?.receipt;
      const action = transferAction(desk, file);
      const bound = desk.official.some(r => r.role === file.role && r.refId === receipt?.resourceId);
      const key = 'release.role.' + file.role as StudioCopyKey;
      const name = t(key) + (file.imported ? ' · ' + t('release.imported') : '');
      if (bound) return null;
      return <div className="rps-media-choice" key={file.key}>
        <label>
          <input type="checkbox" checked={enabled} disabled={disabled}
            aria-label={t('release.selected') + ' · ' + name}
            onChange={() => change(chooseEditionFile(desk, plan, file, !enabled))} />
          <Thumbnail file={file} />
          <span><strong>{name}</strong>{file.selection.voiceChoice ? ' · ' + file.selection.voiceChoice.name : null}
            <small>{t(state?.error ? 'release.unverified' : mediaStatus(receipt))}</small>
            {receipt && <ReceiptNote file={receipt}/>}
          </span>
        </label>
        {canTransfer && enabled && action && <Button size="sm" tone="secondary"
          onClick={() => decide({ kind: 'transfer', file, action })}>{t(transferLabels[action])}</Button>}
        {canTransfer && receipt?.uploadState === 'PREPARED' && !expired(receipt) && <Button size="sm" tone="ghost"
          onClick={() => decide({ kind: 'transfer', file, action: 'cancel' })}>{t('release.cancel')}</Button>}
        {canTransfer && receipt && ((enabled && plan.audience !== 'private') || receipt.deliveryAccess === 'PUBLIC') &&
          <AccessButton receipt={receipt} decide={decide}/>}
        {state?.intent?.value.phase === 'sending' && receipt?.uploadState === 'PREPARED' && <small>{t('release.putUnknown')}</small>}
      </div>;
    })}
    {desk.official.map(ref => {
      const replacing = selected.some(item => item.role === ref.role && ref.role !== 'referenceImage' && desk.states.get(item.key)?.receipt?.resourceId !== ref.refId);
      const removed = plan.remove.includes(ref.refId);
      const issue = desk.live?.publicMediaIssues.find(i => i.refId === ref.refId);
      const original = desk.originals?.get(ref.refId);
      return <div key={ref.refId} className="rps-media-choice">
        <div className="rps-asset-label">
          <OriginalThumbnail role={ref.role} blob={original}/>
          <span>
            <strong>{ref.role ? t('release.role.' + ref.role as StudioCopyKey) : t('release.unknownFile')}</strong>
            {!ref.role && <small><code>{ref.refId}</code></small>}
            <small>{t(replacing ? 'release.replace' : removed || !keep.includes(ref) ? 'release.removed' : 'release.bound')}
              {' · '}{t(ref.receipt ? mediaStatus(ref.receipt) : 'release.unverified')}</small>
          </span>
        </div>
        {canTransfer && ref.receipt && (ref.receipt.deliveryAccess === 'PUBLIC' || (!removed && !replacing && plan.audience !== 'private')) &&
          <AccessButton receipt={ref.receipt} decide={decide}/>}
        {!replacing && <Button disabled={disabled} tone="ghost" size="sm" onClick={() => change({ ...plan, remove: removed
          ? plan.remove.filter(id => id !== ref.refId) : [...plan.remove, ref.refId] })}>
          {t(removed ? 'release.retain' : 'release.remove')}
        </Button>}
        {ref.receipt && <ReceiptNote file={ref.receipt}/>}
        {issue && !replacing && !removed && <small>{t(sourceIssue(issue.code))}</small>}
      </div>;
    })}
    {canTransfer && <div className="rps-prior-media">
      <Button size="sm" tone="ghost" onClick={inspectPrior}>{t('release.oldCheck')}</Button>
      <small>{t('release.oldNote')}</small>
      {desk.prior && <div role="status">
        {!desk.prior.receipts.length && !desk.prior.unverified && <p>{t('release.oldEmpty')}</p>}
        {!!desk.prior.unverified && <p>{t('release.oldFailed', { count: desk.prior.unverified })}</p>}
        {desk.prior.receipts.map(r => <div key={r.resourceId} className="rps-media-choice">
          <div className="rps-asset-label"><span>
            <strong>{t('release.role.' + r.role as StudioCopyKey)}</strong> · {t('release.oldLabel')}
            <small>{t(mediaStatus(r))} · {r.mediaType} · {r.sha256.slice(7, 17)}</small>
            <ReceiptNote file={r}/>
          </span></div>
          {r.deliveryAccess === 'PUBLIC' && <AccessButton receipt={r} decide={decide}/>}
        </div>)}
      </div>}
    </div>}
  </section>;
}

function OriginalThumbnail({ role, blob }: { role: string | null; blob?: Blob }) {
  const src = useMediaURL(role !== 'voiceSample' ? blob : undefined);
  return src ? <img className="rps-media-thumb" src={src} alt=""/> :
    <span className="rps-media-thumb">{role === 'voiceSample' ? <AudioLines size={17}/> : <ImageIcon size={17}/>}</span>;
}

export function PublicationDecision({ decision, desk, plan, close, accept }: {
  decision: Decision; desk: Desk; plan: Plan; close: () => void; accept: () => void;
}) {
  const { t } = useStudioI18n();
  const [rights, setRights] = useState(false);
  const { persona: p } = desk;
  const intent = decision.kind;
  const title = intent === 'restrictProfile' ? 'release.stopNow' : intent === 'transfer' ? transferLabels[decision.action] : intent === 'access'
    ? decision.target === 'PUBLIC' ? 'release.makePublic' : 'release.restrict' : commitLabel(desk, plan);
  const reason = intent === 'restrictProfile' ? 'release.stopHint' : intent === 'transfer' ? decision.action === 'cancel' ? 'release.consent.cancel' : 'release.consent.store'
    : intent === 'access' ? decision.target === 'PUBLIC' ? 'release.consent.public' : 'release.consent.restrict' : 'release.consent.commit';
  const file = intent === 'transfer' ? decision.file : intent === 'access' ? desk.files.find(f =>
    decision.receipt.role === f.role && decision.receipt.sha256 === f.selection.sha256) : undefined;
  const scope = useStudioScope();
  const accessReceipt = decision.kind === 'access' ? decision.receipt : undefined;
  const known = file?.blob ?? (accessReceipt && desk.originals?.get(accessReceipt.resourceId));
  const [earlier, setEarlier] = useState<Blob | null>();
  useEffect(() => {
    let stopped = false;
    if (!known && accessReceipt) void localOriginal(scope, p.id, accessReceipt).then(result => {
      if (!stopped) setEarlier(result ?? null);
    }).catch(() => { if (!stopped && !scope.signal.aborted) setEarlier(null); });
    return () => { stopped = true; };
  }, [known, accessReceipt, p.id, scope]);
  const preview = useMediaURL(known ?? earlier ?? undefined);
  const role = intent === 'transfer' ? decision.file.role : intent === 'access' ? decision.receipt.role : null;
  const confirmUse = intent === 'access' && decision.target === 'PUBLIC' || intent === 'commit' && plan.audience !== 'private';
  return <OverlayShell open kind="dialog" size="md" onClose={close} contentClassName="rps-public-dialog">
    <DialogTitle>{t(title)}</DialogTitle>
    <p>{p.profile.presentation.displayName} · {t('release.version', { number: p.contentRevision })}</p>
    {role && <strong>{t('release.role.' + role as StudioCopyKey)}</strong>}
    {preview && (role === 'voiceSample' ? <audio controls preload="metadata" src={preview} /> : <img src={preview} alt="" />)}
    {intent === 'access' && !known && !earlier && <p>{t(earlier === undefined ? 'release.earlierPending' : 'release.noLocal')} · <code>{decision.receipt.resourceId}</code></p>}
    {intent === 'access' && delivered(decision.receipt) && <strong>
      {t('release.fileVersion', { number: decision.receipt.publicationGeneration })} · {t(decision.receipt.deliveryAccess === 'PUBLIC' ? 'release.public' : 'release.signed')}
      {' → '}{t(decision.target === 'PUBLIC' ? 'release.public' : 'release.signed')}
    </strong>}
    {intent === 'access' && <small>{decision.receipt.mediaType} · {decision.receipt.sizeBytes.toLocaleString()} B · SHA-256 {decision.receipt.sha256.slice(7, 19)}…</small>}
    {intent === 'commit' && <>
      <strong>{t('release.visibility')} · {t('release.source.' + p.visibility as StudioCopyKey)} → {t('release.source.' + plan.audience as StudioCopyKey)}</strong>
      <TextChanges desk={desk} plan={plan}/>
      <ul>{chosenFiles(desk, plan).map(f => <li key={f.key}>{t('release.role.' + f.role as StudioCopyKey)} · {t('release.newFile')}</li>)}
        {desk.official.map(ref => <li key={ref.refId}>{t(ref.role ? 'release.role.' + ref.role as StudioCopyKey : 'release.unknownFile')}{!ref.role && ' ' + ref.refId} · {t(retainedRefs(desk, plan).includes(ref) ? 'release.retain' : 'release.removed')}</li>)}</ul>
      {plan.audience === 'public' && desk.worldVisibility !== 'public' && <p>{t('release.noCatalog')}</p>}
      {plan.audience === 'unlisted' && <p>{t('release.unlistedAccess')}</p>}
      {plan.audience !== 'private' && !chosenFiles(desk, plan).length && !retainedRefs(desk, plan).length && <p>{t('release.textOnly')}</p>}
      {plan.audience !== 'private' ? <p>{t('release.note')}</p> : p.visibility !== 'private' && <p>{t('release.withdrawHint')}</p>}
      {desk.official.some(r => r.receipt?.deliveryAccess === 'PUBLIC' && !retainedRefs(desk, plan).includes(r)) &&
        <p>{t('release.leftPublic')}</p>}
      {p.profile.authoring.notes?.length ? <div><strong>{t('release.notesWarning')}</strong><p>{p.profile.authoring.notes.join('\n')}</p></div> : null}
    </>}
    <p>{t(reason)}</p>
    {intent === 'access' && decision.target === 'PUBLIC' && <p>{t('release.filePublicAlone')}</p>}
    {intent === 'access' && decision.target === 'PUBLIC' && desk.worldVisibility !== 'public' && <p>{t('release.noCatalog')}</p>}
    {role === 'voiceSample' && <p>{t('release.previewOnly')}</p>}
    {confirmUse && <label className="rps-approval"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />{t('release.approval')}</label>}
    <div className="rps-public-buttons"><Button tone="secondary" onClick={close}>{t('common.cancel')}</Button>
      <Button tone="primary" disabled={confirmUse && !rights || !!accessReceipt && (!delivered(accessReceipt) || !known && earlier === undefined)} onClick={accept}>{t(title)}</Button></div>
  </OverlayShell>;
}
