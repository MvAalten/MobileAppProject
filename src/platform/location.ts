/**
 * GPS location for recording runs: one fix, or a stream of fixes every 1, 3 or 5 seconds.
 *
 * Status: not implemented yet. `location.device.ts` rejects with `NotImplementedError`; the GPS
 * tickets (foreground service, "waiting for GPS" state, point batches) fill it in. Web
 * (`location.device.web.ts`) rejects.
 *
 * Planned library (a plan, not a decision; the GPS ticket decides):
 * a small local Expo module (Kotlin, Expo Modules API) on the platform
 * `android.location.LocationManager` with `GPS_PROVIDER`, plus the foreground service that
 * keeps recording with the screen off. That is AOSP code: open source, no Google Play
 * services, and GPS needs no network. Not `expo-location`: on Android it uses the Fused
 * Location Provider from Google Play services (`play-services-location`), which is
 * closed source, needs Play services on the phone and is banned by `make deps`' rules.
 * Alternative to evaluate: `@react-native-community/geolocation` (MIT) with
 * `locationProvider: 'android'`; check first that its Gradle build does not pull in
 * `play-services-location`.
 */
import type { Capability, PermissionState, Subscription } from './common';

export type LocationFix = {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy radius in metres, or null if unknown. */
  accuracyMeters: number | null;
  altitudeMeters: number | null;
  speedMetersPerSecond: number | null;
  /** Time of the fix, in ms since the Unix epoch (from the GPS, not the wall clock). */
  timestamp: number;
};

export type WatchOptions = {
  /** Requested interval between fixes, in ms (the app offers 1000, 3000 and 5000). */
  intervalMs: number;
};

/**
 * Named `GpsLocation`, not `Location`, so importing it does not shadow the DOM global
 * `Location` (window.location's type), which the web build can see.
 */
export interface GpsLocation extends Capability {
  getPermission(): Promise<PermissionState>;
  /** Ask for fine location permission. Background location is not requested here. */
  requestPermission(): Promise<PermissionState>;
  /** One fresh fix. Rejects if there is no permission or no fix in time. */
  getCurrentFix(): Promise<LocationFix>;
  /** Fixes until `remove()` is called on the result. */
  watchFixes(
    options: WatchOptions,
    onFix: (fix: LocationFix) => void,
    onError?: (error: Error) => void,
  ): Promise<Subscription>;
}
