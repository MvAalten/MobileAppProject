import { render, screen, waitFor } from "@testing-library/react-native";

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
}));

const mockOpen = openNativeConnection as jest.Mock;
const mockExists = databaseFileExists as jest.Mock;
const mockRead = readSecret as jest.Mock;
const mockWrite = writeSecret as jest.Mock;

function connection(failRead: boolean) {
  return {
    execute: jest.fn(async (sql: string) => {
      if (sql === "PRAGMA cipher_version")
        return { rows: [{ cipher_version: "4.21.0 community" }] };
      if (sql.startsWith("SELECT") && failRead)
        throw new Error("file is not a database");
      if (sql.startsWith("PRAGMA journal_mode"))
        return { rows: [{ journal_mode: "wal" }] };
      return { rows: [{}] };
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
        "Storage: encrypted (SQLCipher 4.21.0 community)",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId("storage-status")).toHaveTextContent(
      "Storage: encrypted (SQLCipher 4.21.0 community)",
    );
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

  it("shows an error when the native open throws", async () => {
    mockOpen.mockImplementation(() => {
      throw new Error("native boom");
    });
    await render(<SettingsScreen />);
    expect(
      await screen.findByText("Storage: error - Could not open fitness.db."),
    ).toBeOnTheScreen();
  });
});
