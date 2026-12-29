import { useLocation } from 'react-router-dom';

export function personaPath(id: string): string {
  return `/portfolio/id/${encodeURIComponent(id)}`;
}

export function usePersonaId(): string | undefined {
  // React Router turns both "/" and a literal "%2F" into "/" in useParams.
  // Decode the original segment once to keep these different IDs distinct.
  const segment = /^\/portfolio\/id\/([^/]+)/i.exec(useLocation().pathname)?.[1];
  if (!segment) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}
