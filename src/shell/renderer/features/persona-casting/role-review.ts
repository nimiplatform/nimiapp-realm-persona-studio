import type { StudioScope } from '../../app-shell/studio-scope.js';
import { getStudioClient } from '../../app-shell/studio-platform.js';
import type { OwnerPersonaCharacter } from '../portfolio/portfolio-data.js';
import { characterWritingFromDeclaration, characterWritingIssues } from '../portfolio/persona-character-authoring.js';
import { readSelection, type IdentityRole, type StudioSelection } from '../portfolio/studio-identity.js';

// Check the author’s saved work. Stage casting never depends on whether
// another application can establish a persistent character.
export function castingReadiness(persona?: OwnerPersonaCharacter) {
  if (!persona || persona.visibility === 'system') return 'unavailable';
  if (characterWritingIssues(characterWritingFromDeclaration(persona.lorebookDeclaration)).length > 0) return 'writing';
  return persona.validity.status === 'valid' && !persona.validity.issues.length ? 'ready' : 'blocked';
}

export type RoleSelections = Readonly<Record<IdentityRole, StudioSelection | null>>;
export type RoleReview = Readonly<{ persona: OwnerPersonaCharacter; selections: RoleSelections }>;

export async function readRoleReview(scope: StudioScope, personaId: string): Promise<RoleReview> {
  const [persona, portrait, cover, voice] = await Promise.all([
    getStudioClient(scope).realm.personaCharacter.getOwned(personaId),
    readSelection(scope, personaId, 'portrait'),
    readSelection(scope, personaId, 'cover'),
    readSelection(scope, personaId, 'voice'),
  ]);
  scope.signal.throwIfAborted();
  if (persona.id !== personaId) throw new Error('Unexpected persona');
  return { persona, selections: { portrait, cover, voice } };
}

export function sameRoleReview(before: RoleReview, after: RoleReview) {
  return before.persona.id === after.persona.id && before.persona.worldId === after.persona.worldId
    && before.persona.contentHash === after.persona.contentHash && before.persona.sourceHash === after.persona.sourceHash
    && before.persona.visibility === after.persona.visibility
    && before.persona.contentRevision === after.persona.contentRevision
    && castingReadiness(before.persona) === castingReadiness(after.persona)
    && (['portrait', 'cover', 'voice'] as const).every((role) => {
      const a = before.selections[role];
      const b = after.selections[role];
      return a?.historyId === b?.historyId && a?.artifactId === b?.artifactId && a?.sha256 === b?.sha256 && a?.mime === b?.mime
        && a?.voiceChoice?.name === b?.voiceChoice?.name && a?.voiceChoice?.model === b?.voiceChoice?.model
        && a?.voiceChoice?.modelKey === b?.voiceChoice?.modelKey && a?.voiceChoice?.voiceId === b?.voiceChoice?.voiceId;
    });
}
