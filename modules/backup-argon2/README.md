# backup-argon2 (local Expo module)

Argon2id (version 1.3, raw output) for the encrypted backup, computed in native code on Expo's
module queue, off the JS thread. Android only for now; iOS would compile the same C files.

- `vendor/argon2/`: the Argon2 reference C implementation, unmodified (CC0 1.0 / Apache-2.0),
  see `vendor/argon2/README.md` for its origin and file hashes.
- `android/CMakeLists.txt` builds `libbackup-argon2.so` (about 25 KB per ABI) from those files and
  `android/src/main/cpp/backup_argon2_jni.c`, a small JNI wrapper. No C++ runtime, no other
  libraries, no I/O.
- `android/src/main/java/.../BackupArgon2Module.kt`: one `AsyncFunction`,
  `argon2idAsync(password, salt, iterations, memoryKiB, parallelism, hashLength)`. It zeroes the
  password bytes afterwards and logs only the parameters and the time (`BackupArgon2` in logcat).
- `index.ts`: the JS side. Only `src/backup/native.ts` imports it.

Expo autolinks every folder in `modules/` (no package.json entry needed). After changing native
files, run `npx expo prebuild --platform android` and rebuild.

Why native and not a JS library: see docs/decisions.md, "Ticket: encrypted export".
