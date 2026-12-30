import type { Migration } from './types';

/**
 * v6: `custom_foods`, the foods the user adds that are not in the bundled databases, with their
 * values per 100 g. The table is separate from the NEVO and Open Food Facts data and never merged
 * with it.
 *
 * - Nutrient columns are nullable. NULL means "not given" (the label omitted it), never zero.
 * - `barcode` is a GTIN-14 (14 digits) or NULL. The unique index covers only non-NULL barcodes, so
 *   two foods cannot share a code, while foods without a barcode do not clash.
 * - `archived` is 0 or 1. Rows are archived, never deleted.
 *
 * The rules (name 1 to 80 code points, nutrient bounds, the macro sum, barcode validation) are in
 * `src/food/custom-foods.ts`. The CHECKs here are only a last line of defence.
 * See docs/decisions.md, "Ticket: custom foods".
 */
export const customFoods: Migration = {
  version: 6,
  name: 'custom_foods',
  async up(tx) {
    await tx.execute(
      `CREATE TABLE custom_foods (
         id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
         barcode TEXT CHECK (barcode IS NULL OR (length(barcode) = 14 AND barcode NOT GLOB '*[^0-9]*')),
         kcal REAL,
         protein_g REAL,
         carbs_g REAL,
         fat_g REAL,
         fibre_g REAL,
         archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL
       ) STRICT`,
    );
    await tx.execute(
      'CREATE UNIQUE INDEX custom_foods_barcode ON custom_foods (barcode) WHERE barcode IS NOT NULL',
    );
  },
};
