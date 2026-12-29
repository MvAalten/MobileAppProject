import { createContext, useContext } from 'react';

import { defaultAppLock, isAppLockSupported, type AppLock, type LockStatus } from '@/lock';

export type AppLockContextValue = {
  appLock: AppLock;
  /** False on web, iOS (not built yet) and Android older than 8.0. */
  supported: boolean;
  /** Settings calls this after it turned the lock on or off or changed biometrics. */
  settingsChanged: (status: LockStatus) => void;
};

/** Outside `AppLockGate` (for example a screen test) settings changes go nowhere. */
export const AppLockContext = createContext<AppLockContextValue>({
  appLock: defaultAppLock,
  supported: isAppLockSupported,
  settingsChanged: () => {},
});

export function useAppLock(): AppLockContextValue {
  return useContext(AppLockContext);
}
