import { MIGRATIONS } from '@/db/migrations';
import { archiveExercise } from '@/exercises/write';
import { EXERCISE_SEED } from '@/exercises/seed';
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  renameTemplate,
  setTemplateExercises,
  TemplateInputError,
  TemplateNotFoundError,
} from '@/workouts/templates';
import { deviceCrypto } from '@/platform';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// The write API takes its random bytes from the platform capability. The real module pulls in
// native code, so tests get a counter-based stand-in (unique ids, no Math.random).
jest.mock('@/platform', () => {
  let counter = 0;
  return {
    deviceCrypto: {
      randomBytes: jest.fn(async (count: number) => {
        counter += 1;
        const bytes = new Uint8Array(count);
        bytes.fill(counter);
        return bytes;
      }),
    },
  };
});

// migrate.ts imports the real native module for its default file functions; not used here.
jest.mock('@/db/native', () => ({ isDatabaseAvailable: true, databaseFiles: {} }));

const NOW = '2026-03-01T10:00:00.000Z';
const LATER = '2026-03-02T10:00:00.000Z';

/** A real database with every migration applied (library seeded), as the app would have it. */
async function openApp(): Promise<MemorySql> {
  const sql = openMemorySql();
  for (const migration of MIGRATIONS) {
    await sql.transaction(async (tx) => {
      await migration.up(tx);
      await tx.execute(`PRAGMA user_version = ${migration.version}`);
    });
  }
  return sql;
}

const [EX_A, EX_B, EX_C] = EXERCISE_SEED.exercises.map((e) => e.id) as [string, string, string];

function items(...ids: string[]) {
  return ids.map((exerciseId, index) => ({ exerciseId, targetSets: (index % 20) + 1 }));
}

async function listRows(sql: MemorySql) {
  return (
    await sql.execute(
      'SELECT position, exercise_id, target_sets FROM workout_template_exercises WHERE template_id = ? ORDER BY position',
      [await onlyTemplateId(sql)],
    )
  ).rows;
}

async function onlyTemplateId(sql: MemorySql): Promise<string> {
  return String((await sql.execute('SELECT id FROM workout_templates')).rows[0]?.id);
}

describe('create and validate', () => {
  it('rejects a name with a NUL character as an input error, not a raw SQLite error', async () => {
    const sql = await openApp();
    await expect(createTemplate(sql, 'Push\u0000day')).rejects.toThrow(TemplateInputError);
    sql.close();
  });

  it('creates a template with trimmed name, an empty list, and a tpl- id', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, '  Push day  ', { now: NOW });
    expect(id).toMatch(/^tpl-[0-9a-f]{32}$/);
    expect(deviceCrypto.randomBytes).toHaveBeenCalledWith(16);
    expect(await getTemplate(sql, id)).toEqual({
      id,
      name: 'Push day',
      createdAt: NOW,
      updatedAt: NOW,
      exercises: [],
    });
    expect(await listTemplates(sql)).toEqual([
      { id, name: 'Push day', exerciseCount: 0, createdAt: NOW, updatedAt: NOW },
    ]);
    sql.close();
  });

  it('gives every template a different id', async () => {
    const sql = await openApp();
    const a = await createTemplate(sql, 'A', { now: NOW });
    const b = await createTemplate(sql, 'B', { now: NOW });
    expect(a).not.toBe(b);
    sql.close();
  });

  it('rejects an empty or blank name, and a non-text name', async () => {
    const sql = await openApp();
    await expect(createTemplate(sql, '')).rejects.toThrow(TemplateInputError);
    await expect(createTemplate(sql, '   ')).rejects.toThrow('must not be empty');
    await expect(createTemplate(sql, 5 as unknown as string)).rejects.toThrow('must be text');
    sql.close();
  });

  it('accepts 80 characters and rejects 81; counts code points, not UTF-16 units', async () => {
    const sql = await openApp();
    await expect(createTemplate(sql, 'a'.repeat(80), { now: NOW })).resolves.toMatch(/^tpl-/);
    await expect(createTemplate(sql, 'a'.repeat(81))).rejects.toThrow('at most 80 characters');
    await expect(createTemplate(sql, '😀'.repeat(80), { now: NOW })).resolves.toMatch(/^tpl-/);
    await expect(createTemplate(sql, '😀'.repeat(81))).rejects.toThrow('at most 80 characters');
    sql.close();
  });

  it('the database itself refuses an empty or 81-character name', async () => {
    const sql = await openApp();
    await expect(
      sql.execute("INSERT INTO workout_templates (id, name, created_at, updated_at) VALUES ('x', '', ?, ?)", [NOW, NOW]),
    ).rejects.toThrow(/CHECK constraint/);
    await expect(
      sql.execute('INSERT INTO workout_templates (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        'y',
        'a'.repeat(81),
        NOW,
        NOW,
      ]),
    ).rejects.toThrow(/CHECK constraint/);
    sql.close();
  });
});

