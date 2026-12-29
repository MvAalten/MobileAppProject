import {
  createKeystoreKeyProvider,
  DatabaseKeyError,
  DatabaseKeyMissingError,
  KEY_BYTES,
  KEY_ITEM_NAME,
  type KeyStoreBackend,
} from "@/db/key-provider";
import { toSqlCipherRawKey } from "@/db/key";

// The default provider uses the device modules; this file only tests injected fakes.
jest.mock("@/db/native", () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  databaseFileExists: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
}));

const STORED = "ab12".repeat(16);

/** An in-memory secure store. */
function fakeBackend(
  options: {
    stored?: string | null;
    dbExists?: boolean;
    bytes?: Uint8Array;
  } = {},
) {
  const items = new Map<string, string>();
  if (options.stored != null) items.set(KEY_ITEM_NAME, options.stored);
  let counter = 0;
  const backend = {
    read: jest.fn(async (name: string) => items.get(name) ?? null),
    write: jest.fn(async (name: string, value: string) => {
      items.set(name, value);
    }),
    randomBytes: jest.fn(async (count: number) => {
      if (options.bytes) return options.bytes;
      counter += 1;
      return Uint8Array.from(
        { length: count },
        (_, i) => (i * 7 + counter) & 0xff,
      );
    }),
    databaseExists: jest.fn((_name: string) => options.dbExists ?? false),
  } satisfies KeyStoreBackend;
  return { backend, items };
}

function allText(error: unknown): string {
  const e = error as Error;
  return `${e.name} ${e.message} ${String(e.stack)} ${String(e.cause ?? "")}`;
}

async function failure(provider: {
  getKey(): Promise<string>;
}): Promise<Error> {
  return provider.getKey().then(
    () => {
      throw new Error("expected getKey to reject");
    },
    (e: unknown) => e as Error,
  );
}

describe("createKeystoreKeyProvider: first launch", () => {
  it("generates 32 random bytes, stores them as 64 lowercase hex and returns that key", async () => {
    const { backend, items } = fakeBackend();
    const key = await createKeystoreKeyProvider(backend).getKey();
    expect(backend.randomBytes).toHaveBeenCalledTimes(1);
    expect(backend.randomBytes).toHaveBeenCalledWith(KEY_BYTES);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(toSqlCipherRawKey(key)).toBe(`x'${key}'`);
    expect(backend.write).toHaveBeenCalledTimes(1);
    expect(backend.write).toHaveBeenCalledWith(KEY_ITEM_NAME, key);
    expect(KEY_ITEM_NAME).toBe("sqlcipher_key_v1");
    expect(items.get(KEY_ITEM_NAME)).toBe(key);
    expect(backend.databaseExists).toHaveBeenCalledWith("fitness.db");
    // the initial read plus the read-back
    expect(backend.read).toHaveBeenCalledTimes(2);
    expect(backend.read).toHaveBeenNthCalledWith(2, KEY_ITEM_NAME);
  });

  it("encodes every byte as two hex digits, in order, keeping leading zeros", async () => {
    const bytes = Uint8Array.from(
      { length: 32 },
      (_, i) => [0x00, 0x00, 0x0f][i] ?? 0xff,
    );
    const { backend } = fakeBackend({ bytes });
    const key = await createKeystoreKeyProvider(backend).getKey();
    expect(key).toBe(`00000f${"ff".repeat(29)}`);
  });

  it("zeroes the random byte buffer after use", async () => {
    const bytes = new Uint8Array(32).fill(0xaa);
    const { backend } = fakeBackend({ bytes });
    await createKeystoreKeyProvider(backend).getKey();
    expect(Array.from(bytes).every((b) => b === 0)).toBe(true);
  });
});

