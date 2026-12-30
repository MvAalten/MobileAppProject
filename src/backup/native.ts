/**
 * Re-exports the device side of the backup export from `src/platform/backup.device.ts`.
 * Import from here so tests can mock `@/backup/native`; this file has no device imports.
 */
export * from '@/platform/backup.device';
