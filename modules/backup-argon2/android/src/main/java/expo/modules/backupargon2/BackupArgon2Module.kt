package expo.modules.backupargon2

import android.os.SystemClock
import android.util.Log
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Argon2id for the encrypted backup, with the vendored reference C implementation (see
 * `vendor/argon2/README.md`). An AsyncFunction runs on Expo's module queue, not on the JS
 * thread, so the UI keeps drawing while the key is derived.
 *
 * Bounds here are only a safety net against a broken call; the backup format code in
 * `src/backup/format.ts` checks the real limits first.
 */
class BackupArgon2Module : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackupArgon2")

    AsyncFunction("argon2idAsync") { password: ByteArray, salt: ByteArray, iterations: Int,
                                     memoryKiB: Int, parallelism: Int, hashLength: Int ->
      try {
        if (salt.size < 8 || hashLength !in 4..64 || iterations !in 1..100 ||
          parallelism !in 1..16 || memoryKiB !in 8 * parallelism..1_048_576
        ) {
          throw CodedException("ERR_ARGON2_PARAMS", "Argon2id parameters out of range.", null)
        }
        val out = ByteArray(hashLength)
        val started = SystemClock.elapsedRealtime()
        val result = Argon2Native.argon2id(password, salt, iterations, memoryKiB, parallelism, out)
        val elapsed = SystemClock.elapsedRealtime() - started
        if (result != 0) {
          out.fill(0)
          throw CodedException("ERR_ARGON2", "Argon2id failed: ${Argon2Native.errorMessage(result)}", null)
        }
        // Only the parameters and the time; never the passphrase, salt or output.
        Log.i(TAG, "argon2id m=$memoryKiB KiB t=$iterations p=$parallelism took $elapsed ms")
        out
      } finally {
        password.fill(0)
      }
    }
  }

  private companion object {
    const val TAG = "BackupArgon2"
  }
}
