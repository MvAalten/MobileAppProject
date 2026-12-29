import { createKeystoreKeyProvider, DatabaseKeyError } from "@/db/key-provider";

import { collectGarbage } from "./helpers/gc";

import {
  databaseFileExists,
  databaseFiles,
  openNativeConnection,
  type NativeConnection,
  readSecret,
  secureRandomBytes,
  writeSecret,
} from "@/db/native";

// Only src/platform/ and src/db/native.ts and native.web.ts may import device modules (ESLint
// no-restricted-imports), so the mocks are fetched with jest.requireMock.
const { getRandomBytesAsync } = jest.requireMock<{
  getRandomBytesAsync: jest.Mock;
}>("expo-crypto");
const SecureStore = jest.requireMock<{
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
}>("expo-secure-store");
const { open: opSqliteOpen } = jest.requireMock<{ open: jest.Mock }>(
  "@op-engineering/op-sqlite",
);

const mockExists = new Map<string, boolean>();
const mockFileCtor = jest.fn();
const mockFileOps = jest.fn();
const mockDirs = new Set<string>();
let mockPlatform = "android";

const mockPaths: { android: string | undefined; ios: string | undefined } = {
  android: "/data/databases",
  ios: "/ios/Library",
};
jest.mock("@op-engineering/op-sqlite", () => ({
  get ANDROID_DATABASE_PATH() {
    return mockPaths.android;
  },
  get IOS_LIBRARY_PATH() {
    return mockPaths.ios;
  },
  open: jest.fn(),
}));
jest.mock("expo-crypto", () => ({ getRandomBytesAsync: jest.fn() }));
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked-this-device-only",
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));
jest.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///data/user/0/app/files/" } },
  Directory: class {
    uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}${name}/`;
    }
    get exists() {
      return mockDirs.has(this.uri);
    }
    create(options: unknown) {
      mockFileOps("mkdir", this.uri, options);
      mockDirs.add(this.uri);
    }
  },
  File: class {
    exists: boolean;
    size = 4096;
    id: string;
    uri: string;
    constructor(parent: string | { uri: string }, name: string) {
      const base = typeof parent === "string" ? parent : parent.uri;
      mockFileCtor(base, name);
      this.id = `${base}|${name}`;
      this.uri = `${base}${name}`;
      this.exists = mockExists.get(this.id) ?? false;
    }
    async copy(to: { id: string }, options: unknown) {
      mockFileOps("copy", this.id, to.id, options);
    }
    async move(to: { id: string }, options: unknown) {
      mockFileOps("move", this.id, to.id, options);
    }
    delete() {
      mockFileOps("delete", this.id);
    }
  },
}));
jest.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockPlatform;
    },
  },
}));

function setExisting(...names: string[]) {
  mockExists.clear();
  for (const n of names) mockExists.set(`file:///data/databases/|${n}`, true);
}

beforeEach(() => {
  mockPlatform = "android";
  mockPaths.android = "/data/databases";
  mockPaths.ios = "/ios/Library";
  mockExists.clear();
  mockFileCtor.mockClear();
  mockFileOps.mockClear();
  mockDirs.clear();
});

describe("databaseFileExists", () => {
  it("checks the database, -wal, -shm and -journal in the op-sqlite folder", () => {
    expect(databaseFileExists("fitness.db")).toBe(false);
    expect(mockFileCtor.mock.calls).toEqual([
      ["file:///data/databases/", "fitness.db"],
      ["file:///data/databases/", "fitness.db-wal"],
      ["file:///data/databases/", "fitness.db-shm"],
      ["file:///data/databases/", "fitness.db-journal"],
    ]);
  });

  it.each([
    "fitness.db",
    "fitness.db-wal",
    "fitness.db-shm",
    "fitness.db-journal",
  ])("returns true if only %s exists", (file) => {
    setExisting(file);
    expect(databaseFileExists("fitness.db")).toBe(true);
  });

  it("uses the iOS Library folder on iOS", () => {
    mockPlatform = "ios";
    databaseFileExists("fitness.db");
    expect(mockFileCtor).toHaveBeenCalledWith(
      "file:///ios/Library/",
      "fitness.db",
    );
  });
});

