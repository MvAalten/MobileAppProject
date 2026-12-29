/**
 * Shared fakes for the app-lock tests (not a test file itself: Jest only runs *.test.ts).
 * `nodeDerive` is Node's own PBKDF2 (real PBKDF2-HMAC-SHA256, used by lock-pin.test.ts).
 * The fake backend uses `fastDerive`, so store and screen tests don't run 600,000
 * iterations for every PIN.
 */
import { createHash, pbkdf2 } from 'node:crypto';

import type { LockBackend } from '@/lock';
import type { BiometricAvailability, BiometricResult } from '@/platform/biometrics';

export function nodeDerive(password: string, saltHex: string, iterations: number, keyBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    pbkdf2(password, Buffer.from(saltHex, 'hex'), iterations, keyBytes, 'sha256', (error, key) => {
      if (error) reject(error);
      else resolve(key.toString('hex'));
    });
  });
}

/**
 * A fast stand-in for PBKDF2: real PBKDF2 for the known-answer test (2 iterations), a
 * SHA-256 of all inputs otherwise. Deterministic, and different for every PIN, salt and
 * iteration count, which is all the store and screens rely on.
 */
export function fastDerive(password: string, saltHex: string, iterations: number, keyBytes: number): Promise<string> {
  if (iterations <= 2) return nodeDerive(password, saltHex, iterations, keyBytes);
  const hash = createHash('sha256').update(`${password}|${saltHex}|${iterations}`).digest('hex');
  return Promise.resolve(hash.slice(0, keyBytes * 2));
}

export type FakeBackend = LockBackend & {
  items: Map<string, string>;
  clock: { now: number };
  availability: BiometricAvailability;
  biometricResults: BiometricResult[];
  derive: jest.Mock;
  authenticateWithBiometrics: jest.Mock;
};

/** An in-memory secure store, Node PBKDF2, fixed random bytes and a settable clock. */
export function fakeBackend(items = new Map<string, string>()): FakeBackend {
  const clock = { now: 1_000_000 };
  let saltCounter = 0;
  const backend: FakeBackend = {
    items,
    clock,
    availability: 'available',
    biometricResults: [],
    readItem: jest.fn(async (name: string) => items.get(name) ?? null),
    writeItem: jest.fn(async (name: string, value: string) => {
      items.set(name, value);
    }),
    deleteItem: jest.fn(async (name: string) => {
      items.delete(name);
    }),
    derive: jest.fn(fastDerive),
    randomBytes: jest.fn(async (count: number) => new Uint8Array(count).fill(++saltCounter)),
    getBiometricAvailability: jest.fn(async () => backend.availability),
    authenticateWithBiometrics: jest.fn(
      async (): Promise<BiometricResult> => backend.biometricResults.shift() ?? { ok: true },
    ),
    now: () => clock.now,
  };
  return backend;
}
