import { useEffect, useState } from 'react';

import { checkStorage, type StorageStatus } from '@/db';

/** Check the encrypted database once when the screen mounts. */
export function useStorageStatus(): StorageStatus {
  const [status, setStatus] = useState<StorageStatus>({ state: 'checking' });

  useEffect(() => {
    let active = true;
    checkStorage().then((result) => {
      if (active) setStatus(result);
    });
    return () => {
      active = false;
    };
  }, []);

  return status;
}
