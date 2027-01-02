/**
 * Holds the Food tab's state and runs its reads and writes for one day: the day's entries and kcal
 * total, the calorie goal and status, the custom foods to log from, logging a food, deleting an
 * entry, and setting or clearing the goal. Writes go through the diary module (`food/diary.ts`) and
 * the platform CSPRNG for new ids. Rules that can be pure live in `food/food-day-view-model.ts`.
 *
 * The diary has its own single-flight here: a read or write that starts while another runs returns
 * at once without touching the database. It does not use the workout write gate (the diary is its
 * own data). Every failure is kept in `error`; a write reports success only when it was saved.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { listCustomFoods, type CustomFood } from '@/food/custom-foods';
import { dayStatus, deleteEntry, listDay, logFood, setKcalGoal, type DayStatus, type DayView } from '@/food/diary';
import { dayFromDate, shiftDay } from '@/food/food-day-view-model';
import { getDatabase } from '@/db';
import { deviceCrypto } from '@/platform';

type Connection = Awaited<ReturnType<typeof getDatabase>>['connection'];

const REFRESH_FAILED = 'The change was saved, but the screen could not refresh. Reopen the Food tab to see it.';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was changed.';
}

export type FoodDayState = {
  /** The day shown, YYYY-MM-DD. */
  day: string;
  view: DayView | null;
  status: DayStatus | null;
  /** Custom foods that are not archived, for the add form. */
  foods: CustomFood[];
  /** False until the first day has been read. */
  ready: boolean;
  /** The message from the last failed action, or null. Never set after a success. */
  error: string | null;
  /** True while a read or write is running. Controls disable on this. */
  busy: boolean;
  previousDay: () => Promise<void>;
  nextDay: () => Promise<void>;
  /** Reads the shown day and the food list again, e.g. after the custom foods screen changed them. */
  refresh: () => Promise<void>;
  /** Resolves true when the goal was saved. */
  setGoal: (kcal: number) => Promise<boolean>;
  /** Resolves true when the goal was cleared. */
  clearGoal: () => Promise<boolean>;
  /** Resolves true when the food was logged on the shown day. */
  addEntry: (foodId: string, grams: number) => Promise<boolean>;
  /** Resolves true when the entry was deleted. Only called after the user confirmed. */
  removeEntry: (entryId: string) => Promise<boolean>;
};

type DayData = { day: string; view: DayView; status: DayStatus; foods: CustomFood[] };

/** Reads everything the screen shows for one day, one query after another on the same connection. */
async function readDay(sql: Connection, day: string): Promise<DayData> {
  const view = await listDay(sql, day);
  const status = await dayStatus(sql, day);
  const foods = await listCustomFoods(sql);
  return { day, view, status, foods };
}

export function useFoodDay(): FoodDayState {
  const [day, setDay] = useState(() => dayFromDate(new Date()));
  const [view, setView] = useState<DayView | null>(null);
  const [status, setStatus] = useState<DayStatus | null>(null);
  const [foods, setFoods] = useState<CustomFood[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const apply = useCallback((data: DayData) => {
    setDay(data.day);
    setView(data.view);
    setStatus(data.status);
    setFoods(data.foods);
  }, []);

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
        const data = await readDay(sql, dayFromDate(new Date()));
        if (active) apply(data);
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
  }, [apply]);

  const goToDay = useCallback(
    async (delta: number) => {
      const target = shiftDay(day, delta);
      await once(() =>
        attempt(async (sql) => {
          apply(await readDay(sql, target));
        }),
      );
    },
    [apply, attempt, day, once],
  );

  const previousDay = useCallback(() => goToDay(-1), [goToDay]);
  const nextDay = useCallback(() => goToDay(1), [goToDay]);

  const refresh = useCallback(async () => {
    await once(() =>
      attempt(async (sql) => {
        apply(await readDay(sql, day));
      }),
    );
  }, [apply, attempt, day, once]);

  /** Runs a write, then reads the shown day again. Resolves true only when the write was saved. */
  const write = useCallback(
    async (work: (sql: Connection) => Promise<void>): Promise<boolean> => {
      const result = await once(async () => {
        const saved = await attempt(async (sql) => {
          await work(sql);
          return true;
        });
        if (!saved) return false;
        const refreshed = await attempt(async (sql) => {
          apply(await readDay(sql, day));
          return true;
        });
        if (refreshed !== true) setError(REFRESH_FAILED);
        return true;
      });
      return result === true;
    },
    [apply, attempt, day, once],
  );

  const setGoal = useCallback((kcal: number) => write((sql) => setKcalGoal(sql, kcal)), [write]);
  const clearGoal = useCallback(() => write((sql) => setKcalGoal(sql, null)), [write]);

  const addEntry = useCallback(
    (foodId: string, grams: number) =>
      write(async (sql) => {
        await logFood(sql, { day, foodId, grams }, { randomBytes: deviceCrypto.randomBytes });
      }),
    [day, write],
  );

  const removeEntry = useCallback(
    (entryId: string) => write((sql) => deleteEntry(sql, entryId)),
    [write],
  );

  return {
    day,
    view,
    status,
    foods,
    ready,
    error,
    busy,
    previousDay,
    nextDay,
    refresh,
    setGoal,
    clearGoal,
    addEntry,
    removeEntry,
  };
}
