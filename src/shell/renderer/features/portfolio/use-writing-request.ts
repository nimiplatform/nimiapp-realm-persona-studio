import { useCallback, useEffect, useRef, useState } from 'react';
import { useStudioConnected, useStudioScope, type StudioScope } from '../../app-shell/studio-scope.js';

// Each explicit writing action owns its signal, including any format correction.
// A late completion cannot unlock the next request or update a reopened draft.
export function useWritingRequest(key: string) {
  const scope = useStudioScope();
  const connected = useStudioConnected();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
  }, []);
  useEffect(() => {
    setBusy(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [key, scope.signal]);

  async function run(work: (captured: StudioScope) => Promise<void>) {
    if (active.current || !connected || scope.signal.aborted) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    const signal = AbortSignal.any([scope.signal, controller.signal]);
    try {
      await work({ ...scope, signal });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return { run, busy, cancel };
}
