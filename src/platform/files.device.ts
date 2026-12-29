/**
 * Android file store on expo-file-system's `File`/`Directory`/`Paths` API. Every method is
 * async, so a synchronous native error becomes a rejected promise. `Paths` is only read
 * inside the methods, never when the module loads.
 */
import { Directory, File, Paths } from 'expo-file-system';

import { checkExtension, splitRelativePath, type FileStore, type TempFile } from './files';

/** Folder name for temp files, inside the app's cache folder. */
export const TEMP_FOLDER = 'tmp';

function privateFile(path: string): File {
  return new File(Paths.document, ...splitRelativePath(path));
}

function tempFolder(): Directory {
  return new Directory(Paths.cache, TEMP_FOLDER);
}

function ensureParent(file: File): void {
  file.parentDirectory.create({ intermediates: true, idempotent: true });
}

function deleteIfExists(file: File): void {
  if (file.exists) file.delete();
}

let tempCounter = 0;

export const files: FileStore = {
  support: 'available',

  async exists(path) {
    return privateFile(path).exists;
  },

  async readText(path) {
    return privateFile(path).text();
  },

  async writeText(path, content) {
    const file = privateFile(path);
    ensureParent(file);
    await file.write(content);
  },

  async readBytes(path) {
    return privateFile(path).bytes();
  },

  async writeBytes(path, content) {
    const file = privateFile(path);
    ensureParent(file);
    await file.write(content);
  },

  async delete(path) {
    deleteIfExists(privateFile(path));
  },

  async createTempFile(extension): Promise<TempFile> {
    const ext = checkExtension(extension);
    const folder = tempFolder();
    folder.create({ intermediates: true, idempotent: true });
    tempCounter += 1;
    const file = new File(folder, `${Date.now().toString(36)}-${tempCounter}.${ext}`);
    file.create();
    return {
      uri: file.uri,
      delete: async () => deleteIfExists(file),
    };
  },

  async deleteAllTempFiles() {
    const folder = tempFolder();
    if (folder.exists) folder.delete();
  },
};