describe("databaseFileExists: folder", () => {
  it.each(["/x/databases/", "/x/databases"])(
    "resolves %s to file:///x/databases/",
    (folder) => {
      mockPaths.android = folder;
      databaseFileExists("fitness.db");
      expect(
        mockFileCtor.mock.calls.every(
          ([base]) => base === "file:///x/databases/",
        ),
      ).toBe(true);
      expect(mockFileCtor).toHaveBeenCalledTimes(4);
    },
  );

  it.each([
    ["an empty string", ""],
    ["undefined", undefined],
  ])("throws if the folder is %s", (_l, folder) => {
    mockPaths.android = folder;
    expect(() => databaseFileExists("fitness.db")).toThrow(
      "The database folder is unknown.",
    );
    expect(mockFileCtor).not.toHaveBeenCalled();
  });

  it("makes the provider fail with DatabaseKeyError and generate no key", async () => {
    mockPaths.android = undefined;
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (SecureStore.setItemAsync as jest.Mock).mockClear();
    (getRandomBytesAsync as jest.Mock).mockClear();
    await expect(createKeystoreKeyProvider().getKey()).rejects.toBeInstanceOf(
      DatabaseKeyError,
    );
    expect(getRandomBytesAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});

describe("web parity", () => {
  it("native.web exports the same names as native", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const web = require("@/db/native.web");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const native = require("@/db/native");
    expect(Object.keys(web).sort()).toEqual(Object.keys(native).sort());
  });
});

describe("secret and random helpers", () => {
  it("reads and writes under the fitness-db service without authentication", async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue("v");
    await expect(readSecret("k")).resolves.toBe("v");
    await writeSecret("k", "v");
    const options = {
      keychainService: "fitness-db",
      requireAuthentication: false,
      keychainAccessible: "when-unlocked-this-device-only",
    };
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith("k", options);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("k", "v", options);
  });

  it("uses the async random generator", async () => {
    const bytes = new Uint8Array(32);
    (getRandomBytesAsync as jest.Mock).mockResolvedValue(bytes);
    await expect(secureRandomBytes(32)).resolves.toBe(bytes);
    expect(getRandomBytesAsync).toHaveBeenCalledWith(32);
  });
});

describe("openNativeConnection: closed connections stay referenced", () => {
  // closedConnections is private, so this observes it through the garbage collector: a
  // WeakRef to the op-sqlite object must survive a full GC after close() was called.
  /**
   * Opens a connection, runs `act` on it, and returns a WeakRef to the op-sqlite object. The
   * object and the connection are only reachable from inside this function, and the mock's
   * call records are reset, because jest.fn keeps the objects it returned.
   */
  function openWeak(close: () => void, act: (connection: NativeConnection) => void) {
    // Plain functions, not jest.fn: a mock records `this` (the object) in mock.contexts.
    const db = { execute: () => undefined, close };
    (opSqliteOpen as jest.Mock).mockImplementationOnce(() => db);
    const connection = openNativeConnection("fitness.db", "k");
    (opSqliteOpen as jest.Mock).mockReset();
    const ref = new WeakRef(db);
    act(connection);
    return ref;
  }

  it("passes the name and key to op-sqlite and closes the object once", () => {
    const db = { execute: jest.fn(), close: jest.fn() };
    (opSqliteOpen as jest.Mock).mockReturnValueOnce(db);
    openNativeConnection("fitness.db", "key").close();
    expect(opSqliteOpen).toHaveBeenCalledWith({ name: "fitness.db", encryptionKey: "key" });
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it("control: an op-sqlite object that is never closed is collected", async () => {
    const ref = openWeak(() => undefined, () => undefined);
    await collectGarbage();
    expect(ref.deref()).toBeUndefined();
  });

  it("keeps the object referenced after close()", async () => {
    const ref = openWeak(
      () => undefined,
      (connection) => connection.close(),
    );
    await collectGarbage();
    expect(ref.deref()).toBeDefined();
  });

  it("keeps the object referenced when close() throws, and rethrows", async () => {
    const ref = openWeak(
      () => {
        throw new Error("close failed");
      },
      (connection) => expect(() => connection.close()).toThrow("close failed"),
    );
    await collectGarbage();
    expect(ref.deref()).toBeDefined();
  });

  it("execute returns the op-sqlite rows as { rows }, and passes the params through", async () => {
    const rows = [{ a: 1 }, { a: 2 }];
    const execute = jest.fn().mockResolvedValue({ rows, rowsAffected: 0, insertId: 7 });
    (opSqliteOpen as jest.Mock).mockReturnValueOnce({ execute, close: jest.fn() });
    const connection = openNativeConnection("fitness.db", "k");
    await expect(connection.execute("SELECT ?", [1])).resolves.toEqual({ rows });
    expect(execute).toHaveBeenCalledWith("SELECT ?", [1]);
  });
});

describe("databaseFiles", () => {
  const dbDir = "file:///data/databases/";
  // Under the app's files folder: expo-file-system refuses to create files in databases/.
  const backupDir = "file:///data/user/0/app/files/db-backups/";

  it("gives plain paths in the backup folder, for ATTACH", () => {
    expect(databaseFiles.path("fitness.db.pre-v1.bak")).toBe(
      "/data/user/0/app/files/db-backups/fitness.db.pre-v1.bak",
    );
  });

  it("decodes percent-escapes in the path", () => {
    expect(databaseFiles.path("a%20b")).toBe("/data/user/0/app/files/db-backups/a b");
  });

  it("creates the backup folder once, idempotently", () => {
    databaseFiles.exists("x");
    databaseFiles.exists("y");
    expect(mockFileOps.mock.calls).toEqual([
      ["mkdir", backupDir, { intermediates: true, idempotent: true }],
    ]);
  });

  it("copies the database into the backup folder without overwriting, and moves with overwriting", async () => {
    mockDirs.add(backupDir);
    await databaseFiles.copyDatabase("fitness.db", "b.tmp");
    await databaseFiles.move("b.tmp", "b");
    expect(mockFileOps.mock.calls).toEqual([
      ["copy", `${dbDir}|fitness.db`, `${backupDir}|b.tmp`, { overwrite: false }],
      ["move", `${backupDir}|b.tmp`, `${backupDir}|b`, { overwrite: true }],
    ]);
  });

  it("reads the database size from the op-sqlite folder, 0 if missing", () => {
    setExisting("fitness.db");
    expect(databaseFiles.databaseSize("fitness.db")).toBe(4096);
    expect(databaseFiles.databaseSize("other.db")).toBe(0);
  });

  it("reports backup existence and size, 0 for a missing file", () => {
    mockExists.set(`${backupDir}|old.bak`, true);
    expect(databaseFiles.exists("old.bak")).toBe(true);
    expect(databaseFiles.size("old.bak")).toBe(4096);
    expect(databaseFiles.exists("other")).toBe(false);
    expect(databaseFiles.size("other")).toBe(0);
  });

  it("removes only a backup file that exists", () => {
    mockDirs.add(backupDir);
    mockExists.set(`${backupDir}|old.bak`, true);
    databaseFiles.remove("old.bak");
    databaseFiles.remove("missing.bak");
    expect(mockFileOps.mock.calls).toEqual([["delete", `${backupDir}|old.bak`]]);
  });

  it("throws if the database folder is unknown", () => {
    mockPaths.android = "";
    expect(() => databaseFiles.databaseSize("fitness.db")).toThrow(
      "The database folder is unknown.",
    );
  });
});

describe("openNativeConnection: transaction", () => {
  it("runs fn inside op-sqlite's transaction and maps rows", async () => {
    const txExecute = jest.fn(async () => ({ rows: [{ a: 1 }] }));
    const db = {
      execute: jest.fn(),
      close: jest.fn(),
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<void>) => {
        await fn({ execute: txExecute, commit: jest.fn(), rollback: jest.fn() });
      }),
    };
    opSqliteOpen.mockReturnValueOnce(db);
    const connection = openNativeConnection("fitness.db", "x'00'");
    let rows: unknown;
    await connection.transaction(async (tx) => {
      rows = (await tx.execute("PRAGMA user_version = 1")).rows;
    });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(txExecute).toHaveBeenCalledWith("PRAGMA user_version = 1", undefined);
    expect(rows).toEqual([{ a: 1 }]);
  });

  it("rejects when fn throws (op-sqlite rolls back)", async () => {
    const db = {
      execute: jest.fn(),
      close: jest.fn(),
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<void>) => {
        await fn({ execute: jest.fn() });
      }),
    };
    opSqliteOpen.mockReturnValueOnce(db);
    const connection = openNativeConnection("fitness.db", "x'00'");
    await expect(
      connection.transaction(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});
