import type { NativeTransaction } from '../native';

/**
 * One schema step. `up` runs inside a transaction that `migrate` opens; it must not
 * BEGIN, COMMIT, ROLLBACK or set `user_version` itself (migrate does that, in the same
 * transaction). Migrations are never edited after release and never run backwards.
 */
export type Migration = {
  /** The `user_version` after this migration. Contiguous: 1, 2, 3, … */
  version: number;
  /** Short snake_case name, shown in an error if the migration fails. */
  name: string;
  up(tx: NativeTransaction): Promise<void>;
};