describe('rename', () => {
  it('changes the name and bumps updated_at, keeping created_at', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Old', { now: NOW });
    await renameTemplate(sql, id, '  New name ', { now: LATER });
    expect(await getTemplate(sql, id)).toMatchObject({ name: 'New name', createdAt: NOW, updatedAt: LATER });
    sql.close();
  });

  it('rejects an invalid name and an unknown id', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Keep', { now: NOW });
    await expect(renameTemplate(sql, id, 'a'.repeat(81))).rejects.toThrow(TemplateInputError);
    await expect(renameTemplate(sql, 'tpl-missing', 'Name')).rejects.toThrow(TemplateNotFoundError);
    expect((await getTemplate(sql, id))?.name).toBe('Keep');
    sql.close();
  });
});

describe('setTemplateExercises', () => {
  it('stores the list with positions 0..n-1 in the order given', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Legs', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A, EX_B, EX_C), { now: LATER });
    const template = await getTemplate(sql, id);
    expect(template?.exercises).toEqual([
      { position: 0, exerciseId: EX_A, name: EXERCISE_SEED.exercises[0]!.name, archived: false, targetSets: 1 },
      { position: 1, exerciseId: EX_B, name: EXERCISE_SEED.exercises[1]!.name, archived: false, targetSets: 2 },
      { position: 2, exerciseId: EX_C, name: EXERCISE_SEED.exercises[2]!.name, archived: false, targetSets: 3 },
    ]);
    expect(template?.updatedAt).toBe(LATER);
    expect((await listTemplates(sql))[0]?.exerciseCount).toBe(3);
    sql.close();
  });

  it('replaces the whole list and reorders it; old rows are gone', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Legs', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A, EX_B, EX_C), { now: NOW });
    await setTemplateExercises(sql, id, [
      { exerciseId: EX_C, targetSets: 5 },
      { exerciseId: EX_A, targetSets: 4 },
    ], { now: LATER });
    expect((await getTemplate(sql, id))?.exercises.map((e) => [e.exerciseId, e.position, e.targetSets])).toEqual([
      [EX_C, 0, 5],
      [EX_A, 1, 4],
    ]);
    expect(await listRows(sql)).toHaveLength(2);
    sql.close();
  });

  it('an empty list clears the template', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Empty', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A), { now: NOW });
    await setTemplateExercises(sql, id, [], { now: NOW });
    expect((await getTemplate(sql, id))?.exercises).toEqual([]);
    sql.close();
  });

  it('accepts 50 exercises and refuses 51, leaving the old list in place', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Big', { now: NOW });
    const ids = EXERCISE_SEED.exercises.slice(0, 51).map((e) => e.id);
    await setTemplateExercises(sql, id, items(...ids.slice(0, 50)), { now: NOW });
    expect((await getTemplate(sql, id))?.exercises).toHaveLength(50);

    await expect(setTemplateExercises(sql, id, items(...ids), { now: LATER })).rejects.toThrow(
      'at most 50 exercises',
    );
    expect((await getTemplate(sql, id))?.exercises).toHaveLength(50);
    sql.close();
  });

  it('refuses the same exercise twice, leaving the old list in place', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Dup', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A), { now: NOW });
    await expect(setTemplateExercises(sql, id, items(EX_B, EX_B), { now: LATER })).rejects.toThrow(
      'may not appear twice',
    );
    expect((await getTemplate(sql, id))?.exercises.map((e) => e.exerciseId)).toEqual([EX_A]);
    sql.close();
  });

  it('refuses target sets outside 1..20 or not a whole number', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Sets', { now: NOW });
    for (const targetSets of [0, 21, 1.5, Number.NaN]) {
      await expect(setTemplateExercises(sql, id, [{ exerciseId: EX_A, targetSets }])).rejects.toThrow(
        'Target sets must be a whole number from 1 to 20',
      );
    }
    await setTemplateExercises(sql, id, [
      { exerciseId: EX_A, targetSets: 1 },
      { exerciseId: EX_B, targetSets: 20 },
    ]);
    expect((await getTemplate(sql, id))?.exercises.map((e) => e.targetSets)).toEqual([1, 20]);
    sql.close();
  });

  it('refuses an exercise that does not exist, and changes nothing', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Ghost', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A), { now: NOW });
    await expect(setTemplateExercises(sql, id, items(EX_B, 'custom-nope'), { now: LATER })).rejects.toThrow(
      'Exercise at position 1 does not exist',
    );
    expect((await getTemplate(sql, id))?.exercises.map((e) => e.exerciseId)).toEqual([EX_A]);
    sql.close();
  });

  it('refuses an unknown template id', async () => {
    const sql = await openApp();
    await expect(setTemplateExercises(sql, 'tpl-missing', items(EX_A))).rejects.toThrow(TemplateNotFoundError);
    sql.close();
  });

  it('the database refuses a position above 49, a second copy of an exercise, and target sets above 20', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Raw', { now: NOW });
    const insert = (position: number, exercise: string, sets: number) =>
      sql.execute(
        'INSERT INTO workout_template_exercises (template_id, position, exercise_id, target_sets) VALUES (?, ?, ?, ?)',
        [id, position, exercise, sets],
      );
    await expect(insert(50, EX_A, 3)).rejects.toThrow(/CHECK constraint/);
    await expect(insert(0, EX_A, 21)).rejects.toThrow(/CHECK constraint/);
    await insert(0, EX_A, 3);
    await expect(insert(1, EX_A, 3)).rejects.toThrow(/UNIQUE constraint/);
    sql.close();
  });
});

