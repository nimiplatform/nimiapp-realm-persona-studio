import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { getNimiShell } from '@nimiplatform/app-shell';
import { Button, InlineAlert, LoadingSkeleton } from '@nimiplatform/kit/ui';
import { Check, EyeOff, Globe2, LockKeyhole, RefreshCw, Save, Send } from 'lucide-react';
import { useStudioScope } from '../../app-shell/studio-scope.js';
import { useStudioNavigationGuard } from '../../app-shell/studio-navigation-guard.js';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '../../i18n/studio-copy.js';
import { PersonaShell } from '../persona-detail/persona-shell.js';
import { useRefreshOwnerPersonaReads } from '../persona-detail/use-persona-detail-query.js';
import { publicationFailure, readPublication, type Desk } from './publication-client.js';
import { hasPendingDelivery, observeDeliveries } from './publication-delivery.js';
import { readReviewFile, saveDraft, type ReviewFile } from './publication-files.js';
import { type Plan, type Audience, type PublicationProblem,
  differences, planFrom, writingReady, chosenFiles, chooseEditionFile, PublicationError, samePlan, fingerprint, revision } from './publication-model.js';
import { changeReviewedAccess, commitReviewedPublication, hasChanges, requireFresh,
  resourceBlockers, transferReviewedFile, inspectPriorMedia, restrictReviewedSource, type Progress } from './publication-commands.js';
import { PublicationPicker } from './publication-picker.js';
import { keepOriginals, type LocalPick } from './publication-intake.js';
import { PublicationDecision, PublicationMedia, commitLabel, type Decision } from './publication-media.js';
import { PublicationChecks, VisitorPreview, WritingSummary } from './publication-preview.js';
import { DraftComparison, VoiceReview, TextChanges } from './publication-review.js';
import { SampleVoiceCard } from './sample-voice-card.js';
import './publication.css';

type Model = { desk: Desk; saved: ReviewFile | null; changed: string[]; collision?: boolean; reviewAgain?: boolean; damaged?: boolean };
const audiences = [
  ['private', 'release.private', LockKeyhole], ['unlisted', 'release.unlisted', EyeOff], ['public', 'release.everyone', Globe2],
] as const;
function pickAudience(value: unknown): Audience | undefined {
  return value === 'private' || value === 'public' || value === 'unlisted' ? value : undefined;
}

function refreshPlan(desk: Desk, prior: Plan) {
  const kept = new Set(desk.files.map(f => f.key));
  return { ...prior, selected: prior.selected.filter(key => kept.has(key)),
    remove: prior.remove.filter(id => desk.official.some(r => r.refId === id)) };
}

