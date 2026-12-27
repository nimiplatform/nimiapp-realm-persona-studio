import { useState } from 'react';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';

export function SavedVoicePlayer({ url, createdAt, script }: {
  url?: string;
  createdAt: string;
  script?: string;
}) {
  const { t, locale } = useStudioI18n();
  const [failed, setFailed] = useState<string>();
  const time = new Date(createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="ras-saved-sample">
      {script && <p>{script}</p>}
      {url && failed !== url ? (
        <audio controls preload="metadata" src={url}
          onPlay={(event) => {
            const player = event.currentTarget;
            player.closest('main')?.querySelectorAll('audio').forEach((other) => {
              if (other !== player && !other.paused) other.pause();
            });
          }} aria-label={t('workshop.voice.replay', { time })}
          onError={() => setFailed(url)} />
      ) : <p role="status">{t('workshop.voice.unavailable')}</p>}
    </div>
  );
}
