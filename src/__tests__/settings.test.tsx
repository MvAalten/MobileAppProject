import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import SettingsScreen from "@/app/settings";
import { forgetDatabaseForTests } from "@/db/connection";
import {
  databaseFileExists,
  openNativeConnection,
  readSecret,
  writeSecret,
} from "@/db/native";

// The real db layer (including the Keystore key provider) runs on top of fake native
// functions: a fake connection and an in-memory secure store.
const mockSecrets = new Map<string, string>();
jest.mock("@/db/native", () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  databaseFileExists: jest.fn(() => false),
  readSecret: jest.fn(async (name: string) => mockSecrets.get(name) ?? null),
  writeSecret: jest.fn(async (name: string, value: string) => {
    mockSecrets.set(name, value);
  }),
  secureRandomBytes: jest.fn(async (count: number) =>
    new Uint8Array(count).fill(0x5a),
  ),
  // The backup copy before migrating, in memory.
  databaseFiles: {
    databaseSize: () => 4096,
    copyDatabase: jest.fn(async (_from: string, to: string) => {
      mockFiles.add(to);
    }),
    path: (name: string) => `/data/files/db-backups/${name}`,
    exists: (name: string) => mockFiles.has(name),
    size: () => 4096,
    move: jest.fn(async (from: string, to: string) => {
      mockFiles.delete(from);
      mockFiles.add(to);
    }),
    remove: jest.fn((name: string) => mockFiles.delete(name)),
  },
}));
const mockFiles = new Set<string>();

// The backup export's device module (expo-crypto, Argon2id, folder picker) never runs here.
jest.mock("@/backup/native", () => ({
  isBackupAvailable: true,
  deviceCrypto: {},
  appVersion: () => "test",
  tempDirectoryPath: jest.fn(),
  listTempFiles: jest.fn(() => []),
  readTempFile: jest.fn(),
  deleteTempFile: jest.fn(),
  pickFolder: jest.fn(),
}));

const mockOpen = openNativeConnection as jest.Mock;
const mockExists = databaseFileExists as jest.Mock;
const mockRead = readSecret as jest.Mock;
const mockWrite = writeSecret as jest.Mock;

function connection(failRead: boolean, schema = { userVersion: 0 }) {
  return {
    execute: jest.fn(async (sql: string) => {
      if (sql === "PRAGMA cipher_version")
        return { rows: [{ cipher_version: "4.21.0 community" }] };
      if (sql === "PRAGMA main.user_version")
        return { rows: [{ user_version: schema.userVersion }] };
      if (sql === "PRAGMA migration_backup.user_version")
        return { rows: [{ user_version: schema.userVersion }] };
      if (sql === "PRAGMA wal_checkpoint(TRUNCATE)")
        return { rows: [{ busy: 0, log: 0, checkpointed: 0 }] };
      if (sql.startsWith("SELECT") && failRead)
        throw new Error("file is not a database");
      if (sql.startsWith("PRAGMA journal_mode"))
        return { rows: [{ journal_mode: "wal" }] };
      return { rows: [{}] };
    }),
    transaction: jest.fn(async (fn) => {
      let staged = schema.userVersion;
      await fn({
        execute: async (sql: string) => {
          const m = /^PRAGMA user_version = (\d+)$/.exec(sql);
          if (m) staged = Number(m[1]);
          return { rows: [] };
        },
      });
      schema.userVersion = staged;
    }),
    close: jest.fn(),
  };
}

