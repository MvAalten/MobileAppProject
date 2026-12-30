/**
 * JS side of the local `backup-argon2` Expo module (Android only for now). Only
 * `src/backup/native.ts` imports this file. The native module is looked up on the first call,
 * so importing this file never throws (in Jest or on web nothing calls it).
 */
import { requireNativeModule } from 'expo';

type BackupArgon2Module = {
  argon2idAsync(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    memoryKiB: number,
    parallelism: number,
    hashLength: number,
  ): Promise<Uint8Array>;
};

let cached: BackupArgon2Module | null = null;

/** Argon2id v1.3 with raw output, computed in native code off the JS thread. */
export function argon2idAsync(
  password: Uint8Array,
  salt: Uint8Array,
  options: { iterations: number; memoryKiB: number; parallelism: number; hashLength: number },
): Promise<Uint8Array> {
  cached ??= requireNativeModule<BackupArgon2Module>('BackupArgon2');
  return cached.argon2idAsync(
    password,
    salt,
    options.iterations,
    options.memoryKiB,
    options.parallelism,
    options.hashLength,
  );
}
