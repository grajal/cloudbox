import type { UsageResponse } from '@cloudbox/shared';
import { useCallback, useEffect, useState } from 'react';
import { getUsage } from '../api/usage';

/**
 * Loads the user's storage usage, and lets the caller ask for a fresh copy with `refresh()`
 * after an upload or a delete. On an error it keeps the last value: the usage bar is
 * informative, so it should never block the file browser.
 */
export function useUsage() {
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;

    getUsage()
      .then((result) => {
        if (!cancelled) setUsage(result);
      })
      .catch(() => {
        // Keep the previous value (or nothing): see the comment above.
      });

    // A newer request makes this result obsolete.
    return () => {
      cancelled = true;
    };
  }, [version]);

  return { usage, refresh };
}
