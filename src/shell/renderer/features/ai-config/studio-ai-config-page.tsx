import { useEffect } from 'react';
import { useStudioScope } from '@renderer/app-shell/studio-scope.js';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, LoadingSkeleton, NimiText, StatusBadge, Surface, nimiToast } from '@nimiplatform/kit/ui';
import { Info, ExternalLink, RefreshCw } from 'lucide-react';
import { failureKindCopyKey } from '@renderer/features/portfolio/failure-copy.js';
import { useStudioI18n } from '@renderer/i18n/use-studio-i18n.js';
import type { StudioCopyKey } from '@renderer/i18n/studio-copy.js';
import {
  loadStudioAIConfig,
  openStudioAIConfigurationInDesktop,
} from './studio-ai-config-store.js';

const STUDIO_AI_CONFIG_QUERY_KEY = ['realm-persona-studio', 'studio-ai-config'] as const;

type StudioAiSlotId = 'main' | 'image' | 'voice';

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r011
const STUDIO_AI_SLOTS: readonly {
  readonly slotId: StudioAiSlotId;
  readonly capabilityContract: 'text.generate' | 'image.generate' | 'audio.synthesize';
  readonly labelKey: StudioCopyKey;
}[] = [
  { slotId: 'main', capabilityContract: 'text.generate', labelKey: 'ModelConfig.surface.capability.textGenerate' },
  { slotId: 'image', capabilityContract: 'image.generate', labelKey: 'ModelConfig.surface.capability.imageGenerate' },
  { slotId: 'voice', capabilityContract: 'audio.synthesize', labelKey: 'ModelConfig.surface.capability.audioSynthesize' },
];

function StudioSlotModelPill({ slotId }: { slotId: StudioAiSlotId }) {
  switch (slotId) {
    case 'main':
      return <nimi-model-pill slot-id="main" />;
    case 'image':
      return <nimi-model-pill slot-id="image" />;
    case 'voice':
      return <nimi-model-pill slot-id="voice" />;
  }
}

