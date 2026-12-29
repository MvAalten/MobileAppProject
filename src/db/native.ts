/**
 * Thin wrapper around the op-sqlite native module (built with SQLCipher, see the
 * "op-sqlite" block in package.json). This is the only file that imports op-sqlite,
 * so Jest can replace it with `jest.mock('@/db/native')`.
 */
import { open } from '@op-engineering/op-sqlite';

export type Row = Record<string, unknown>;

/** True on Android and iOS; `native.web.ts` exports false. */
export const isDatabaseAvailable = true;

/** The part of an op-sqlite connection the app uses. */
export type NativeConnection = {
  execute(sql: string, params?: (string | number | null)[]): Promise<{ rows: Row[] }>;
  close(): void;
};

/**
 * Open (or create) `name` in op-sqlite's default folder, which on Android is the app's
 * private `databases/` directory. `encryptionKey` goes to SQLCipher's `sqlite3_key_v2`.
 */
export function openNativeConnection(name: string, encryptionKey: string): NativeConnection {
  const db = open({ name, encryptionKey });
  return {
    execute: async (sql, params) => {
      const result = await db.execute(sql, params);
      return { rows: result.rows as Row[] };
    },
    close: () => db.close(),
  };
}
