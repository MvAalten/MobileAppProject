// PBKDF2-HMAC-SHA256 from the Android platform (javax.crypto, PBKDF2WithHmacSHA256).
// No library: the algorithm comes with Android 8.0 (API 26) and newer. The app's own JS
// calls this only through src/lock/native.ts. See docs/decisions.md, "Ticket: app lock".
package expo.modules.pbkdf2

import android.os.Build
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

private const val MAX_ITERATIONS = 10_000_000
private const val MAX_KEY_BYTES = 64

class Pbkdf2Exception(message: String) : CodedException(message)

class Pbkdf2Module : Module() {
  override fun definition() = ModuleDefinition {
    Name("Pbkdf2")

    /** True if this device has PBKDF2WithHmacSHA256 (Android 8.0 / API 26 and newer). */
    Constant("isAvailable") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.O }

    // Runs on the modules' background queue, so the JS and UI threads stay free.
    AsyncFunction("deriveSha256Async") { password: String, saltHex: String, iterations: Int, keyBytes: Int ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        throw Pbkdf2Exception("PBKDF2WithHmacSHA256 needs Android 8.0 or newer.")
      }
      if (iterations < 1 || iterations > MAX_ITERATIONS) {
        throw Pbkdf2Exception("Iterations out of range.")
      }
      if (keyBytes < 1 || keyBytes > MAX_KEY_BYTES) {
        throw Pbkdf2Exception("Key length out of range.")
      }
      val salt = hexToBytes(saltHex)
      val chars = password.toCharArray()
      // Android's PBKDF2WithHmacSHA256 turns the chars into UTF-8 bytes (PKCS #5 v2).
      val spec = PBEKeySpec(chars, salt, iterations, keyBytes * 8)
      try {
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        val hex = bytesToHex(key)
        key.fill(0)
        hex
      } finally {
        spec.clearPassword()
        chars.fill('\u0000')
      }
    }
  }
}

private fun hexToBytes(hex: String): ByteArray {
  if (hex.length % 2 != 0 || hex.isEmpty()) {
    throw Pbkdf2Exception("The salt must be non-empty hex.")
  }
  return ByteArray(hex.length / 2) { i ->
    val high = Character.digit(hex[i * 2], 16)
    val low = Character.digit(hex[i * 2 + 1], 16)
    if (high < 0 || low < 0) {
      throw Pbkdf2Exception("The salt must be non-empty hex.")
    }
    ((high shl 4) or low).toByte()
  }
}

private fun bytesToHex(bytes: ByteArray): String {
  val digits = "0123456789abcdef"
  val out = StringBuilder(bytes.size * 2)
  for (b in bytes) {
    val v = b.toInt() and 0xff
    out.append(digits[v ushr 4]).append(digits[v and 0x0f])
  }
  return out.toString()
}
