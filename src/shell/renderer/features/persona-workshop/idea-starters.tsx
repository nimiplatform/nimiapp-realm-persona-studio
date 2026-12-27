import { ArrowRight, BookOpen, Compass, Radio } from 'lucide-react';
import { useStudioI18n } from '../../i18n/use-studio-i18n.js';

const ideas = [
  { key: 'bookshop', Icon: BookOpen },
  { key: 'explorer', Icon: Compass },
  { key: 'radio', Icon: Radio },
] as const;

export type Starter = typeof ideas[number]['key'];

export function readStarter(search: string) {
  const params = new URLSearchParams(search);
  if (params.has('draft')) return undefined;
  return ideas.find(({ key }) => key === params.get('idea'))?.key;
}

export function IdeaStarters({ onChoose, expanded = false }: {
  onChoose: (idea: Starter) => void;
  expanded?: boolean;
}) {
  const { t } = useStudioI18n();
  return (
    <div className="ras-idea-starters" data-expanded={expanded}>
      {!expanded && <p>{t('workshop.idea.inspiration')}</p>}
      <div>{ideas.map(({ key, Icon }) => (
        <button type="button" key={key} onClick={() => onChoose(key)}>
          <Icon size={expanded ? 24 : 19} strokeWidth={1.6} aria-hidden="true" />
          <span>{t(`workshop.idea.starter.${key}`)}</span>
          {expanded && <p>{t(`workshop.idea.starter.${key}Text`)}</p>}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      ))}</div>
    </div>
  );
}
