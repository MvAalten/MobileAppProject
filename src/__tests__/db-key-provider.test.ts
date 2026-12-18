import { toSqlCipherRawKey } from '@/db/key';
import { createDevKeyProvider } from '@/db/key-provider';

describe('createDevKeyProvider', () => {
  it('returns a valid raw key when isDev is true', async () => {
    const key = await createDevKeyProvider(true).getKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(toSqlCipherRawKey(key)).toBe(`x'${key}'`);
  });

  it('returns the same key every time (so a reload can reopen the database)', async () => {
    const provider = createDevKeyProvider(true);
    expect(await provider.getKey()).toBe(await provider.getKey());
  });

  it('throws when isDev is false, and the error does not contain the dev key', async () => {
    const devKey = await createDevKeyProvider(true).getKey();
    const error = await createDevKeyProvider(false)
      .getKey()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/release builds/);
    expect((error as Error).message).not.toContain(devKey);
    expect(String((error as Error).stack)).not.toContain(devKey);
  });

  it('defaults to __DEV__, which is true under Jest', async () => {
    await expect(createDevKeyProvider().getKey()).resolves.toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('release builds (__DEV__ = false)', () => {
  const globals = globalThis as unknown as { __DEV__: boolean };
  let original: boolean;

  beforeEach(() => {
    original = globals.__DEV__;
    globals.__DEV__ = false;
  });

  afterEach(() => {
    globals.__DEV__ = original;
  });

  it('createDevKeyProvider() with the default argument rejects', async () => {
    await expect(createDevKeyProvider().getKey()).rejects.toThrow(/release builds/);
  });

  it('defaultKeyProvider, imported fresh, rejects', async () => {
    let fresh!: typeof import('@/db/key-provider');
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      fresh = require('@/db/key-provider');
    });
    await expect(fresh.defaultKeyProvider.getKey()).rejects.toThrow(/release builds/);
  });

  it("createDevKeyProvider(true) still rejects: devOnlyKey's own guard", async () => {
    const error = await createDevKeyProvider(true)
      .getKey()
      .catch((e: unknown) => e);
    expect((error as Error).message).toBe('No dev database key in release builds.');
  });
});
