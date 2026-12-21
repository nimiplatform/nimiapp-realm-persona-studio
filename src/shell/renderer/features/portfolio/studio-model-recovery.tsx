import { useEffect, useState } from 'react';
import { getNimiShell, isNimiSlotReady, type NimiShellEvents } from '@nimiplatform/app-shell';
import { Button } from '@nimiplatform/kit/ui';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';

// @nimi-authority: rule.realm-persona-studio.runtime-ai.r011
export function StudioModelRecovery({ slotId, onRetry }: {
  slotId: 'main' | 'image' | 'voice';
  onRetry?: () => void;
}) {
  const { t } = useStudioI18n();
  const shell = getNimiShell();
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (!shell) return;
    function onSlotChange({ detail }: NimiShellEvents['nimi:slot-change']) {
      if (detail.slotId !== slotId) return;
      const slot = detail.slot;
      if (!slot || slot.slotId !== slotId) {
        setUpdated(false);
        return;
      }
      setUpdated(
        typeof slot.ready === 'boolean'
          ? isNimiSlotReady(slot)
          : (slot.source !== 'unset'
            && ['local-configured', 'cloud-configured', 'external-configured'].includes(slot.posture)),
      );
    }
    shell.addEventListener('nimi:slot-change', onSlotChange);
    return () => shell.removeEventListener('nimi:slot-change', onSlotChange);
  }, [shell, slotId]);
  if (!shell) return null;
  if (updated) return <>
    <span role="status">{t('shell.models.updated')}</span>
    {onRetry && <Button tone="secondary" size="sm" onClick={onRetry}>{t('common.retry')}</Button>}
  </>;
  return (
    <Button tone="secondary" size="sm" onClick={() => shell.openCenter({ section: 'models', slotId })}>
      {t(`shell.models.${slotId}`)}
    </Button>
  );
}
