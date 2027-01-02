/**
 * Holds the meal presets screen's state and runs its reads and writes: the full preset list (archived
 * presets included, the screen filters them), the active custom foods for the item picker, create,
 * archive, unarchive, and logging a preset to a day. Writes go through the preset data layer
 * (`food/presets.ts`) and the platform CSPRNG for new ids. Rules that can be pure live in
 * `food/meal-preset-form-view-model.ts`.
 *
 * One write or read at a time: a call that starts while another runs resolves at once (null or false)
 * without touching the database, so a double tap on log appends once. Every failure is kept in `error`
 * and returned as null or false; a write reports success only when it was saved.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { getDatabase } from '@/db';
import { listCustomFoods, type CustomFood } from '@/food/custom-foods';
import {
  archivePreset,
  createPreset,
  listPresets,
  logPreset,
  type MealPreset,
  type MealPresetItemInput,
  type MealPresetSummary,
  unarchivePreset,
} from '@/food/presets';
import { deviceCrypto } from '@/platform';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

const REFRESH_FAILED = 'The change was saved, but the list could not refresh. Reopen Meal presets to see it.';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export type MealPresetsState = {
  /** Every preset, archived ones included, in the data layer's order (name, then id). */
  presets: MealPresetSummary[];
  /** Active custom foods, for the item picker. */
  foods: CustomFood[];
  /** False until the first read has finished (successfully or not). */
  ready: boolean;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** True while a read or write is running. Controls disable on this. */
  busy: boolean;
  /** Resolves the new preset when it was saved, otherwise null. */
  create: (name: string, items: MealPresetItemInput[]) => Promise<MealPreset | null>;
  /** Resolves true when the preset was archived. */
  archive: (id: string) => Promise<boolean>;
  /** Resolves true when the preset was unarchived. */
  unarchive: (id: string) => Promise<boolean>;
  /** Appends the preset's items to `day`. Resolves the number of entries written, or null when nothing was written. */
  logToDay: (id: string, day: string) => Promise<number | null>;
};

async function readPresets(sql: Connection): Promise<MealPresetSummary[]> {
  return listPresets(sql, { includeArchived: true });
}

async function readFoods(sql: Connection): Promise<CustomFood[]> {
  return listCustomFoods(sql);
}

export function useMealPresets(): MealPresetsState {
  const [presets, setPresets] = useState<MealPresetSummary[]>([]);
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

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const sql = (await getDatabase()).connection;
        const nextPresets = await readPresets(sql);
        const nextFoods = await readFoods(sql);
        if (active) {
          setPresets(nextPresets);
          setFoods(nextFoods);
        }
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
   * Runs a write, then reads the list and the food picker again. Resolves the write's result only when
   * it was saved; a refresh that fails after a save is reported, but the save still counts as done.
   */
  const write = useCallback(
    async <T,>(work: (sql: Connection) => Promise<T>): Promise<T | null> => {
      const result = await once(async () => {
        const saved = await attempt(work);
        if (saved === null) return null;
        const refreshed = await attempt(async (sql) => {
          setPresets(await readPresets(sql));
          setFoods(await readFoods(sql));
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
    (name: string, items: MealPresetItemInput[]) =>
      write((sql) => createPreset(sql, name, items, { randomBytes: deviceCrypto.randomBytes })),
    [write],
  );

  const archive = useCallback(
    async (id: string) => (await write((sql) => archivePreset(sql, id))) !== null,
    [write],
  );

  const unarchive = useCallback(
    async (id: string) => (await write((sql) => unarchivePreset(sql, id))) !== null,
    [write],
  );

  /**
   * Logs to the day passed in, which the caller takes from the Food tab's shown day. The log does not
   * refresh the list (the preset is unchanged); the Food tab reads the day again when this screen closes.
   */
  const logToDay = useCallback(
    async (id: string, day: string) => {
      const written = await once(() =>
        attempt((sql) => logPreset(sql, id, day, { randomBytes: deviceCrypto.randomBytes })),
      );
      return written;
    },
    [attempt, once],
  );

  return { presets, foods, ready, error, busy, create, archive, unarchive, logToDay };
}
