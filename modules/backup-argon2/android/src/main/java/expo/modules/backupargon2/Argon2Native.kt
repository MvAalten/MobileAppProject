package expo.modules.backupargon2

/** The JNI functions in `backup_argon2_jni.c` (library `libbackup-argon2.so`). */
internal object Argon2Native {
  init {
    System.loadLibrary("backup-argon2")
  }

  /** Argon2id v1.3, raw output into [out]. Returns 0 or an Argon2 error code. */
  @JvmStatic
  external fun argon2id(
    password: ByteArray,
    salt: ByteArray,
    iterations: Int,
    memoryKiB: Int,
    parallelism: Int,
    out: ByteArray
  ): Int

  @JvmStatic
  external fun errorMessage(code: Int): String
}
