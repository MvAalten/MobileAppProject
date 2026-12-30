/**
 * A real SQLite database in memory (Node's built-in node:sqlite), behind the same `execute` shape
 * as the app's NativeConnection. Only for tests of SQL that does not need SQLCipher.
 */
import { DatabaseSync } from 'node:sqlite';

type Params = (string | number | null)[];

export type MemorySql = {
  execute(sql: string, params?: Params): Promise<{ rows: Record<string, unknown>[] }>;
  /** Run `fn` between BEGIN and COMMIT, or ROLLBACK and rethrow, like op-sqlite's transaction. */
  transaction(fn: (tx: MemorySql) => Promise<void>): Promise<void>;
  close(): void;
  raw: DatabaseSync;
};

export function openMemorySql(): MemorySql {
  const raw = new DatabaseSync(':memory:');
  const sql: MemorySql = {
    raw,
    async execute(text, params = []) {
      const statement = raw.prepare(text);
      if (statement.columns().length > 0) {
        return { rows: statement.all(...params) as Record<string, unknown>[] };
      }
      statement.run(...params);
      return { rows: [] };
    },
    async transaction(fn) {
      raw.exec('BEGIN');
      try {
        await fn(sql);
        raw.exec('COMMIT');
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
    close() {
      raw.close();
    },
  };
  return sql;
}
