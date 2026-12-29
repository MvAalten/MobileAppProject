import { getRandomBytesAsync } from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { createKeystoreKeyProvider, DatabaseKeyError } from "@/db/key-provider";
import {
  databaseFileExists,
  readSecret,
  secureRandomBytes,
  writeSecret,
} from "@/db/native";

const mockExists = new Map<string, boolean>();
const mockFileCtor = jest.fn();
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
  File: class {
    exists: boolean;
    constructor(...parts: string[]) {
      mockFileCtor(...parts);
      this.exists = mockExists.get(parts.join("|")) ?? false;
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
