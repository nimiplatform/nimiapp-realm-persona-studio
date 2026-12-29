import { createStudioTestScope, StudioTestProviders } from '../../../../../test/studio-scope.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureStudioI18nInitialized } from '../../../i18n/studio-i18n.js';
import { WorldPicker, useSelectedWorld } from './world-picker.js';

const worlds = ['A', 'B', 'C'].map(name => ({ id: name, name }));
function record({ id, name }: typeof worlds[number]) {
  return { id, visibility: 'public', core: { identity: { name }, presentation: {}, assets: {} } };
}
beforeEach(async () => { await ensureStudioI18nInitialized().changeLanguage('en'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function showPicker(rows = worlds, initial = 'A', firstPage?: Promise<ReturnType<typeof record>[]>) {
  const close = vi.fn();
  const select = vi.fn();
  const get = vi.fn(async (id: string) => {
    const item = rows.find(row => row.id === id);
    if (!item) throw new Error('not found');
    return record(item);
  });
  const list = vi.fn(async ({take, q, afterId}: {take: number; q?: string; afterId?: string}) => {
    const start = afterId ? rows.findIndex(row => row.id === afterId) + 1 : 0;
    return rows.slice(start).filter(row => !q || row.name.includes(q)).slice(0, take).map(record);
  });
  if (firstPage) list.mockReturnValueOnce(firstPage);
  const scope = createStudioTestScope({ realm: { worldCore: { get, list } } });
  function Picker() {
    const [selected, setSelected] = useState(initial);
    const current = useSelectedWorld(selected);
    return <>
      <output>{current.data?.name}</output>
      <WorldPicker open selectedWorldId={selected}
        onSelect={id => { select(id); setSelected(id); }} onClose={close} />
    </>;
  }
  render(<StudioTestProviders scope={scope}><QueryClientProvider client={new QueryClient()}>
    <Picker />
  </QueryClientProvider></StudioTestProviders>);
  await screen.findByRole('radio', { name: rows.find(row => row.name)!.name });
  return { close, select, get, list };
}

it('keeps OASIS selectable while the first page loads and retries a failed list without losing the selection', async () => {
  let fail!: () => void;
  const firstPage = new Promise<never>((_, reject) => { fail = () => reject(new Error('Unavailable')); });
  const { list, select } = await showPicker([{ id: 'OASIS', name: '绿洲' }, ...worlds], 'OASIS', firstPage);
  expect(screen.getByText('Loading worlds…')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '绿洲' }).getAttribute('aria-checked')).toBe('true');
  fail();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await screen.findByRole('radio', { name: 'B' });
  expect(screen.queryByText('Loading worlds…')).toBeNull();
  expect(screen.getByRole('radio', { name: '绿洲' }).getAttribute('aria-checked')).toBe('true');
  expect(list).toHaveBeenCalledTimes(2);
  expect(select).not.toHaveBeenCalled();
});

it('hides old choices immediately and only searches the completed input after composition', async () => {
  const { list, select } = await showPicker([...worlds, { id: 'west', name: '西湖' }]);
  const input = screen.getByRole('searchbox');
  vi.useFakeTimers();
  fireEvent.change(input, { target: { value: 'B' } });
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'xi' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(list).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
  fireEvent.change(input, { target: { value: '西' } });
  fireEvent.compositionEnd(input);
  fireEvent.change(input, { target: { value: '西湖' } });
  expect(list).toHaveBeenCalledTimes(1);
  expect((await screen.findByRole('radio', { name: '西湖' })).tabIndex).toBe(0);
  expect(list).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenLastCalledWith({ take: 20, q: '西湖' });
  expect(select).not.toHaveBeenCalled();
});

it('resolves the exact OASIS beyond the first 100, pages by ID and keeps an off-page selection', async () => {
  const rows = Array.from({length: 102}, (_, i) => ({ id: String(i).padStart(3, '0'), name: i === 0 ? 'OASIS' : 'Place ' + i }));
  rows.push({id: 'OASIS', name: '绿洲'});
  const { get, list, select } = await showPicker(rows, 'OASIS');
  expect(get).toHaveBeenCalledWith('OASIS');
  expect((await screen.findByRole('radio', {name:'绿洲'})).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', {name:'OASIS'}).getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', {name:'Show more worlds'}));
  await screen.findByRole('radio', { name: 'Place 20' });
  expect(list).toHaveBeenCalledWith({take: 20, afterId: '019'});
  fireEvent.change(screen.getByRole('searchbox'), {target:{value:'Place 101'}});
  await screen.findByRole('radio', {name:'Place 101'});
  expect(list).toHaveBeenLastCalledWith({take:20, q:'Place 101'});
  expect(screen.queryByRole('radio', {name:'绿洲'})).toBeNull();
  expect(document.querySelector('output')?.textContent).toBe('绿洲');
  expect(select).not.toHaveBeenCalled();
});

describe('world selection keyboard interaction', () => {
  it('moves focus and selection without closing, and keeps one radio tab stop', async () => {
    const { close } = await showPicker();
    const radios = screen.getAllByRole('radio');
    radios[0]!.focus();
    fireEvent.keyDown(radios[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('wraps at both ends and supports Home and End', async () => {
    const { close } = await showPicker();
    const radios = screen.getAllByRole('radio');
    fireEvent.keyDown(radios[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[2]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(radios[0]);
    fireEvent.keyDown(radios[0]!, { key: 'End' });
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(radios[0]);
    expect(close).not.toHaveBeenCalled();
  });

  it('commits and closes only when an option is activated', async () => {
    const { close } = await showPicker();
    fireEvent.click(screen.getAllByRole('radio')[1]!);
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps a tab stop after the selected world is filtered out', async () => {
    await showPicker();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search world names' }), { target: { value: 'B' } });
    await screen.findByRole('radio', { name: 'B' });
    expect(screen.getAllByRole('radio').map((radio) => radio.tabIndex)).toEqual([0]);
  });

  it('keeps valid worlds selectable while displaying an unavailable entry without a radio', async () => {
    const {select} = await showPicker([{ id: 'missing-name', name: '' }, ...worlds]);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByText(/Unavailable worlds: 1/)).toBeTruthy();
    expect(screen.getByText('World temporarily unavailable')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('radio')[1]!);
    expect(select).toHaveBeenCalledWith('B');
  });
});
