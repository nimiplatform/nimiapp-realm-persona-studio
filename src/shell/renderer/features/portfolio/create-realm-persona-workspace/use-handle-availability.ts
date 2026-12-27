import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStudioScope } from '@renderer/app-shell/studio-scope.js';
import { checkCreateRealmPersonaHandleAvailability } from '../portfolio-client.js';

// Each check reads the complete owner portfolio. Never use the previous
// handle's result while the owner types or during a failed refresh.
export function useHandleAvailability(normalizedHandle: string) {
  const scope = useStudioScope();
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(normalizedHandle), 350);
    return () => window.clearTimeout(timer);
  }, [normalizedHandle]);
  const enabled = Boolean(normalizedHandle) && normalizedHandle === settled;
  const query = useQuery({
    queryKey: ['realm-persona-studio', 'create-persona-handle-availability', normalizedHandle],
    queryFn: () => checkCreateRealmPersonaHandleAvailability(scope, normalizedHandle),
    enabled,
  });
  return {
    query: {
      isFetching: query.isFetching || Boolean(normalizedHandle && !enabled),
      isError: query.isError || query.data?.ok === false,
      data: query.data,
      retry: () => void query.refetch(),
    },
    availability: enabled && !query.isFetching && !query.isError && query.data?.ok ? query.data.availability : null,
  };
}
