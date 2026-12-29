import {
  DatabaseOpenError,
  type Database,
  type openDatabase,
} from "@/db/database";
import type { KeyProvider } from "@/db/key-provider";
import { formatStorageStatus, type StorageStatus } from "@/db/storage-status";

jest.mock("@/db/native", () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  databaseFileExists: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
}));

const KEY = "ab12".repeat(16);
const provider: KeyProvider = { getKey: async () => KEY };

function fakeDb(version = "4.21.0 community") {
  const close = jest.fn();
  const db: Database = {
    connection: { execute: jest.fn(), transaction: jest.fn(), close },
    cipherVersion: version,
    schemaVersion: 1,
  };
  return { db, close };
}

type OpenFn = typeof openDatabase;

// `inFlight` and the shared connection are module state. If a gated test fails before it settles, a fresh module
// registry stops it leaking into later tests.
let checkStorage: typeof import("@/db/storage-status").checkStorage;
beforeEach(() => {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  checkStorage = require("@/db/storage-status").checkStorage;
});
afterEach(() => {
  jest.resetModules();
});

describe("checkStorage", () => {
  it("returns encrypted with the cipher version, and leaves the shared connection open", async () => {
    const { db, close } = fakeDb("4.5.7 community");
    const open = jest.fn(
      async () => db,
    ) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toEqual({
      state: "encrypted",
      cipherVersion: "4.5.7 community",
      schemaVersion: 1,
    });
    expect(open).toHaveBeenCalledWith(KEY);
    expect(close).not.toHaveBeenCalled();
  });

  it("returns unavailable without calling the provider or open when not available", async () => {
    const getKey = jest.fn(async () => KEY);
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage({ getKey }, open, false)).resolves.toEqual({
      state: "unavailable",
    });
    expect(getKey).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("turns a DatabaseOpenError from open into the error state", async () => {
    const open = jest.fn(async () => {
      throw new DatabaseOpenError(
        "Could not read fitness.db (wrong key, not encrypted, or locked).",
      );
    }) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toEqual({
      state: "error",
      message:
        "Could not read fitness.db (wrong key, not encrypted, or locked).",
    });
  });

  it("turns DatabaseTooNewError into the too-new state", async () => {
    // Same module registry as checkStorage, so instanceof matches.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseTooNewError } = require("@/db/errors");
    const open = jest.fn(async () => {
      throw new DatabaseTooNewError(4, 1);
    }) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toEqual({
      state: "too-new",
      foundVersion: 4,
      supportedVersion: 1,
    });
  });

  it("turns DatabaseMigrationError into the migration-failed state with its message", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseMigrationError } = require("@/db/errors");
    const message =
      "Could not update fitness.db to schema v2 (x). That step was rolled back, so the database is at schema v1. The backup from before the update was kept.";
    const open = jest.fn(async () => {
      throw new DatabaseMigrationError(message, { cause: new Error(`key ${KEY}`) });
    }) as unknown as jest.MockedFunction<OpenFn>;
    const status = await checkStorage(provider, open, true);
    expect(status).toEqual({ state: "migration-failed", message });
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("turns an error from the provider into the error state, without opening", async () => {
    const failing: KeyProvider = {
      getKey: async () => {
        throw new Error(
          "Could not read the database key from the Android Keystore.",
        );
      },
    };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    const status = await checkStorage(failing, open, true);
    expect(status).toEqual({
      state: "error",
      message: "Could not read the database key from the Android Keystore.",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("turns DatabaseKeyMissingError into the key-missing state, without opening", async () => {
    // Same module registry as checkStorage, so instanceof matches.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseKeyMissingError } = require("@/db/key-provider");
    const failing: KeyProvider = {
      getKey: async () => {
        throw new DatabaseKeyMissingError();
      },
    };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(failing, open, true)).resolves.toEqual({
      state: "key-missing",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("turns a DatabaseKeyError into the error state with its message", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseKeyError } = require("@/db/key-provider");
    const failing: KeyProvider = {
      getKey: async () => {
        throw new DatabaseKeyError(
          "The stored database key is not valid. It was not replaced.",
        );
      },
    };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(failing, open, true)).resolves.toEqual({
      state: "error",
      message: "The stored database key is not valid. It was not replaced.",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("stringifies a non-Error rejection", async () => {
    const failing: KeyProvider = {
      getKey: () => Promise.reject("plain string"),
    };
    const open = jest.fn() as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(failing, open, true)).resolves.toEqual({
      state: "error",
      message: "plain string",
    });
  });

  it("shares one open between concurrent calls, and a later call reuses the connection", async () => {
    const { db, close } = fakeDb();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const open = jest.fn(async () => {
      await gate;
      return db;
    }) as unknown as jest.MockedFunction<OpenFn>;

    const first = checkStorage(provider, open, true);
    const second = checkStorage(provider, open, true);
    expect(second).toBe(first);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({
      state: "encrypted",
      cipherVersion: "4.21.0 community",
      schemaVersion: 1,
    });
    expect(b).toBe(a);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();

    await checkStorage(provider, open, true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("does not keep a stale error: after a failure the next call checks again", async () => {
    const { db } = fakeDb();
    const open = jest
      .fn()
      .mockRejectedValueOnce(new Error("first fails"))
      .mockResolvedValueOnce(db) as unknown as jest.MockedFunction<OpenFn>;
    await expect(checkStorage(provider, open, true)).resolves.toMatchObject({
      state: "error",
    });
    await expect(checkStorage(provider, open, true)).resolves.toMatchObject({
      state: "encrypted",
    });
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe("formatStorageStatus", () => {
  const cases: [StorageStatus, string][] = [
    [{ state: "checking" }, "Storage: checking…"],
    [
      { state: "encrypted", cipherVersion: "4.21.0 community", schemaVersion: 1 },
      "Storage: encrypted (SQLCipher 4.21.0 community) · schema v1",
    ],
    [
      { state: "too-new", foundVersion: 3, supportedVersion: 1 },
      "Storage: database is from a newer app version (schema v3; this app supports up to v1). Update the app to open it. The file was left unchanged.",
    ],
    [
      { state: "migration-failed", message: "boom" },
      "Storage: update failed - boom",
    ],
    [{ state: "unavailable" }, "Storage: not available on web"],
    [
      { state: "key-missing" },
      "Storage: key missing - the database exists, but its key is not on this device, so it can't be opened. The file was left unchanged. To start over, clear the app's storage in Android Settings (Apps → this app → Storage → Clear storage). This deletes all data.",
    ],
    [{ state: "error", message: "boom" }, "Storage: error - boom"],
  ];
  it.each(cases)("formats %j", (status, text) => {
    expect(formatStorageStatus(status)).toBe(text);
  });
});