export function StudioAIConfigPage() {
  const scope = useStudioScope();
  const { t } = useStudioI18n();
  const configQuery = useQuery({
    queryKey: STUDIO_AI_CONFIG_QUERY_KEY,
    queryFn: () => loadStudioAIConfig(scope),
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onSlotChange = () => {
      void configQuery.refetch();
    };
    document.addEventListener('nimi:slot-change', onSlotChange);
    return () => {
      document.removeEventListener('nimi:slot-change', onSlotChange);
    };
  }, [configQuery.refetch]);
  const ownerConfigurationMutation = useMutation({
    mutationFn: () => openStudioAIConfigurationInDesktop(),
  });

  const snapshot = configQuery.data;
  const intents = (snapshot?.config?.capabilities ?? []).filter((intent) =>
    STUDIO_AI_SLOTS.some((slot) => slot.capabilityContract === intent.capabilityContract));
  const effectiveByCapability = new Map(
    snapshot?.effectiveSelections.map((selection) => [selection.capabilityContract, selection]),
  );
  const configured = intents.length > 0;
  const effectiveReady = configured && intents.every(
    (intent) => effectiveByCapability.get(intent.capabilityContract)?.state === 'ready',
  );
  const readErrorDetails = describeAIConfigFailure(configQuery.error);
  const navigationErrorDetails = describeAIConfigFailure(ownerConfigurationMutation.error);

  return (
    <div className="ras-page">
      <Surface tone="card" padding="lg" className="ras-radius-xl">
        <div className="mb-5 flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <NimiText as="h1" role="page-title" className="m-0">
              {t('aiConfig.title')}
            </NimiText>
            <p className="m-0 mt-1 text-[length:var(--nimi-type-body-sm-size)] text-[var(--nimi-text-muted)]">
              {t('aiConfig.description')}
            </p>
          </div>
          {!configQuery.isError ? (
            <StatusBadge
              tone={configQuery.isPending ? 'neutral' : configured && !effectiveReady ? 'warning' : configured ? 'success' : 'info'}
              shape="dot"
            >
              {configQuery.isPending
                ? t('common.loading')
                : effectiveReady
                  ? t('aiConfig.state.configured')
                  : configured
                    ? t('aiConfig.state.unavailable')
                    : t('aiConfig.state.notConfigured')}
            </StatusBadge>
          ) : null}
        </div>

        {configQuery.isPending ? <LoadingSkeleton lines={3} label={t('common.loading')} /> : null}
        {configQuery.isError ? (
          <section aria-labelledby="ai-config-recovery-title" className="ras-ai-config-recovery">
            <div className="ras-ai-config-recovery__icon"><Info size={22} aria-hidden="true" /></div>
            <div className="min-w-0">
              <h2 id="ai-config-recovery-title" className="m-0 text-base font-semibold">{t('aiConfig.unavailableTitle')}</h2>
              <p role="status" className="m-0 mt-2 text-sm text-[var(--nimi-text-secondary)]">{t('aiConfig.unavailableDetail')}</p>
            </div>
          </section>
        ) : null}
        {configQuery.isSuccess && !configured ? (
          <p className="mb-4 text-sm text-[var(--nimi-text-secondary)]">
            {t('aiConfig.notConfiguredDetail')}
          </p>
        ) : null}
        {snapshot ? (
          <div hidden={configQuery.isError} className="mb-4 grid gap-3 sm:grid-cols-3" data-testid="studio-ai-slot-grid">
            {STUDIO_AI_SLOTS.map((slot) => {
              const selection = effectiveByCapability.get(slot.capabilityContract);
              const isConfigured = intents.some((intent) => intent.capabilityContract === slot.capabilityContract);
              const isReady = selection?.state === 'ready';
              return (
                <Surface key={slot.slotId} tone="panel" padding="md" className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--nimi-border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--nimi-text-primary)]">
                      {t(slot.labelKey)}
                    </span>
                    <StatusBadge
                      tone={isReady ? 'success' : isConfigured ? 'warning' : 'info'}
                      shape="dot"
                    >
                      {isReady
                        ? t('aiConfig.state.configured')
                        : isConfigured
                          ? t('aiConfig.state.unavailable')
                          : t('aiConfig.state.notConfigured')}
                    </StatusBadge>
                  </div>
                  <div className="flex items-center">
                    <StudioSlotModelPill slotId={slot.slotId} />
                  </div>
                </Surface>
              );
            })}
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap gap-3">
          <Button
            tone={configQuery.isError ? 'primary' : 'secondary'}
            disabled={configQuery.isFetching}
            loading={configQuery.isFetching}
            onClick={() => void configQuery.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {t(configQuery.isError ? 'aiConfig.action.retry' : 'common.refresh')}
          </Button>
          <Button
            tone="secondary"
            disabled={ownerConfigurationMutation.isPending}
            loading={ownerConfigurationMutation.isPending}
            onClick={() => ownerConfigurationMutation.mutate()}
          >
            <ExternalLink size={15} aria-hidden="true" />
            {t('aiConfig.action.openOwnerConfiguration')}
          </Button>
        </div>
        {ownerConfigurationMutation.isSuccess ? (
          <p role="status" className="mt-3 text-sm text-[var(--nimi-text-secondary)]">
            {t('aiConfig.handoffAccepted')}
          </p>
        ) : null}
        {ownerConfigurationMutation.isError ? (
          <p role="status" className="mt-3 text-sm text-[var(--nimi-text-secondary)]">
            {t('aiConfig.handoffRejected')}
          </p>
        ) : null}
        {readErrorDetails || navigationErrorDetails ? (
          <AIConfigDiagnostics read={readErrorDetails} navigation={navigationErrorDetails} />
        ) : null}
      </Surface>
    </div>
  );
}

type AIConfigFailureDetail = {
  readonly message: string;
  readonly reasonCode?: string;
  readonly actionHint?: string;
};

function describeAIConfigFailure(error: unknown): AIConfigFailureDetail | null {
  if (!error) return null;
  const record = typeof error === 'object' ? error as Record<string, unknown> : null;
  const message = error instanceof Error && error.message
    ? error.message
    : typeof record?.message === 'string'
      ? record.message
      : String(error);
  const reasonCode = typeof record?.reasonCode === 'string' ? record.reasonCode : undefined;
  const actionHint = typeof record?.actionHint === 'string' ? record.actionHint : undefined;
  return {
    message,
    ...(reasonCode ? { reasonCode } : {}),
    ...(actionHint ? { actionHint } : {}),
  };
}

function AIConfigDiagnostics({ read, navigation }: {
  read: AIConfigFailureDetail | null;
  navigation: AIConfigFailureDetail | null;
}) {
  const { t } = useStudioI18n();

  const copyDiagnostics = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      nimiToast.danger(t('aiConfig.diagnosticsCopyFailed'));
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify({ read, navigation }, null, 2));
      nimiToast.success(t('aiConfig.diagnosticsCopied'));
    } catch {
      nimiToast.danger(t('aiConfig.diagnosticsCopyFailed'));
    }
  };

  return (
    <details className="ras-ai-config-diagnostics">
      <summary>{t('aiConfig.diagnosticsTitle')}</summary>
      <p className="text-sm text-[var(--nimi-text-muted)]">{t('aiConfig.diagnosticsHint')}</p>
      {([['aiConfig.diagnosticsRead', read], ['aiConfig.diagnosticsNavigation', navigation]] as const).map(([label, details]) => details ? (
        <div key={label} className="mb-3 text-sm">
          <h3 className="m-0 text-sm font-semibold">{t(label)}</h3>
          <p className="my-1">{t(failureKindCopyKey(details.reasonCode ?? ''))}</p>
          <pre className="m-0 whitespace-pre-wrap break-words text-xs text-[var(--nimi-text-muted)]">{[details.message, details.reasonCode, details.actionHint].filter(Boolean).join('\n')}</pre>
        </div>
      ) : null)}
      <div className="mt-2">
        <Button tone="secondary" size="sm" onClick={() => void copyDiagnostics()}>
          {t('aiConfig.copyDiagnostics')}
        </Button>
      </div>
    </details>
  );
}