export function PublicationWorkspace({ personaId }: { personaId: string }) {
  const { t, locale } = useStudioI18n();
  const location = useLocation();
  const current = useStudioScope();
  const { client, signal, features, viewKey } = current;
  const scope = useMemo(() => ({ client, signal, features, viewKey }), [client, signal, features, viewKey]);
  const [model, setModel] = useState<Model>();
  const [plan, setPlan] = useState<Plan>();
  const [picking, setPicking] = useState(false);
  const [decision, setDecision] = useState<Decision>();
  const [error, setError] = useState<PublicationProblem>();
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [message, setMessage] = useState<string>();
  const [step, progress] = useState<Parameters<Progress>[0]>();
  const [busy, setBusy] = useState(false);
  const [monitor, setMonitor] = useState<'watch' | 'later' | 'failed'>();
  const inFlight = useRef(false);
  const generation = useRef(0);
  const banner = useRef<HTMLDivElement>(null);
  const refreshOwner = useRefreshOwnerPersonaReads(personaId);
  const cache = useQueryClient();
  const saved = model?.saved;
  const dirty = !!plan && !!model && (!!model.reviewAgain || !samePlan(plan, saved?.value.plan ?? planFrom(model.desk)));
  useStudioNavigationGuard('profile', dirty, busy);
  const select = pickAudience(location.state?.audience);
  const load = useCallback(async (previous?: Plan, requested?: Audience, prior?: Model) => {
    const id = ++generation.current;
    let damaged = false;
    const [desk, last] = await Promise.all([readPublication(scope, personaId), readReviewFile(scope, personaId).catch(() => {
      scope.signal.throwIfAborted();
      damaged = true;
      return null;
    })]);
    if (prior?.desk.prior && desk.service === 'available') {
      desk.prior = await inspectPriorMedia(scope, desk);
    }
    const collision = !!prior && (prior.collision || prior.saved?.etag !== last?.etag);
    const changed = last && (!prior?.reviewAgain || collision)
      ? last.value.source === null ? ['version'] : await differences(desk, last.value)
      : [];
    if (prior && previous) {
      const drift = await differences(desk, {
        schema: 'studio.publication/v1', source: revision(prior.desk.persona), plan: previous,
        savedAt: '', fingerprint: await fingerprint(prior.desk.persona, prior.desk.files),
      });
      for (const key of [...prior.changed, ...drift]) if (!changed.includes(key)) changed.push(key);
    }
    if (scope.signal.aborted || generation.current !== id) return;
    const selection = previous ?? last?.value.plan ?? planFrom(desk);
    setNeedsRefresh(false);
    setModel({ desk, saved: last, changed, collision, damaged, reviewAgain: prior?.reviewAgain });
    setPlan(requested ? { ...selection, audience: requested } : selection);
    return desk;
  }, [scope, personaId]);

  useEffect(() => {
    setPicking(false);
    setDecision(undefined);
    setError(undefined);
    setMessage(undefined);
    setPlan(undefined);
    setModel(undefined);
    const task = load(undefined, select);
    const id = generation.current;
    void task.catch(reason => {
      if (!scope.signal.aborted && generation.current === id) setError(publicationFailure(reason).problem);
    });
    return () => { generation.current++; };
  }, [load, scope.signal, select, location.key]);

  useEffect(() => {
    setMonitor(undefined);
    if (!model || busy || picking || decision || needsRefresh || model.damaged || model.collision || model.changed.length || !hasPendingDelivery(model.desk)) return;
    const observed = model;
    let closed = false, index = 0;
    const id = generation.current;
    const departed = () => closed || scope.signal.aborted || inFlight.current || id !== generation.current;
    const waits = [2500, 5000, 10000, 15000, 25000];
    let timer: ReturnType<typeof setTimeout>;
    async function observe() {
      if (departed()) return;
      // Do not run a background worker or poll the service indefinitely.
      if (document.hidden) { setMonitor('later'); return; }
      try {
        const next = await observeDeliveries(scope, observed.desk, departed);
        if (departed()) return;
        if (next) {
          setModel(previous => previous === observed ? { ...observed, desk: next } : previous);
          setMessage(t('release.progressUpdated'));
        } else if (++index < waits.length) timer = setTimeout(observe, waits[index]);
        else setMonitor('later');
      } catch {
        if (!departed()) setMonitor('failed');
      }
    }
    setMonitor('watch');
    timer = setTimeout(observe, waits[0]);
    return () => { closed = true; clearTimeout(timer); };
  }, [busy, picking, decision, needsRefresh, model, scope, t]);

  async function run(action: () => Promise<void>, recover = false) {
    if (scope.signal.aborted || inFlight.current) return;
    const gate = getNimiShell()?.requireRuntime({ feature: t('persona.tabs.publication'), action: 'storage' });
    if (!gate?.ok || gate.scope.client !== scope.client || gate.scope.signal !== scope.signal) {
      setError('unavailable');
      return;
    }
    inFlight.current = true;
    setDecision(undefined);
    setBusy(true);
    progress('verify');
    setMessage(undefined);
    setError(undefined);
    try { await action(); }
    catch (reason) {
      if (scope.signal.aborted) return;
      const failure = publicationFailure(reason);
      setError(failure.problem);
      if (failure.problem === 'accountChanged') setNeedsRefresh(true);
      else if (recover) {
        setNeedsRefresh(true);
        // Only query the actual state. Never replay the user's confirmation.
        await load(plan, undefined, model).catch(() => {});
      }
    } finally {
      if (!scope.signal.aborted) {
        setBusy(false);
        progress(undefined);
        inFlight.current = false;
        requestAnimationFrame(() => banner.current?.scrollIntoView({ block: 'nearest' }));
      }
    }
  }
  function refresh() {
    void run(async () => {
      await load(plan, undefined, model);
      await refreshOwner();
      await cache.invalidateQueries({ queryKey: ['studio-identity', personaId] });
      await cache.invalidateQueries({ queryKey: ['studio-bound-originals', personaId] });
    });
  }
  const alert = error ? <InlineAlert tone="warning">{t('release.error.' + error as StudioCopyKey)}</InlineAlert> : null;
  if (!model || !plan) return error
    ? <div>{alert}<Button tone="secondary" onClick={refresh}>{t('common.retry')}</Button></div>
    : <LoadingSkeleton lines={5} label={t('common.loadingEllipsis')}/>;
  const { desk, changed } = model;
  const p = desk.persona;
  const stale = changed.length > 0 || !!model.collision || !!model.damaged || needsRefresh;
  const savedPlan = !!saved?.value.source && !dirty && !stale;
  // Settings can be saved from the writing editor independently. When the
  // edition itself is identical, there is no choice between two sets of notes.
  const writingReview = saved?.value.source && !dirty && !model.collision && !model.damaged && !needsRefresh
    && saved.value.source.revision < p.contentRevision && changed.length > 0
    && changed.every(key => key === 'character' || key === 'greeting')
    && !hasChanges(desk, plan) && samePlan(plan, planFrom(desk)) ? saved.value.source : null;
  const unsupported = desk.service !== 'available';
  const sourceBlocked = !writingReady(p) || desk.service === 'stale';
  const worldBlocked = plan.audience === 'public' && !desk.worldVisibility;
  const blocked = resourceBlockers(desk, plan);
  const textOnly = !desk.official.length && !plan.selected.length;
  const pendingFiles = chosenFiles(desk, plan).some(f => !desk.states.get(f.key)?.receipt?.ready);
  const commitDisabled = !savedPlan || unsupported || sourceBlocked || worldBlocked || !!blocked.length || !hasChanges(desk, plan);
  const change = (value: Plan) => { setPlan(value); setDecision(undefined); setMessage(undefined); setError(undefined); };

  function reconcile(value: Plan, useStored = false) {
    const received = useStored && saved?.value.source && !changed.length;
    setModel({ desk, saved: saved ?? null, changed: [], reviewAgain: !received });
    change(refreshPlan(desk, value));
    if (!received) setMessage(t('release.chooseReview'));
  }
  const importFiles = (picks: LocalPick[]) => {
    setPicking(false);
    void run(async () => {
      if (stale) throw new PublicationError('changed');
      const fresh = await requireFresh(scope, desk);
      const kept = await keepOriginals(scope, fresh, picks);
      const next = await readPublication(scope, personaId);
      if (next.persona.contentHash !== p.contentHash || next.persona.contentRevision !== p.contentRevision ||
          (await readReviewFile(scope, personaId))?.etag !== saved?.etag) throw new PublicationError('changed');
      let nextPlan = refreshPlan(next, plan);
      for (const item of kept) {
        const file = next.files.find(f => f.role === item.role && f.selection.sha256 === item.selection.sha256);
        if (!file) throw new PublicationError('invalidReceipt');
        nextPlan = chooseEditionFile(next, nextPlan, file,
          !next.official.some(r => r.role === file.role && r.receipt?.sha256 === file.selection.sha256));
      }
      scope.signal.throwIfAborted();
      setModel({ ...model, desk: next, reviewAgain: true });
      setPlan(nextPlan);
      setMessage(t('release.importFinished'));
    }, true);
  };
  const checkEarlier = () => void run(async () => {
    const prior = await inspectPriorMedia(scope, desk);
    if (!scope.signal.aborted) setModel({ ...model, desk: { ...desk, prior } });
  });

  const store = (intent: 'edit' | 'reviewWriting') => void run(async () => {
    if (sourceBlocked || (intent === 'reviewWriting' ? !writingReview : stale)) throw new PublicationError('changed');
    const live = await requireFresh(scope, desk);
    const next = await saveDraft(scope, live, plan, saved?.etag);
    if (scope.signal.aborted) return;
    setModel({ desk: live, saved: next, changed: [] });
    setPlan(next.value.plan);
    setMessage(intent === 'reviewWriting' ? t('release.writingOnlySaved', { current: live.persona.contentRevision }) : undefined);
  }, true);
  const apply = (d: Decision, reviewed: Plan) => void run(async () => {
    if (d.kind === 'restrictProfile') {
      const privateProfile = await restrictReviewedSource(scope, desk, progress);
      await refreshOwner();
      await cache.invalidateQueries({ queryKey: ['studio-bound-originals', personaId] });
      await cache.invalidateQueries({ queryKey: ['realm-persona-studio', 'persona-settings'] });
      const reloaded = await readPublication(scope, personaId);
      if (reloaded.persona.visibility !== 'private' || reloaded.persona.contentHash !== privateProfile.contentHash ||
          reloaded.persona.contentRevision !== privateProfile.contentRevision) throw new PublicationError('verify');
      await load(dirty || saved ? reviewed : undefined, undefined, dirty || saved ? model : undefined);
      setMessage(t('release.stopped', { number: privateProfile.contentRevision }));
      return;
    }
    if (d.kind === 'commit') {
      if (!savedPlan || !saved || commitDisabled) throw new PublicationError('changed');
      const result = await commitReviewedPublication(scope, desk, reviewed, saved.etag, progress);
      await refreshOwner();
      await cache.invalidateQueries({ queryKey: ['studio-bound-originals', personaId] });
      await cache.invalidateQueries({ queryKey: ['realm-persona-studio', 'persona-settings'] });
      const next = await readPublication(scope, personaId);
      if (next.persona.contentHash !== result.persona.contentHash || next.persona.contentRevision !== result.persona.contentRevision) {
        throw new PublicationError('verify');
      }
      const clean = { ...planFrom(next), selected: [] };
      const verified = await saveDraft(scope, next, clean, saved.etag).catch(() => null);
      if (verified) {
        setModel({ desk: next, saved: verified, changed: [] });
        setPlan(verified.value.plan);
      } else {
        await load();
        setError('storage');
      }
      setMessage(t('release.updated', { number: result.persona.contentRevision }) + (result.persona.visibility === 'public'
        ? ' ' + t(result.live.discoveryBlockers.length === 0 ? 'release.listed' : 'release.notListed') : ''));
      return;
    }
    const acknowledgement = d.kind === 'access' ? await changeReviewedAccess(scope, desk, d.receipt, d.target, progress)
      : await transferReviewedFile(scope, desk, d.file, d.action, progress);
    const refreshed = await load(reviewed, undefined, model);
    if (!refreshed) return;
    const observed = [...refreshed.official.map(r => r.receipt), ...Array.from(refreshed.states.values(), v => v.receipt),
      ...(refreshed.prior?.receipts ?? [])].find(r => r?.resourceId === acknowledgement.resourceId);
    if (observed && (observed.sha256 !== acknowledgement.sha256 || observed.deliveryAccess !== acknowledgement.deliveryAccess)) {
      throw new PublicationError('accessChanged');
    }
    const result = observed ?? acknowledgement;
    setMessage(t(result.uploadState === 'CANCELED' ? 'release.done.cancel'
      : result.deliveryState === 'FAILED' || result.uploadState === 'FAILED' ? 'release.error.failed'
      : !result.ready ? result.deliveryState === 'READY' ? 'release.issue.resource_rendition_unavailable' : 'release.done.processing'
      : d.kind === 'access' ? 'release.done.access' : 'release.done.store'));
  }, true);
  return <div className="rps-publication">
    <div className="rps-public-toolbar">
      <div><h2>{t(p.visibility === 'public' ? 'release.maintainTitle' : 'release.title')}</h2>
        <p>{t('release.version', { number: p.contentRevision })} · {t('release.source.' + p.visibility as StudioCopyKey)}
          {saved && <> · {t('release.local')} <time dateTime={saved.value.savedAt}>
            {new Date(saved.value.savedAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </time></>}
          {dirty && ' · ' + t('release.dirty')}</p>
        {unsupported && <p className="rps-review-availability">{t('release.' + desk.service as StudioCopyKey)}</p>}
      </div>
      <div className="rps-public-buttons">
        <Button size="sm" tone="ghost" disabled={busy} leadingIcon={<RefreshCw size={14}/>} onClick={refresh}>{t('release.refresh')}</Button>
        <Button size="sm" tone={savedPlan ? 'secondary' : 'primary'} disabled={busy || sourceBlocked || savedPlan || stale}
          leadingIcon={savedPlan ? <Check size={15}/> : <Save size={15}/>} onClick={() => store('edit')}>{t(savedPlan ? 'release.saved' : 'release.save')}</Button>
      </div>
    </div>
    <div ref={banner} role="status" className="rps-public-feedback">
      {alert}
      {busy && step && <p>{t('release.action.' + step as StudioCopyKey)}</p>}
      {message && !monitor && <p>{message}</p>}
      {monitor && <p>{t(monitor === 'watch' ? 'release.progressWatch' : monitor === 'later' ? 'release.progressWait' : 'release.progressUnconfirmed')}</p>}
      {needsRefresh ? <InlineAlert tone="warning">{t('release.checkBeforeAction')}</InlineAlert> : model.damaged ? <InlineAlert tone="warning">{t('release.error.storage')}</InlineAlert> :
        model.collision ? <div className="rps-stale">
          <strong>{t('release.draftCollision')}</strong>
          <p>{t('release.draftConflictHelp')}</p>
          <DraftComparison plan={plan} other={saved?.value.plan}/>
          <div className="rps-public-buttons">
            <Button tone="secondary" disabled={busy} size="sm" onClick={() => reconcile(saved?.value.plan ?? planFrom(desk),true)}>
              {t(saved ? 'release.chooseLast' : 'release.useCurrent')}
            </Button>
            <Button tone="secondary" disabled={busy} size="sm" onClick={() => reconcile(plan)}>{t('release.chooseMine')}</Button>
          </div>
        </div> : stale && <div className="rps-stale">
        <strong>{t('release.outdated')} · {changed.map(k => t(('release.' + (['avatar','profileCover','portrait','voiceSample','referenceImage'].includes(k) ? 'role.' : 'change.') + k) as StudioCopyKey)).join(' / ')}</strong>
        {writingReview ? <>
          <p>{t('release.writingOnly', { current: p.contentRevision, previous: writingReview.revision })}</p>
          <div className="rps-public-buttons">
            <Button size="sm" disabled={busy || sourceBlocked} onClick={() => store('reviewWriting')}>{t('release.confirmWritingOnly')}</Button>
          </div>
        </> : <>
          <p>{t(saved?.value.source === null ? 'release.unbased' : 'release.requireChoice')}</p>
          <TextChanges desk={desk} plan={plan}/>
          <div className="rps-public-buttons">
            <Button tone="secondary" disabled={busy} size="sm" onClick={() => reconcile(planFrom(desk))}>{t('release.useCurrent')}</Button>
            <Button tone="secondary" disabled={busy} size="sm" onClick={() => reconcile(plan)}>{t('release.keepDraft')}</Button>
          </div>
        </>}
      </div>}
    </div>
    <fieldset className="rps-release-grid" disabled={busy}>
      <div className="rps-release-column">
        <VisitorPreview desk={desk} plan={plan} />
        <VoiceReview desk={desk} plan={plan}/>
        <SampleVoiceCard key={p.id + ':' + p.contentRevision} desk={desk} plan={plan} run={run} disabled={busy || stale}/>
        <WritingSummary desk={desk}/>
      </div>
      <div className="rps-release-column">
        <section className="rps-public-section">
          <h3>{t('release.target')}</h3>
          <div className="rps-audience" role="group" aria-label={t('release.target')}>
            {audiences.map(([key,label,Icon]) => <button key={key} type="button" aria-pressed={plan.audience === key}
              onClick={() => change({ ...plan, audience: key })}><Icon size={15}/>{t(label)}</button>)}
          </div>
          <p className="rps-public-hint">{t(plan.audience === 'private' ? 'release.privateHelp' : plan.audience === 'public' ? 'release.publicHelp' : 'release.unlistedHelp')}</p>
          {p.visibility !== 'private' && <Button disabled={needsRefresh} tone="secondary" size="sm" leadingIcon={<LockKeyhole size={14}/>}
            onClick={() => setDecision({ kind: 'restrictProfile' })}>{t('release.stopNow')}</Button>}
        </section>
        <PublicationChecks desk={desk}/>
        <PublicationMedia pick={() => setPicking(true)} desk={desk} plan={plan} change={change} decide={setDecision} inspectPrior={checkEarlier} disabled={busy || stale}/>
        <section className="rps-public-section rps-description">
          <h3>{t('release.description')}</h3>
          <p className="rps-public-hint">{t('release.explain')}</p>
          {([['bodyDescription', 'appearance'], ['tone','tone'], ['cadence','cadence']] as const).map(([field,key]) =>
            <label key={field}>{t('release.' + key as StudioCopyKey)}
              <textarea rows={2} maxLength={2048} value={plan[field]} placeholder={t('release.h.' + key as StudioCopyKey)}
                onChange={event => change({ ...plan, [field]: event.currentTarget.value })}/>
            </label>)}
        </section>
        <section className="rps-public-section rps-submit">
          {!savedPlan && !stale && <>
            <p>{t('release.editSummary')}</p>
            <Button disabled={busy || sourceBlocked} tone="primary" leadingIcon={<Save size={15}/>} onClick={() => store('edit')}>
              {t('release.saveBelow')}
            </Button>
          </>}
          {unsupported && <p>{t('release.localOnly')}</p>}
          {[...desk.states.values()].some(state => state.receipt?.deliveryAccess === 'PUBLIC'
            && !desk.official.some(ref => ref.refId === state.receipt?.resourceId)) && <p>{t('release.publicRisk')}</p>}
          {plan.audience === 'public' && desk.worldVisibility && desk.worldVisibility !== 'public' && <p>{t('release.noCatalog')}</p>}
          {plan.audience === 'unlisted' && <p>{t('release.unlistedAccess')}</p>}
          {textOnly && plan.audience !== 'private' && <p>{t('release.textOnly')}</p>}
          {!unsupported && <p>{t(worldBlocked ? 'release.error.world' : !savedPlan ? 'release.saveFirst' :
            blocked.length ? pendingFiles ? 'release.nextMedia' : !plan.selected.length && plan.audience !== 'public' ? 'release.partialMissing' : 'release.chooseAccess' : !hasChanges(desk, plan) ? 'release.noChange' :
            plan.audience === 'private' ? 'release.privateHelp' : 'release.note')}</p>}
          <Button tone={commitDisabled ? 'secondary' : 'primary'} leadingIcon={<Send size={15}/>} disabled={Boolean(commitDisabled)} onClick={() => setDecision({kind: 'commit'})}>
            {t(commitLabel(desk, plan))}
          </Button>
        </section>
      </div>
    </fieldset>
    {picking && <PublicationPicker title={p.profile.presentation.displayName} close={() => setPicking(false)} accept={importFiles}/>}
    {decision && <PublicationDecision decision={decision} desk={desk} plan={plan} close={() => setDecision(undefined)}
      accept={() => apply(decision, plan)}/>}
  </div>;
}

export function PersonaPublicationPage() {
  const { personaId } = useParams<{ personaId: string }>();
  if (!personaId) return null;
  return <PersonaShell personaId={personaId} current="publication">
    {() => <PublicationWorkspace key={personaId} personaId={personaId}/>}
  </PersonaShell>;
}
