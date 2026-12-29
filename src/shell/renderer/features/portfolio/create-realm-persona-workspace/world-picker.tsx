import { useEffect, useState, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useStudioScope } from '../../../app-shell/studio-scope.js';
import { getSelectableWorld, listSelectableWorlds } from '../portfolio-client.js';
import {
  Button,
  EmptyState,
  InlineAlert,
  OverlayShell,
  SearchField,
  StatusBadge,
  Surface,
} from '@nimiplatform/kit/ui';
import {
  groupSelectableRealmWorldsForPicker,
  hasSelectableWorldName,
  type NamedSelectableRealmWorld,
  OASIS_WORLD_ID,
} from '../create-persona-draft.js';
import { useStudioI18n } from '../../../i18n/use-studio-i18n.js';
import { worldOptionLabel } from './draft-utils.js';

const WORLD_PAGE_SIZE = 20;

// The selected world remains independently readable when search or pagination changes.
export function useSelectedWorld(id: string) {
  const scope = useStudioScope();
  return useQuery({
    queryKey: ['realm-persona-studio', scope.viewKey, 'selected-world', id],
    queryFn: () => getSelectableWorld(scope, id),
    enabled: Boolean(id),
    retry: false,
  });
}

// @nimi-authority: rule.realm-persona-studio.create-flow.r010
export function WorldPicker({
  open,
  selectedWorldId,
  onSelect,
  onClose,
}: {
  open: boolean;
  selectedWorldId: string;
  onSelect: (worldId: string) => void;
  onClose: () => void;
}) {
  const { t } = useStudioI18n();
  const [search, setSearch] = useState('');
  const [composing, setComposing] = useState(false);
  const [settled, setSettled] = useState('');
  const scope = useStudioScope();
  const term = search.trim();
  useEffect(() => {
    if (!open || composing || term === settled) return;
    const timer = window.setTimeout(() => setSettled(term), 250);
    return () => window.clearTimeout(timer);
  }, [open, composing, term, settled]);

  // Keep pending input separate from both the old results and the unfiltered list.
  const q = composing || term !== settled ? null : term;
  const oasis = useSelectedWorld(open && q === '' ? OASIS_WORLD_ID : '');
  const page = useInfiniteQuery({
    queryKey: ['realm-persona-studio', scope.viewKey, 'worlds', q],
    enabled: open && q !== null,
    initialPageParam: '',
    queryFn: ({ pageParam }) => listSelectableWorlds(scope, {
      take: WORLD_PAGE_SIZE, ...(q && { q }), ...(pageParam && { afterId: pageParam }),
    }),
    getNextPageParam: last => last.length === WORLD_PAGE_SIZE ? last.at(-1)?.id : undefined,
    retry: false,
  });
  const worlds = page.data?.pages.flat() ?? [];
  if (q === '' && oasis.data?.name && !worlds.some(world => world.id === OASIS_WORLD_ID)) worlds.unshift(oasis.data);
  const groups = groupSelectableRealmWorldsForPicker(worlds);
  const orderedWorlds = [...groups.recommended, ...groups.others];
  const unavailableWorlds = worlds.filter((world) => !hasSelectableWorldName(world));
  const hasSelectedWorld = orderedWorlds.some((world) => world.id === selectedWorldId);

  function moveRadio(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? orderedWorlds.length - 1
        : event.key === 'ArrowDown' || event.key === 'ArrowRight'
          ? (index + 1) % orderedWorlds.length
          : (index - 1 + orderedWorlds.length) % orderedWorlds.length;
    const nextWorld = orderedWorlds[nextIndex];
    if (!nextWorld) return;
    onSelect(nextWorld.id);
    const group = event.currentTarget.closest('[role="radiogroup"]');
    const radios = group ? Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]')) : [];
    radios[nextIndex]?.focus();
  }

  const renderWorld = (world: NamedSelectableRealmWorld, index: number, recommended: boolean) => {
    const selected = world.id === selectedWorldId;
    return (
      <Surface
        key={world.id}
        as="button"
        type="button"
        tone="card"
        padding="sm"
        interactive
        active={selected}
        role="radio"
        tabIndex={selected || (!hasSelectedWorld && index === 0) ? 0 : -1}
        aria-checked={selected}
        aria-label={worldOptionLabel(world)}
        onClick={() => { onSelect(world.id); onClose(); }}
        onKeyDown={(event) => moveRadio(event, index)}
        className="flex w-full items-center gap-3 text-left"
      >
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[var(--nimi-radius-md)] bg-[var(--nimi-action-primary-bg)] text-sm font-semibold text-[var(--nimi-action-primary-text)]">
          {world.name.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-[var(--nimi-text-primary)]">{world.name}</span>
            {recommended ? <StatusBadge tone="info">{t('create.world.defaultBadge')}</StatusBadge> : null}
          </div>
          <div className="truncate text-xs text-[var(--nimi-text-muted)]">{world.tagline || world.description || worldOptionLabel(world)}</div>
        </div>
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-[var(--nimi-border-strong)]" aria-hidden="true">
          {selected ? <span className="h-2.5 w-2.5 rounded-full bg-[var(--nimi-action-primary-bg)]" /> : null}
        </span>
      </Surface>
    );
  };

  return (
    <OverlayShell
      open={open}
      kind="dialog"
      size="sm"
      onClose={onClose}
      title={t('create.world.select')}
      footer={<div className="text-center text-xs text-[var(--nimi-text-muted)]">{t('create.world.selectionNote')}</div>}
      data-testid="realm-persona-world-picker"
    >
      <div className="grid gap-4">
        {unavailableWorlds.length > 0 ? <InlineAlert tone="warning">{t('create.world.partialUnavailable', { count: unavailableWorlds.length })}</InlineAlert> : null}
        <SearchField
          value={search}
          maxLength={100}
          placeholder={t('create.world.search')}
          aria-label={t('create.world.search')}
          onChange={(event) => setSearch(event.currentTarget.value)}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(event) => {
            setSearch(event.currentTarget.value);
            setComposing(false);
          }}
        />
        {page.isError && <InlineAlert tone="warning" action={
          <Button tone="secondary" onClick={() => void (page.isFetchNextPageError ? page.fetchNextPage() : page.refetch())}>
            {t('common.retry')}
          </Button>
        }>{t('create.worldSelectionUnavailable')}</InlineAlert>}
        {page.isLoading && <p role="status" className="m-0 text-sm text-[var(--nimi-text-muted)]">{t('create.world.loadingDescription')}</p>}
        {page.isSuccess && orderedWorlds.length === 0 && <EmptyState title={t('create.world.noMatches')} />}
        {orderedWorlds.length > 0 && (
          <div role="radiogroup" aria-label={t('create.world.select')} className="grid max-h-[52vh] gap-4 overflow-y-auto">
            {groups.recommended.length > 0 ? <section className="grid gap-2"><h3 className="m-0 text-xs font-semibold text-[var(--nimi-text-muted)]">{t('create.world.recommended')}</h3>{groups.recommended.map((world, index) => renderWorld(world, index, true))}</section> : null}
            {groups.others.length > 0 ? <section className="grid gap-2"><h3 className="m-0 text-xs font-semibold text-[var(--nimi-text-muted)]">{t('create.world.all')}</h3>{groups.others.map((world, index) => renderWorld(world, groups.recommended.length + index, false))}</section> : null}
          </div>
        )}
        {page.hasNextPage && !page.isFetchNextPageError && (
          <Button tone="secondary" loading={page.isFetchingNextPage} onClick={() => void page.fetchNextPage()}>
            {t('create.world.more')}
          </Button>
        )}
        {unavailableWorlds.map((world) => <Surface key={world.id} padding="sm" data-world-id={world.id}>
          <StatusBadge tone="warning">{t('shared.worldUnavailable')}</StatusBadge>
        </Surface>)}
      </div>
    </OverlayShell>
  );
}

export function WorldLoadingPanel() {
  const { t } = useStudioI18n();
  return <EmptyState title={t('create.world.loadingTitle')} description={t('create.world.loadingDescription')} />;
}
