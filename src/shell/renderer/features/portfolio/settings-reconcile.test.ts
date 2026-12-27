import { expect, it } from 'vitest';
import { createOwnerPersonaSettingsDraft } from './setting-proposal.js';
import { reconcileSettings } from './settings-reconcile.js';
import { readPersonaSettings } from './portfolio-settings-client.js';
import { persona } from './portfolio-client.test-helpers.js';

it('keeps local-only edits, takes remote-only fields and requires decisions on overlapping changes', () => {
  const base = readPersonaSettings(persona);
  const draft = { ...createOwnerPersonaSettingsDraft(base), displayName: 'My title', greeting: 'Local line', naturalLanguageIntent: 'Shorter' };
  const current = { ...base, greeting: 'Remote line', description: 'New summary', homeWorldId: 'other' };
  const pending = reconcileSettings(base, draft, current, {});
  expect(pending.conflicts).toEqual(['greeting']);
  expect(pending.resolved).toBe(false);
  const resolved = reconcileSettings(base, draft, current, { greeting: 'mine' });
  expect(resolved.resolved).toBe(true);
  expect(resolved.merged).toMatchObject({ greeting: 'Local line', displayName: 'My title', worldId: 'other', description: 'New summary', naturalLanguageIntent: 'Shorter' });
  expect(reconcileSettings(base, draft, current, { greeting: 'latest' }).merged.greeting).toBe('Remote line');
  expect(draft.greeting).toBe('Local line');
});

it('does not create a false conflict on identical text or another field on a declaration', () => {
  const before = readPersonaSettings(persona);
  const draft = { ...createOwnerPersonaSettingsDraft(before), greeting: 'Agreed', speakingText: 'Terse' };
  const result = reconcileSettings(before, draft, { ...before, greeting: 'Agreed',
    lorebookDeclaration: { ...before.lorebookDeclaration!, behavior: ['New behavior'] } }, {});
  expect(result.conflicts).toEqual([]);
  expect(result.merged).toMatchObject({ greeting: 'Agreed', speakingText: 'Terse', behaviorText: 'New behavior' });
});
