/**
 * Pure rules for the Progress screen: metric labels, how a record or a series value is shown, the
 * local date of a point, bar widths and the empty-state text. Device-free: it imports only types from
 * the records module and the pure unit rules, so it never loads the platform layer or the database.
 * Reads happen in the hook (`hooks/use-workout-progress.ts`).
 *
 * Every stored value is kg (see `records.ts`). The display unit is passed in and applied here through
 * `displayWeight`; nothing is written back.
 */
import type { PersonalRecord, PersonalRecords, ProgressMetric, ProgressPoint } from './records';
import { displayWeight, type WeightUnit } from './units';

/** The metrics offered on the screen, in the order they are shown. */
export const PROGRESS_METRICS: readonly { metric: ProgressMetric; label: string }[] = [
  { metric: 'best1Rm', label: 'Best 1RM' },
  { metric: 'topWeight', label: 'Top weight' },
  { metric: 'volume', label: 'Volume' },
];

/** Label of a metric, for the chips and the series heading. */
export function progressMetricLabel(metric: ProgressMetric): string {
  return PROGRESS_METRICS.find((entry) => entry.metric === metric)?.label ?? metric;
}

/** The three record rows shown on the screen. `kind` says how the value is shown. */
export const RECORD_ROWS = [
  { key: 'heaviest', label: 'Heaviest set', kind: 'weight' },
  { key: 'mostReps', label: 'Most reps', kind: 'reps' },
  { key: 'bestEstimated1Rm', label: 'Best estimated 1RM', kind: 'weight' },
] as const;

export type RecordKey = (typeof RECORD_ROWS)[number]['key'];

/** Local calendar date of a workout start, as YYYY-MM-DD. Falls back to the raw text if unparseable. */
export function progressDate(startedAt: string): string {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return startedAt;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Weight with its unit, for example "62.5 kg" or "137.79 lbs". The value is converted for display only. */
export function formatWeight(kg: number, unit: WeightUnit): string {
  return `${displayWeight(kg, unit)} ${unit}`;
}

/** A record value: a weight for heaviest and best estimated 1RM, a count for most reps. */
export function formatRecordValue(key: RecordKey, record: PersonalRecord, unit: WeightUnit): string {
  if (key === 'mostReps') return `${record.value} reps`;
  return formatWeight(record.value, unit);
}

/** One record row's text: the value, the reps and weight of the set, and its date. Null when no set gives it. */
export function formatRecordLine(
  key: RecordKey,
  record: PersonalRecord | null,
  unit: WeightUnit,
): { value: string; detail: string } | null {
  if (record === null) return null;
  const setText =
    record.weightKg !== null && record.reps !== null
      ? `${formatWeight(record.weightKg, unit)} × ${record.reps}`
      : record.reps !== null
        ? `${record.reps} reps`
        : record.weightKg !== null
          ? formatWeight(record.weightKg, unit)
          : '';
  const detail = [setText, progressDate(record.startedAt)].filter((part) => part !== '').join(' · ');
  return { value: formatRecordValue(key, record, unit), detail };
}

/**
 * The value of one series point in the chosen unit. Best 1RM and top weight are weights. Volume is
 * the total weight lifted (weight times reps summed over the workout), so it says "lifted".
 */
export function formatSeriesValue(value: number, unit: WeightUnit, metric: ProgressMetric = 'best1Rm'): string {
  return metric === 'volume' ? `${formatWeight(value, unit)} lifted` : formatWeight(value, unit);
}

/**
 * Bar widths in percent (0 to 100) for a series, scaled to the largest value. A positive value always
 * gets at least 1% so it stays visible; zero and negative values get 0.
 */
export function barPercents(values: readonly number[]): number[] {
  const max = values.reduce((largest, value) => (value > largest ? value : largest), 0);
  return values.map((value) => {
    if (max <= 0 || value <= 0) return 0;
    return Math.min(100, Math.max(1, (value / max) * 100));
  });
}

/** True when the exercise has no record at all: no working set with weight or reps. */
export function hasNoRecords(records: PersonalRecords): boolean {
  return records.heaviest === null && records.mostReps === null && records.bestEstimated1Rm === null;
}

/** Shown where an exercise has no working set to show (warm-ups and dropsets do not count). */
export const NO_WORKING_SETS_TEXT = 'No working sets logged for this exercise yet. Warm-ups and dropsets are not counted.';

/** Shown where a series has no point for the metric, for example a metric no set can give. */
export function noSeriesText(metric: ProgressMetric): string {
  if (metric === 'best1Rm') return 'No set with 1 to 12 reps and a weight yet, so there is no 1RM estimate.';
  if (metric === 'topWeight') return 'No weighted working set yet.';
  return 'No weighted working set yet, so there is no volume.';
}

/** Series points as rows for the list: the date, the value, and a bar width in percent. */
export function seriesRows(
  points: readonly ProgressPoint[],
  unit: WeightUnit,
  metric: ProgressMetric = 'best1Rm',
): { key: string; date: string; value: string; percent: number }[] {
  // A workout with no weighted set has a volume of 0 (bodyweight only). It is not a point on the
  // chart, so it is left out rather than shown as "0 kg".
  const shown = points.filter((point) => point.value > 0);
  const percents = barPercents(shown.map((point) => point.value));
  return shown.map((point, index) => ({
    key: point.workoutId,
    date: progressDate(point.date),
    value: formatSeriesValue(point.value, unit, metric),
    percent: percents[index] ?? 0,
  }));
}
