import { createOwnerPersonaSettingsDraft, type OwnerPersonaSettingsDraft, type OwnerPersonaSettingsSnapshot } from './setting-proposal.js';

export type EditableField = Exclude<keyof OwnerPersonaSettingsDraft, 'naturalLanguageIntent'>;
export type Resolutions = Partial<Record<EditableField, 'mine' | 'latest'>>;

// The editor never retries a save from a conflict. It computes a proposed
// edit against the new source and leaves the actual commit to the author.
export function reconcileSettings(base: OwnerPersonaSettingsSnapshot, mine: OwnerPersonaSettingsDraft,
  current: OwnerPersonaSettingsSnapshot, choices: Resolutions) {
  const original = createOwnerPersonaSettingsDraft(base);
  const latest = createOwnerPersonaSettingsDraft(current);
  const merged = { ...latest, naturalLanguageIntent: mine.naturalLanguageIntent };
  const updated: EditableField[] = [];
  const conflicts: EditableField[] = [];
  for (const key of Object.keys(original) as (keyof OwnerPersonaSettingsDraft)[]) {
    if (key === 'naturalLanguageIntent') continue;
    if (original[key] !== latest[key]) updated.push(key);
    if (mine[key] === original[key] || mine[key] === latest[key]) continue;
    if (original[key] !== latest[key]) {
      conflicts.push(key);
      if (choices[key] !== 'mine') continue;
    }
    merged[key] = mine[key];
  }
  return { latest, merged, updated, conflicts, resolved: conflicts.every(key => choices[key] !== undefined) };
}
