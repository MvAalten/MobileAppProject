/** Web has no app-private file storage here. Every method rejects with `PlatformUnavailableError`. */
import { unavailable } from './common';
import type { FileStore } from './files';

export const TEMP_FOLDER = 'tmp';

export const files: FileStore = {
  support: 'unavailable',
  exists: unavailable('files', 'exists'),
  readText: unavailable('files', 'readText'),
  writeText: unavailable('files', 'writeText'),
  readBytes: unavailable('files', 'readBytes'),
  writeBytes: unavailable('files', 'writeBytes'),
  delete: unavailable('files', 'delete'),
  createTempFile: unavailable('files', 'createTempFile'),
  deleteAllTempFiles: unavailable('files', 'deleteAllTempFiles'),
};