describe('archived exercises in a template', () => {
  it('getTemplate still lists an archived exercise, marked archived', async () => {
    const sql = await openApp();
    const id = await createTemplate(sql, 'Old plan', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A, EX_B), { now: NOW });
    await archiveExercise(sql, EX_B);
    const template = await getTemplate(sql, id);
    expect(template?.exercises.map((e) => [e.exerciseId, e.archived])).toEqual([
      [EX_A, false],
      [EX_B, true],
    ]);
    expect(template?.exercises[1]?.name).toBe(EXERCISE_SEED.exercises[1]!.name);
    sql.close();
  });
});

describe('delete', () => {
  it('removes the template and its list, and leaves the exercises alone', async () => {
    const sql = await openApp();
    const keep = await createTemplate(sql, 'Keep', { now: NOW });
    const gone = await createTemplate(sql, 'Gone', { now: NOW });
    await setTemplateExercises(sql, gone, items(EX_A, EX_B), { now: NOW });
    await setTemplateExercises(sql, keep, items(EX_C), { now: NOW });

    await deleteTemplate(sql, gone);

    expect(await getTemplate(sql, gone)).toBeNull();
    expect(
      (await sql.execute('SELECT count(*) AS n FROM workout_template_exercises WHERE template_id = ?', [gone])).rows[0]
        ?.n,
    ).toBe(0);
    expect((await listTemplates(sql)).map((t) => t.id)).toEqual([keep]);
    expect((await getTemplate(sql, keep))?.exercises.map((e) => e.exerciseId)).toEqual([EX_C]);
    expect((await sql.execute('SELECT count(*) AS n FROM exercises')).rows[0]?.n).toBe(EXERCISE_SEED.exercises.length);
    sql.close();
  });

  it('refuses an unknown id', async () => {
    const sql = await openApp();
    await expect(deleteTemplate(sql, 'tpl-missing')).rejects.toThrow(TemplateNotFoundError);
    sql.close();
  });

  it('the schema cascade also removes the list when foreign keys are on', async () => {
    const sql = await openApp();
    await sql.execute('PRAGMA foreign_keys = ON');
    const id = await createTemplate(sql, 'Cascade', { now: NOW });
    await setTemplateExercises(sql, id, items(EX_A), { now: NOW });
    await sql.execute('DELETE FROM workout_templates WHERE id = ?', [id]);
    expect((await sql.execute('SELECT count(*) AS n FROM workout_template_exercises')).rows[0]?.n).toBe(0);
    sql.close();
  });
});
