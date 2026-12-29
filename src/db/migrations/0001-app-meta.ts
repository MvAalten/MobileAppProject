import type { Migration } from './types';

/**
 * v1: a small key/value table for app-level facts (for example when the database was
 * created, or which reference data is loaded). It exists mainly so the migration system
 * runs a real statement from the start; domain tables come in later tickets.
 */
export const appMeta: Migration = {
  version: 1,
  name: 'app_meta',
  async up(tx) {
    await tx.execute(
      'CREATE TABLE app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT',
    );
  },
};
