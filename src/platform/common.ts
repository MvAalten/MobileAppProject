/**
 * Types and errors shared by every capability in `src/platform/`. This file imports
 * nothing native, so feature code and tests can use it anywhere.
 */

/**
 * The capabilities behind the platform interface. Each name maps to one interface file:
 * `secretStore` to `secret-store.ts`, `files` to `files.ts`, `biometrics` to `biometrics.ts`,
 * `location` to `location.ts`, `camera` to `camera.ts`, `crypto` to `crypto.ts` and `vibration` to `vibration.ts`.
 */
export type CapabilityName =
  | 'secretStore'
  | 'files'
  | 'biometrics'
  | 'location'
  | 'camera'
  | 'crypto'
  | 'vibration';

/**
 * What an implementation can do in this build:
 * - `available`: it works on this device (it may still need a runtime permission);
 * - `not-implemented`: planned, but a later ticket has not built it yet. Every method
 *   rejects with `NotImplementedError`;
 * - `unavailable`: this platform does not have it (web). Every method rejects with
 *   `PlatformUnavailableError`.
 */
export type CapabilitySupport = 'available' | 'not-implemented' | 'unavailable';

/** Every capability object carries its support level, so callers can check before calling. */
export interface Capability {
  readonly support: CapabilitySupport;
}

/** A runtime permission (location, camera). */
export type PermissionState = 'granted' | 'denied' | 'undetermined';

/** Returned by anything that delivers events over time. Call `remove()` to stop. */
export interface Subscription {
  remove(): void;
}

/** A capability that is planned but not built yet. A later ticket replaces the stub. */
export class NotImplementedError extends Error {
  readonly capability: CapabilityName;
  readonly method: string;

  constructor(capability: CapabilityName, method: string) {
    super(`${capability}.${method} is not implemented yet.`);
    this.name = 'NotImplementedError';
    this.capability = capability;
    this.method = method;
  }
}

/** The capability does not exist on this platform (for now: web). */
export class PlatformUnavailableError extends Error {
  readonly capability: CapabilityName;
  readonly method: string;
  readonly platform: string;

  constructor(capability: CapabilityName, method: string, platform = 'web') {
    super(`${capability}.${method} is not available on ${platform}.`);
    this.name = 'PlatformUnavailableError';
    this.capability = capability;
    this.method = method;
    this.platform = platform;
  }
}

/** A method that always returns a promise rejected with `NotImplementedError`. */
export function notImplemented(capability: CapabilityName, method: string) {
  return (..._args: unknown[]): Promise<never> =>
    Promise.reject(new NotImplementedError(capability, method));
}

/** A method that always returns a promise rejected with `PlatformUnavailableError`. */
export function unavailable(capability: CapabilityName, method: string, platform = 'web') {
  return (..._args: unknown[]): Promise<never> =>
    Promise.reject(new PlatformUnavailableError(capability, method, platform));
}
