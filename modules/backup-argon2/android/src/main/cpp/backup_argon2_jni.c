/*
 * JNI wrapper around the vendored Argon2 reference implementation: one function, Argon2id
 * (version 1.3) with raw output. Called from Argon2Native.kt on a background thread.
 * No I/O, no logging: the passphrase and the derived key never leave memory here.
 */
#include <jni.h>
#include <stdint.h>
#include <string.h>

#include "argon2.h"

static void wipe(void *buffer, size_t length) {
  volatile uint8_t *p = (volatile uint8_t *) buffer;
  while (length--) *p++ = 0;
}

/*
 * Returns ARGON2_OK (0) and fills `out`, or an Argon2 error code (negative). Error -1000 means
 * the JVM could not give us the arrays (out of memory).
 */
JNIEXPORT jint JNICALL
Java_expo_modules_backupargon2_Argon2Native_argon2id(JNIEnv *env, jclass clazz, jbyteArray password,
                                                     jbyteArray salt, jint iterations,
                                                     jint memoryKiB, jint parallelism,
                                                     jbyteArray out) {
  (void) clazz;
  if (iterations <= 0 || memoryKiB <= 0 || parallelism <= 0) return ARGON2_INCORRECT_PARAMETER;

  jsize passwordLength = (*env)->GetArrayLength(env, password);
  jsize saltLength = (*env)->GetArrayLength(env, salt);
  jsize outLength = (*env)->GetArrayLength(env, out);

  jbyte *passwordBytes = (*env)->GetByteArrayElements(env, password, NULL);
  if (passwordBytes == NULL) return -1000;
  jbyte *saltBytes = (*env)->GetByteArrayElements(env, salt, NULL);
  if (saltBytes == NULL) {
    wipe(passwordBytes, (size_t) passwordLength);
    (*env)->ReleaseByteArrayElements(env, password, passwordBytes, JNI_ABORT);
    return -1000;
  }
  uint8_t hash[64]; /* The backup needs 48 bytes; longer outputs are refused. */
  int result = ARGON2_OUTPUT_TOO_LONG;
  if (outLength > 0 && (size_t) outLength <= sizeof(hash)) {
    result = argon2id_hash_raw((uint32_t) iterations, (uint32_t) memoryKiB,
                               (uint32_t) parallelism, passwordBytes, (size_t) passwordLength,
                               saltBytes, (size_t) saltLength, hash, (size_t) outLength);
    if (result == ARGON2_OK) (*env)->SetByteArrayRegion(env, out, 0, outLength, (jbyte *) hash);
  }
  wipe(hash, sizeof(hash));
  /* If the JVM gave us a copy, wipe the copy too; JNI_ABORT drops it without writing back. */
  wipe(passwordBytes, (size_t) passwordLength);
  (*env)->ReleaseByteArrayElements(env, password, passwordBytes, JNI_ABORT);
  (*env)->ReleaseByteArrayElements(env, salt, saltBytes, JNI_ABORT);
  return result;
}

JNIEXPORT jstring JNICALL
Java_expo_modules_backupargon2_Argon2Native_errorMessage(JNIEnv *env, jclass clazz, jint code) {
  (void) clazz;
  if (code == -1000) return (*env)->NewStringUTF(env, "Out of memory");
  return (*env)->NewStringUTF(env, argon2_error_message(code));
}
