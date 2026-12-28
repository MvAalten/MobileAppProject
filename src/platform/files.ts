/**
 * Files: the app's private storage and short-lived temp files (camera captures, backup
 * import/export staging).
 *
 * Library: `expo-file-system` (MIT), already a direct dependency since ticket 4. Private
 * files live under `Paths.document` (Android: `/data/data/<package>/files/`), temp files
 * under `Paths.cache/tmp/` (Android: the app's `cache/` folder). Neither needs a storage
 * permission or is visible to other apps. Open source, no Google Play services, and the
 * implementation never uses the module's network functions (download/upload).
 *
 * Paths are relative to the private root, with `/` between folders (`exports/a.json`).
 * Absolute paths, `..`, `.`, empty segments and backslashes are rejected with
 * `InvalidPathError`, so feature code can never reach outside private storage.
 *
 * Implementations: `files.device.ts` (Android) and `files.device.web.ts` (web: rejects).
 * The system file picker (backup import) and sharing an export are later tickets.
 */
import type { Capability } from './common';

/** A temp file. Delete it as soon as it is no longer needed. */
export interface TempFile {
  /** `file://` URI, for native code that needs one (an image decoder, a file picker). */
  readonly uri: string;
  /** Delete the file. Also resolves when it is already gone. */
  delete(): Promise<void>;
}

export interface FileStore extends Capability {
  /** Whether `path` exists (as a file). */
  exists(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  /** Write `content` as UTF-8, replacing the file. Missing folders are created. */
  writeText(path: string, content: string): Promise<void>;
  readBytes(path: string): Promise<Uint8Array>;
  /** Write `content`, replacing the file. Missing folders are created. */
  writeBytes(path: string, content: Uint8Array): Promise<void>;
  /** Delete the file. Also resolves when it does not exist. */
  delete(path: string): Promise<void>;
  /** Create a new, empty temp file with the given extension (`jpg`, without the dot). */
  createTempFile(extension: string): Promise<TempFile>;
  /** Delete every temp file this app created (for example at startup, after a crash). */
  deleteAllTempFiles(): Promise<void>;
}

/** A path that is not a plain relative path inside private storage. */
export class InvalidPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPathError';
  }
}

/**
 * Check that `path` is a relative path such as `exports/a.json` and return its segments.
 * Throws `InvalidPathError` otherwise. The message does not repeat the path.
 */
export function splitRelativePath(path: string): string[] {
  if (typeof path !== 'string' || path === '') {
    throw new InvalidPathError('A file path must be a non-empty string.');
  }
  if (path.includes('\\') || path.includes('\0')) {
    throw new InvalidPathError('A file path must use "/" and contain no NUL characters.');
  }
  if (path.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) {
    throw new InvalidPathError('A file path must be relative to the app-private folder.');
  }
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new InvalidPathError('A file path must not contain empty, "." or ".." segments.');
  }
  return segments;
}

/** Check a temp file extension: 1-10 letters or digits, no dot. */
export function checkExtension(extension: string): string {
  if (typeof extension !== 'string' || !/^[a-zA-Z0-9]{1,10}$/.test(extension)) {
    throw new InvalidPathError('A temp file extension must be 1-10 letters or digits, without a dot.');
  }
  return extension;
}
