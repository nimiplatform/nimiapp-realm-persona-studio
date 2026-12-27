import { OpeningWorkshop } from '../src/shell/renderer/features/persona-workshop/opening-workshop.js';
import { ReviewChecks } from '../src/shell/renderer/features/portfolio/create-realm-persona-workspace/review-checks.js';

import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CharacterWritingFields } from '../src/shell/renderer/features/persona-workshop/character-writing-fields.js';
import { StudioVoiceSelector } from '../src/shell/renderer/features/portfolio/studio-voice-selector.js';

const meta = { title: 'Studio/Review controls', parameters: { layout: 'padded' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function Writing({ invalid = false }: { invalid?: boolean }) {
  const [value, setValue] = useState({
    characterIdentity: invalid ? '' : '一位整理灯塔书信的修信人。',
    behaviorText: '先倾听，再问一个具体的问题。',
    speakingText: '短句，温和。',
    boundariesText: '不编造共同经历。',
  });
  return <CharacterWritingFields value={value} onChange={(patch) => setValue({ ...value, ...patch })} showErrors />;
}
export const WritingDraft: Story = { render: () => <Writing /> };
export const WritingInvalid: Story = { render: () => <Writing invalid /> };
export const VoiceLoading: Story = { render: () => <StudioVoiceSelector value="" onChange={() => {}} catalogue={{ voices: [], loading: true, unavailable: false, refresh: () => {} }} /> };
export const VoiceUnavailable: Story = { render: () => <StudioVoiceSelector value="" onChange={() => {}} catalogue={{ voices: [], loading: false, unavailable: true, refresh: () => {} }} /> };

export const OpeningExercise: Story = {
  render: () => <OpeningWorkshop context={{
    name: 'Mira', introduction: 'A bookseller.', greeting: 'One more page?', identity: 'Night shift bookseller.',
    behavior: 'Listen first.', speaking: 'Short sentences.', boundaries: 'Never pry.',
  }} onAdopt={() => {}} />,
};
export const MissingFields: Story = {
  render: () => <ReviewChecks errors={{
    handle: { kind: 'handle-unavailable', field: 'handle' },
    ruleText: { kind: 'rule-text-missing', field: 'ruleText' },
  }} worldsLoading={false} worldsUnavailable={false} checking={false} onGo={() => {}} />,
};
export const ReadyToCreate: Story = {
  render: () => <ReviewChecks errors={{}} worldsLoading={false} worldsUnavailable={false} checking={false} onGo={() => {}} />,
};