describe("Settings screen (native)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOpen.mockReset();
    mockExists.mockReset().mockReturnValue(false);
    mockSecrets.clear();
    mockFiles.clear();
    // The app keeps one connection per run; each test starts a new run.
    forgetDatabaseForTests();
  });

  it("renders the Settings title and the storage line", async () => {
    mockOpen.mockReturnValue(connection(false));
    await render(<SettingsScreen />);
    expect(screen.getByText("Settings")).toBeOnTheScreen();
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
  });

  it('shows "Storage: checking…" until the check finishes', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const conn = connection(false);
    const inner = conn.execute.getMockImplementation()!;
    conn.execute.mockImplementation(async (sql: string) => {
      if (sql === "PRAGMA cipher_version") await gate;
      return inner(sql);
    });
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(screen.getByTestId("storage-status")).toHaveTextContent(
      "Storage: checking…",
    );
    release();
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
  });

  it("shows the encrypted status with the SQLCipher version", async () => {
    const conn = connection(false);
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(
      await screen.findByText(
        "Storage: encrypted (SQLCipher 4.21.0 community) · schema v8",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId("storage-status")).toHaveTextContent(
      "Storage: encrypted (SQLCipher 4.21.0 community) · schema v8",
    );
    expect(mockFiles).toEqual(new Set(["fitness.db.pre-v8.bak"]));
    expect(conn.close).not.toHaveBeenCalled();
  });

  it("shows the error status with a neutral message and no key", async () => {
    mockOpen.mockReturnValue(connection(true));
    await render(<SettingsScreen />);
    const text =
      "Storage: error - Could not read fitness.db (wrong key, not encrypted, or locked).";
    expect(await screen.findByText(text)).toBeOnTheScreen();
    expect(screen.getByTestId("storage-status")).toHaveTextContent(text);
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/x'|[0-9a-f]{64}/);
  });

  it("opens the database with the key from the Keystore provider", async () => {
    mockOpen.mockReturnValue(connection(false));
    await render(<SettingsScreen />);
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
    expect(mockOpen).toHaveBeenCalledWith(
      "fitness.db",
      `x'${"5a".repeat(32)}'`,
    );
  });

  it("stores exactly the key it opens the database with, and a restart reuses it without writing", async () => {
    mockOpen.mockReturnValue(connection(false));
    const first = await render(<SettingsScreen />);
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockWrite).toHaveBeenCalledWith("sqlcipher_key_v1", "5a".repeat(32));
    expect(mockSecrets.get("sqlcipher_key_v1")).toBe("5a".repeat(32));
    await first.unmount();

    // A restart: same secure store, and now the database file exists.
    forgetDatabaseForTests();
    mockExists.mockReturnValue(true);
    mockOpen.mockClear();
    mockOpen.mockReturnValue(connection(false));
    await render(<SettingsScreen />);
    expect(await screen.findByText(/^Storage: encrypted/)).toBeOnTheScreen();
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith(
      "fitness.db",
      `x'${"5a".repeat(32)}'`,
    );
  });

  it("shows the key-missing state, and opens nothing, when fitness.db exists without a key", async () => {
    mockExists.mockReturnValue(true);
    await render(<SettingsScreen />);
    const status = await screen.findByTestId("storage-status");
    await waitFor(() =>
      expect(status).toHaveTextContent(/^Storage: key missing/),
    );
    expect(status).toHaveTextContent(/Clear storage/);
    expect(status).toHaveTextContent(/deletes all data/i);
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockSecrets.size).toBe(0);
  });

  it("shows a neutral error when the Keystore cannot be read", async () => {
    mockRead.mockRejectedValueOnce(new Error("KeyStoreException"));
    await render(<SettingsScreen />);
    expect(
      await screen.findByText(
        "Storage: error - Could not read the database key from the Android Keystore.",
      ),
    ).toBeOnTheScreen();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it("shows the too-new state, and closes, when the database is from a newer app version", async () => {
    const conn = connection(false, { userVersion: 9 });
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(
      await screen.findByText(
        "Storage: database is from a newer app version (schema v9; this app supports up to v8). Update the app to open it. The file was left unchanged.",
      ),
    ).toBeOnTheScreen();
    expect(conn.transaction).not.toHaveBeenCalled();
    expect(conn.close).toHaveBeenCalledTimes(1);
    expect(mockFiles.size).toBe(0);
  });

  it("shows the migration-failed state when a migration fails", async () => {
    const conn = connection(false);
    conn.transaction.mockRejectedValue(new Error("SQLITE_FULL"));
    mockOpen.mockReturnValue(conn);
    await render(<SettingsScreen />);
    expect(
      await screen.findByText(
        "Storage: update failed - Could not update fitness.db to schema v1 (app_meta). That step was rolled back, so the database is at schema v0. The backup from before the update was kept.",
      ),
    ).toBeOnTheScreen();
    expect(mockFiles).toEqual(new Set(["fitness.db.pre-v8.bak"]));
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/x'|[0-9a-f]{64}/);
  });

  it("shows an error when the native open throws", async () => {
    mockOpen.mockImplementation(() => {
      throw new Error("native boom");
    });
    await render(<SettingsScreen />);
    expect(
      await screen.findByText("Storage: error - Could not open fitness.db."),
    ).toBeOnTheScreen();
  });

  it("shows the Export backup button, and opening the form touches no device module", async () => {
    mockOpen.mockReturnValue(connection(false));
    await render(<SettingsScreen />);
    await screen.findByText(/^Storage: encrypted/);
    await fireEvent.press(screen.getByText("Export backup"));
    expect(screen.getByTestId("export-form")).toBeOnTheScreen();
    const backupNative = jest.requireMock("@/backup/native");
    expect(backupNative.pickFolder).not.toHaveBeenCalled();
    expect(backupNative.listTempFiles).not.toHaveBeenCalled();
  });
});
