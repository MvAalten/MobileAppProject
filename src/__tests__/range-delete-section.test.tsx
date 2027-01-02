import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { DeleteRangeSection } from '@/components/delete-range';
import { MIGRATIONS } from '@/db/migrations';
import { insertEntry } from '@/food/diary';

import { openMemorySql, type MemorySql } from './helpers/memory-sql';

// The section runs on the app connection. Here that connection is an in-memory SQLite with the real
// migrations; only the device (the database open) is replaced.
let connection: MemorySql;
jest.mock('@/db', () => ({
  isDatabaseAvailable: true,
  getDatabase: jest.fn(async () => ({ connection: (global as { __rangeSql?: unknown }).__rangeSql })),
}));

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

beforeEach(async () => {
  connection = await openApp();
  (global as { __rangeSql?: unknown }).__rangeSql = connection;
  await insertEntry(connection, {
    id: 'D1',
    day: '2026-01-10',
    foodId: 'gone',
    source: 'custom',
    grams: 50,
    portionLabel: null,
    createdAt: '2026-01-10T12:00:00.000Z',
  });
  await insertEntry(connection, {
    id: 'D2',
    day: '2026-03-10',
    foodId: 'gone',
    source: 'custom',
    grams: 50,
    portionLabel: null,
    createdAt: '2026-03-10T12:00:00.000Z',
  });
});

afterEach(() => {
  connection.close();
  delete (global as { __rangeSql?: unknown }).__rangeSql;
});

async function diaryIds(): Promise<string[]> {
  return (await connection.execute('SELECT id FROM food_diary_entries ORDER BY id')).rows.map((r) => String(r.id));
}

describe('Delete by date range section', () => {
  it('shows the count, keeps delete disabled until the exact phrase is typed, then deletes and reports the counts', async () => {
    await render(<DeleteRangeSection />);

    await fireEvent.changeText(screen.getByLabelText('From date'), '2026-01-01');
    await fireEvent.changeText(screen.getByLabelText('To date'), '2026-01-31');
    await fireEvent.press(screen.getByTestId('delete-range-preview'));

    await waitFor(() => expect(screen.getByTestId('delete-range-count')).toBeOnTheScreen());
    expect(screen.getByTestId('delete-range-count').props.children).toBe(
      'This deletes 1 food diary entry from 2026-01-01 to 2026-01-31. This cannot be undone.',
    );

    const deleteButton = () => screen.getByTestId('delete-range-confirm-button');
    expect(deleteButton()).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Confirmation phrase'), 'delete in range');
    expect(deleteButton()).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Confirmation phrase'), 'DELETE IN RANGE');
    expect(deleteButton()).toBeEnabled();

    await fireEvent.press(deleteButton());
    await waitFor(() => expect(screen.getByTestId('delete-range-result')).toBeOnTheScreen());
    expect(screen.getByTestId('delete-range-result').props.children).toBe(
      'Deleted 1 food diary entry from 2026-01-01 to 2026-01-31.',
    );
    expect(await diaryIds()).toEqual(['D2']);
  });

  it('shows the rule message for a bad date and does not preview', async () => {
    await render(<DeleteRangeSection />);
    await fireEvent.changeText(screen.getByLabelText('From date'), '2026-02-31');
    await fireEvent.changeText(screen.getByLabelText('To date'), '2026-03-01');
    await fireEvent.press(screen.getByTestId('delete-range-preview'));
    expect(await screen.findByTestId('delete-range-error')).toHaveTextContent(
      'From must be a real date in the form YYYY-MM-DD.',
    );
    expect(screen.queryByTestId('delete-range-confirm')).toBeNull();
  });

  it('clears the preview when a field changes, so an old count cannot be deleted', async () => {
    await render(<DeleteRangeSection />);
    await fireEvent.changeText(screen.getByLabelText('From date'), '2026-01-01');
    await fireEvent.changeText(screen.getByLabelText('To date'), '2026-01-31');
    await fireEvent.press(screen.getByTestId('delete-range-preview'));
    await waitFor(() => expect(screen.getByTestId('delete-range-confirm')).toBeOnTheScreen());

    await fireEvent.changeText(screen.getByLabelText('To date'), '2026-03-31');
    expect(screen.queryByTestId('delete-range-confirm')).toBeNull();
    expect(await diaryIds()).toEqual(['D1', 'D2']);
  });

  it('does not offer a delete when the range holds nothing to delete', async () => {
    await render(<DeleteRangeSection />);
    await fireEvent.changeText(screen.getByLabelText('From date'), '2027-01-01');
    await fireEvent.changeText(screen.getByLabelText('To date'), '2027-01-31');
    await fireEvent.press(screen.getByTestId('delete-range-preview'));
    await waitFor(() => expect(screen.getByTestId('delete-range-count')).toBeOnTheScreen());
    expect(screen.getByTestId('delete-range-count').props.children).toBe('Nothing to delete from 2027-01-01 to 2027-01-31.');
    await fireEvent.changeText(screen.getByLabelText('Confirmation phrase'), 'DELETE IN RANGE');
    expect(screen.getByTestId('delete-range-confirm-button')).toBeDisabled();
  });

  it('clears the preview when the From date changes', async () => {
    await render(<DeleteRangeSection />);
    await previewJanuary();
    await fireEvent.changeText(screen.getByLabelText('From date'), '2026-01-02');
    expect(screen.queryByTestId('delete-range-confirm')).toBeNull();
  });

  it.each(['Workouts', 'Food diary'])('clears the preview when the %s chip is toggled', async (label) => {
    await render(<DeleteRangeSection />);
    await previewJanuary();
    await fireEvent.press(screen.getByText(label));
    expect(screen.queryByTestId('delete-range-confirm')).toBeNull();
  });

  it('states only the kinds that are ticked', async () => {
    await render(<DeleteRangeSection />);
    expect(screen.getByText(/^Deletes finished workouts and food diary entries in the range/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Workouts'));
    expect(screen.getByText(/^Deletes food diary entries whose day is in the range/)).toBeOnTheScreen();
    expect(screen.queryByText(/finished workouts/)).toBeNull();
    await fireEvent.press(screen.getByText('Food diary'));
    await fireEvent.press(screen.getByText('Workouts'));
    expect(screen.getByText(/^Deletes finished workouts whose start day is in the range/)).toBeOnTheScreen();
    expect(screen.queryByText(/food diary/)).toBeNull();
  });
});

async function previewJanuary() {
  await fireEvent.changeText(screen.getByLabelText('From date'), '2026-01-01');
  await fireEvent.changeText(screen.getByLabelText('To date'), '2026-01-31');
  await fireEvent.press(screen.getByTestId('delete-range-preview'));
  await waitFor(() => expect(screen.getByTestId('delete-range-confirm')).toBeOnTheScreen());
}
