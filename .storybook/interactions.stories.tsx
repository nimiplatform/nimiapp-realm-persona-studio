import { useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@nimiplatform/kit/ui';
import { WorldPicker } from '../src/shell/renderer/features/portfolio/create-realm-persona-workspace/world-picker.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStudioTestScope, StudioTestProviders } from '../src/test/studio-scope-context.js';
import { VisualImageEditorWorkspace } from '../src/shell/renderer/features/portfolio/visual-image-editor.js';
import { AssetImageGrid } from '../src/shell/renderer/features/assets-library/assets-library-page.js';
import type { AssetLibraryEntry } from '../src/shell/renderer/features/assets-library/asset-library-data.js';
import { PERSONA_WORKSPACE_VISUAL_FIXTURE_DETAILS } from '../src/shell/renderer/features/persona-detail/persona-workspace.visual-fixture.js';
import { useStudioI18n } from '../src/shell/renderer/i18n/use-studio-i18n.js';

// Component presentation fixtures. Protected artifact calls remain real and unavailable without the host.
const meta = { title: 'Studio/Interactions', parameters: { layout: 'padded' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function WorldSelection({ empty = false, partial = false, failFirstList = false }: { empty?: boolean; partial?: boolean; failFirstList?: boolean }) {
  const { t } = useStudioI18n();
  const [selected, setSelected] = useState('OASIS');
  const [open, setOpen] = useState(true);
  const [client] = useState(() => new QueryClient());
  const unavailable = useRef(failFirstList);
  const names = empty ? [] : ['OASIS','EDEN','NEBULA', ...(partial ? [''] : [])];
  const rows = names.map(name => ({ id: name || 'visual-unavailable', visibility: 'public',
    core: { identity: { name }, presentation: {}, assets: {} } }));
  const scope = createStudioTestScope({ realm: { worldCore: {
    get: async (id: string) => rows.find(row => row.id === id) ?? null,
    list: async ({q}: {q?: string}) => {
      if (unavailable.current) {
        unavailable.current = false;
        throw new Error('World list unavailable');
      }
      return rows.filter(row => !q || row.core.identity.name.includes(q));
    },
  } } });
  return <StudioTestProviders scope={scope}><QueryClientProvider client={client}>
    <Button onClick={() => setOpen(true)}>{t('create.world.select')}</Button>
    <WorldPicker open={open} selectedWorldId={selected} onSelect={setSelected} onClose={() => setOpen(false)} />
  </QueryClientProvider></StudioTestProviders>;
}
const persona = PERSONA_WORKSPACE_VISUAL_FIXTURE_DETAILS['visual-xiaomi']!;
function ImportedActions() {
  const [entries, setEntries] = useState<AssetLibraryEntry[]>([{
    id: 'visual-imported', title: 'Imported reference', mediaKind: 'image', sourceKind: 'imported',
    reviewState: 'candidate-only', previewUrl: persona.avatarUrl,
    provenance: { kind: 'local-import', id: '01J00000000000000000000001' }, createdAt: '2026-09-30T00:00:00Z',
  }]);
  const [selected, setSelected] = useState('');
  return <><AssetImageGrid entries={entries} onSelect={(entry) => setSelected(entry.title)}
    onRemove={(entry) => setEntries((current) => current.filter((candidate) => candidate.id !== entry.id))} /><p role="status">{selected}</p></>;
}
export const WorldKeyboard: Story = { render: () => <WorldSelection /> };
export const WorldEmpty: Story = { render: () => <WorldSelection empty /> };
export const WorldPartial: Story = { render: () => <WorldSelection partial /> };
export const WorldUnavailable: Story = { render: () => <WorldSelection failFirstList /> };
export const ImportedImageActions: Story = { render: () => <ImportedActions /> };
export const ImageEditor: Story = { render: () => <VisualImageEditorWorkspace persona={persona} onHistoryUpdated={async () => {}} /> };
export const ImageEditorEmpty: Story = { render: () => <VisualImageEditorWorkspace persona={{ ...persona, avatarUrl: null }} onHistoryUpdated={async () => {}} /> };