describe("createKeystoreKeyProvider: stored key", () => {
  it("returns the stored key and generates nothing", async () => {
    const { backend } = fakeBackend({ stored: STORED, dbExists: true });
    await expect(createKeystoreKeyProvider(backend).getKey()).resolves.toBe(
      STORED,
    );
    expect(backend.randomBytes).not.toHaveBeenCalled();
    expect(backend.write).not.toHaveBeenCalled();
  });

  it("a second provider on the same store (an app restart) gets the same key", async () => {
    const { backend } = fakeBackend();
    const first = await createKeystoreKeyProvider(backend).getKey();
    const second = await createKeystoreKeyProvider(backend).getKey();
    expect(second).toBe(first);
    expect(backend.randomBytes).toHaveBeenCalledTimes(1);
  });

  it("does not cache: two sequential calls on one provider both read the store", async () => {
    const { backend } = fakeBackend({ stored: STORED });
    const provider = createKeystoreKeyProvider(backend);
    await provider.getKey();
    await provider.getKey();
    expect(backend.read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["too short", "ab12".repeat(15)],
    ["too long", `${STORED}0`],
    ["too long by a block", "ab12".repeat(17)],
    ["non-hex", "zz12".repeat(16)],
    ["empty", ""],
  ])(
    "rejects a stored value that is %s without leaking, writing or generating",
    async (_label, bad) => {
      const { backend, items } = fakeBackend({ stored: bad, dbExists: true });
      const error = await failure(createKeystoreKeyProvider(backend));
      expect(error).toBeInstanceOf(DatabaseKeyError);
      expect(error).not.toBeInstanceOf(DatabaseKeyMissingError);
      if (bad) expect(allText(error)).not.toContain(bad);
      expect(backend.write).not.toHaveBeenCalled();
      expect(backend.randomBytes).not.toHaveBeenCalled();
      expect(items.get(KEY_ITEM_NAME)).toBe(bad);
    },
  );

  it("wraps a read failure, keeps it as cause, and does not create a key", async () => {
    const { backend } = fakeBackend();
    const original = new Error("decrypt failed");
    backend.read.mockRejectedValue(original);
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(error.message).toBe(
      "Could not read the database key from the Android Keystore.",
    );
    expect(error.cause).toBe(original);
    expect(backend.databaseExists).not.toHaveBeenCalled();
    expect(backend.randomBytes).not.toHaveBeenCalled();
    expect(backend.write).not.toHaveBeenCalled();
  });
});

describe("createKeystoreKeyProvider: database without a key", () => {
  it.each([
    ["sync", (v: boolean) => v],
    ["async", async (v: boolean) => v],
  ])(
    "throws DatabaseKeyMissingError when the %s exists check says true, and creates nothing",
    async (_l, check) => {
      const { backend } = fakeBackend();
      (backend.databaseExists as jest.Mock).mockImplementation(() => check(true));
      const error = await failure(createKeystoreKeyProvider(backend));
      expect(error).toBeInstanceOf(DatabaseKeyMissingError);
      expect(error.name).toBe("DatabaseKeyMissingError");
      expect(error.message).toMatch(/fitness\.db exists.*not changed/);
      expect(backend.databaseExists).toHaveBeenCalledWith("fitness.db");
      expect(backend.randomBytes).not.toHaveBeenCalled();
      expect(backend.write).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "throws synchronously",
      () => {
        throw original;
      },
    ],
    ["rejects", () => Promise.reject(original)],
  ])(
    "wraps an exists check that %s, keeps the cause and creates nothing",
    async (_l, impl) => {
      const { backend } = fakeBackend();
      (backend.databaseExists as jest.Mock).mockImplementation(impl);
      const error = await failure(createKeystoreKeyProvider(backend));
      expect(error).toBeInstanceOf(DatabaseKeyError);
      expect(error.cause).toBe(original);
      expect(backend.randomBytes).not.toHaveBeenCalled();
      expect(backend.write).not.toHaveBeenCalled();
    },
  );
});

const original = new Error("no folder");

