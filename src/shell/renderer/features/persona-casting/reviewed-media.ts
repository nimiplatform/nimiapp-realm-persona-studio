import type { StudioScope } from '../../app-shell/studio-scope.js';
import { readSelectionMedia, type StoredMediaIdentity } from '../portfolio/studio-identity.js';

// Check actual file content at the transfer boundary, before any write.
// A matching file name or even a matching byte count is insufficient.
export async function reviewedMedia(scope: StudioScope, selection: StoredMediaIdentity) {
  const blob = await readSelectionMedia(scope, selection);
  const bytes = await blob.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  scope.signal.throwIfAborted();
  const sha256 = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('');
  if ('sha256:' + sha256 !== selection.sha256) throw new Error('Selected media changed');
  return { content: new Uint8Array(bytes), sha256, mime: blob.type };
}
