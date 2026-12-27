import { createContext, useContext } from 'react';

/**
 * Opens the persona settings editor dialog owned by `PersonaWorkspaceFrame`.
 * Available to anything rendered inside the frame (hero header edit action,
 * overview edit-profile action).
 */
export const PersonaSettingsEditorContext = createContext<(() => void) | null>(null);

export function useOpenPersonaSettingsEditor(): () => void {
  const openSettingsEditor = useContext(PersonaSettingsEditorContext);
  if (!openSettingsEditor) {
    throw new Error('useOpenPersonaSettingsEditor must be used within PersonaWorkspaceFrame.');
  }
  return openSettingsEditor;
}

/**
 * Opens the visual identity change dialog owned by `PersonaWorkspaceFrame`.
 * Used by the hero avatar edit affordance.
 */
export const PersonaVisualIdentityEditorContext = createContext<(() => void) | null>(null);

export function useOpenPersonaVisualIdentityEditor(): () => void {
  const openVisualIdentityEditor = useContext(PersonaVisualIdentityEditorContext);
  if (!openVisualIdentityEditor) {
    throw new Error('useOpenPersonaVisualIdentityEditor must be used within PersonaWorkspaceFrame.');
  }
  return openVisualIdentityEditor;
}

/**
 * Opens the voice editor dialog owned by `PersonaWorkspaceFrame`.
 * Used by the hero avatar voice affordance when no playable voice preview
 * exists.
 */
export const PersonaVoiceEditorContext = createContext<(() => void) | null>(null);

export function useOpenPersonaVoiceEditor(): () => void {
  const openVoiceEditor = useContext(PersonaVoiceEditorContext);
  if (!openVoiceEditor) {
    throw new Error('useOpenPersonaVoiceEditor must be used within PersonaWorkspaceFrame.');
  }
  return openVoiceEditor;
}