describe("createKeystoreKeyProvider: failures while generating", () => {
  it("wraps an RNG that throws, keeps the cause and writes nothing", async () => {
    const { backend } = fakeBackend();
    const rng = new Error("no entropy");
    backend.randomBytes.mockRejectedValue(rng);
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(error.cause).toBe(rng);
    expect(backend.write).not.toHaveBeenCalled();
  });

  it.each([0, 16, 31, 33, 64])(
    "rejects an RNG that returns %i bytes, and does not leak them",
    async (length) => {
      const bytes = new Uint8Array(length).fill(0x77);
      const { backend } = fakeBackend({ bytes });
      const error = await failure(createKeystoreKeyProvider(backend));
      expect(error).toBeInstanceOf(DatabaseKeyError);
      if (length > 0)
        expect(allText(error)).not.toContain("77".repeat(Math.min(length, 16)));
      expect(backend.write).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["null", null],
    ["a plain array of 32", Array.from({ length: 32 }, () => 1)],
  ])(
    "rejects an RNG result that is %s, and writes nothing",
    async (_l, value) => {
      const { backend } = fakeBackend();
      backend.randomBytes.mockResolvedValue(value as unknown as Uint8Array);
      await expect(
        createKeystoreKeyProvider(backend).getKey(),
      ).rejects.toBeInstanceOf(DatabaseKeyError);
      expect(backend.write).not.toHaveBeenCalled();
    },
  );

  it("wraps a write failure and does not leak the key", async () => {
    const { backend } = fakeBackend();
    backend.write.mockRejectedValue(new Error("keystore broken"));
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(error.message).toBe(
      "Could not store the new database key in the Android Keystore.",
    );
    expect(allText(error)).not.toContain(backend.write.mock.calls[0][1]);
  });

  it("keeps a write error as cause as it is: a native error that quotes the key is NOT scrubbed", async () => {
    const { backend } = fakeBackend();
    backend.write.mockImplementation(async (_n: string, value: string) => {
      throw new Error(`failed to write ${value}`);
    });
    const error = await failure(createKeystoreKeyProvider(backend));
    const key = backend.write.mock.calls[0][1];
    // The error's own message is fixed and has no key.
    expect(error.message).not.toContain(key);
    // The raw native error is attached unchanged, so it would show up in the cause chain.
    expect((error.cause as Error).message).toContain(key);
  });

  it("fails when the new key cannot be read back (null), and does not return it", async () => {
    const { backend } = fakeBackend();
    backend.read.mockResolvedValue(null);
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(error.message).toMatch(/read back/);
    expect(allText(error)).not.toContain(backend.write.mock.calls[0][1]);
  });

  it("fails when the read-back returns a different value, without leaking either key", async () => {
    const { backend } = fakeBackend();
    const other = "cd34".repeat(16);
    backend.read.mockResolvedValueOnce(null).mockResolvedValueOnce(other);
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(allText(error)).not.toContain(backend.write.mock.calls[0][1]);
    expect(allText(error)).not.toContain(other);
  });

  it("fails when the read-back throws, keeps the cause, and does not leak the key", async () => {
    const { backend } = fakeBackend();
    const gone = new Error("keystore gone");
    backend.read.mockResolvedValueOnce(null).mockRejectedValueOnce(gone);
    const error = await failure(createKeystoreKeyProvider(backend));
    expect(error).toBeInstanceOf(DatabaseKeyError);
    expect(error.message).toBe("Could not read back the new database key.");
    expect(error.cause).toBe(gone);
    expect(allText(error)).not.toContain(backend.write.mock.calls[0][1]);
  });
});

describe("createKeystoreKeyProvider: concurrency and retry", () => {
  it("concurrent first-launch calls share one generation and return the same key", async () => {
    const { backend } = fakeBackend();
    const provider = createKeystoreKeyProvider(backend);
    const keys = await Promise.all([
      provider.getKey(),
      provider.getKey(),
      provider.getKey(),
    ]);
    expect(new Set(keys).size).toBe(1);
    expect(backend.randomBytes).toHaveBeenCalledTimes(1);
    expect(backend.write).toHaveBeenCalledTimes(1);
  });

  it("concurrent calls that fail all reject, and a later call retries", async () => {
    const { backend } = fakeBackend();
    backend.randomBytes.mockRejectedValueOnce(new Error("rng"));
    const provider = createKeystoreKeyProvider(backend);
    const results = await Promise.allSettled([
      provider.getKey(),
      provider.getKey(),
    ]);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(backend.randomBytes).toHaveBeenCalledTimes(1);
    await expect(provider.getKey()).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it("after a transient read failure the next call tries again, without having generated anything", async () => {
    const { backend } = fakeBackend();
    backend.read.mockRejectedValueOnce(new Error("transient"));
    const provider = createKeystoreKeyProvider(backend);
    await expect(provider.getKey()).rejects.toBeInstanceOf(DatabaseKeyError);
    expect(backend.randomBytes).not.toHaveBeenCalled();
    await expect(provider.getKey()).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it("after a failed write the next call retries and stores a single key", async () => {
    const { backend, items } = fakeBackend();
    backend.write.mockRejectedValueOnce(new Error("disk"));
    const provider = createKeystoreKeyProvider(backend);
    await expect(provider.getKey()).rejects.toBeInstanceOf(DatabaseKeyError);
    const key = await provider.getKey();
    expect(items.get(KEY_ITEM_NAME)).toBe(key);
  });
});
