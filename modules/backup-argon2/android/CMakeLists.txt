cmake_minimum_required(VERSION 3.13)
project(backup_argon2 C)

# The Argon2 reference implementation (vendored, unmodified) plus a small JNI wrapper.
set(ARGON2_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../vendor/argon2)

add_library(backup-argon2 SHARED
  src/main/cpp/backup_argon2_jni.c
  ${ARGON2_DIR}/src/argon2.c
  ${ARGON2_DIR}/src/core.c
  ${ARGON2_DIR}/src/encoding.c
  ${ARGON2_DIR}/src/ref.c
  ${ARGON2_DIR}/src/thread.c
  ${ARGON2_DIR}/src/blake2/blake2b.c
)

target_include_directories(backup-argon2 PRIVATE ${ARGON2_DIR}/include ${ARGON2_DIR}/src)
# Release-speed code in debug builds too: an unoptimised Argon2 would take many times longer.
target_compile_options(backup-argon2 PRIVATE -O3 -fvisibility=hidden -Wall)
# 16 KB pages (Android 15+ devices) and no unused code.
target_link_options(backup-argon2 PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,--gc-sections")
