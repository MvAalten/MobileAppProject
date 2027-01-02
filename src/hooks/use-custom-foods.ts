/**
 * Holds the custom foods screen's state and runs its reads and writes: the full list (archived foods
 * included, the screen filters them), create, edit, archive and unarchive. Writes go through the custom
 * food data layer (`food/custom-foods.ts`) and the platform CSPRNG for new ids. Rules that can be pure
 * live in `food/custom-food-form-view-model.ts`.
 *
 * One write or read at a time: a call that starts while another runs resolves at once (false or null)
 * without touching the database, so a double tap writes once. Every failure is kept in `error` and
 * returned as false or null; a write reports success only when it was saved.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import {
  archiveCustomFood,
  createCustomFood,
  type CustomFood,
  type CustomFoodInput,
  listCustomFoods,
  unarchiveCustomFood,
  updateCustomFood,
} from '@/food/custom-foods';
import { deviceCrypto } from '@/platform';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

const REFRESH_FAILED = 'The change was saved, but the list could not refresh. Reopen Custom foods to see it.';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export type CustomFoodsState = {
  /** Every custom food, archived ones included. */
  foods: CustomFood[];
  /** False until the first read has finished (successfully or not). */
  ready: boolean;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** True while a read or write is running. Controls disable on this. */
  busy: boolean;
  reload: () => Promise<void>;
  /** Resolves the new food when it was saved, otherwise null. */
  create: (input: CustomFoodInput) => Promise<CustomFood | null>;
  /** Resolves true when the edit was saved. */
  update: (id: string, input: CustomFoodInput) => Promise<boolean>;
  /** Resolves true when the food was archived. */
  archive: (id: string) => Promise<boolean>;
  /** Resolves true when the food was unarchived. */
  unarchive: (id: string) => Promise<boolean>;
};

async function readAll(sql: Connection): Promise<CustomFood[]> {
  return listCustomFoods(sql, { includeArchived: true });
}

export function useCustomFoods(): CustomFoodsState {
  const [foods, setFoods] = useState<CustomFood[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  /** Single-flight: a call that starts while another runs resolves null without touching the database. */
  const once = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  /** Runs one action on the app connection. A failure is shown as `error`; the result is null then. */
  const attempt = useCallback(async <T,>(work: (sql: Connection) => Promise<T>): Promise<T | null> => {
    setError(null);
    try {
      return await work((await getDatabase()).connection);
    } catch (caught) {
      setError(messageOf(caught));
      return null;
    }
  }, []);

  const reload = useCallback(async () => {
    await once(async () => {
      const next = await attempt(readAll);
      if (next !== null) setFoods(next);
      setReady(true);
    });
  }, [attempt, once]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await readAll((await getDatabase()).connection);
        if (active) setFoods(next);
      } catch (caught) {
        if (active) setError(messageOf(caught));
      } finally {
        if (active) setReady(true);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  /**
   * Runs a write, then reads the list again. Resolves the write's result only when it was saved; a
   * refresh that fails after a save is reported, but the save still counts as done.
   */
  const write = useCallback(
    async <T,>(work: (sql: Connection) => Promise<T>): Promise<T | null> => {
      const result = await once(async () => {
        const saved = await attempt(work);
        if (saved === null) return null;
        const refreshed = await attempt(async (sql) => {
          setFoods(await readAll(sql));
          return true;
        });
        if (refreshed !== true) setError(REFRESH_FAILED);
        return saved;
      });
      return result;
    },
    [attempt, once],
  );

  const create = useCallback(
    (input: CustomFoodInput) =>
      write((sql) => createCustomFood(sql, input, { randomBytes: deviceCrypto.randomBytes })),
    [write],
  );

  const update = useCallback(
    async (id: string, input: CustomFoodInput) => {
      const saved = await write((sql) => updateCustomFood(sql, id, input));
      return saved !== null;
    },
    [write],
  );

  const archive = useCallback(
    async (id: string) => {
      const saved = await write((sql) => archiveCustomFood(sql, id));
      return saved !== null;
    },
    [write],
  );

  const unarchive = useCallback(
    async (id: string) => {
      const saved = await write((sql) => unarchiveCustomFood(sql, id));
      return saved !== null;
    },
    [write],
  );

  return { foods, ready, error, busy, reload, create, update, archive, unarchive };
}
