# Encrypted backup format (version 1)

One file per export, written by Settings → "Export backup" to a folder the user picks. It is
encrypted with a passphrase the user types at export time. That passphrase is independent of the
device's database key in the Android Keystore, so the file can be restored on another phone.

- Writer: `src/backup/` (`format.ts`, `crypto.ts`, `snapshot.ts`, `export.ts`).
- Independent reader: `scripts/inspect-backup.js` (Node, shares no code with the app).
- File name: `fitness-backup-YYYYMMDD-HHMMSS.fbak` (local time). MIME type
  `application/octet-stream`. The storage provider may add ` (1)` to the name.

```
file = header || ciphertext || tag
       header:     125 to 188 bytes, layout below; all of it is the GCM additional data
       ciphertext: AES-256-GCM encryption of the payload
       tag:        16-byte GCM tag
```

All integers are unsigned and big-endian. There is no padding or alignment.

## Header

| Offset | Size | Field | Version 1 value |
| --- | --- | --- | --- |
| 0 | 8 | Magic | `89 46 49 54 42 41 4B 0A` (`\x89FITBAK\n`) |
| 8 | 2 | Format version | `1` |
| 10 | 2 | Header length *H* in bytes, checksum included | `124 + n` |
| 12 | 1 | Payload type | `1`: SQLCipher 4 database (see Payload) |
| 13 | 1 | KDF id | `1`: Argon2id, version 1.3 (`0x13`) |
| 14 | 4 | Argon2 memory, KiB | default `65536` (64 MiB) |
| 18 | 4 | Argon2 iterations (passes) | default `3` |
| 22 | 1 | Argon2 parallelism (lanes) | default `1` |
| 23 | 1 | Salt length | `16` |
| 24 | 16 | Salt | random, new for every file |
| 40 | 1 | AEAD id | `1`: AES-256-GCM |
| 41 | 1 | Nonce length | `12` |
| 42 | 1 | Tag length | `16` |
| 43 | 12 | Nonce | random, new for every file |
| 55 | 4 | Schema version | `PRAGMA user_version` of the exported database |
| 59 | 8 | Created at | milliseconds since 1970-01-01 UTC |
| 67 | 8 | Ciphertext length, tag included | file length − *H* |
| 75 | 16 | Key check | bytes 32–47 of the Argon2id output |
| 91 | 1 | App version length *n* | 1 to 64 |
| 92 | *n* | App version | printable ASCII (`0x20`–`0x7E`), from `app.json`, e.g. `1.0.0` |
| 92 + *n* | 32 | Header checksum | SHA-256 of header bytes 0 to 91 + *n* |

## Key derivation

```
password = UTF-8(NFC(passphrase))
out      = Argon2id(password, salt, t = iterations, m = memory KiB, p = parallelism,
                    version 0x13, output length 48, no secret, no associated data)
key      = out[0..32)     AES-256 key
keyCheck = out[32..48)    stored in the header
```

The passphrase is normalised to Unicode NFC first, so the same characters typed with another
keyboard (precomposed `é` or `e` + accent) give the same key. The app asks for at least 12
characters (code points) and at most 1024.

The key check lets a reader tell a wrong passphrase apart from a damaged file. It reveals
nothing useful: guessing a passphrase against it costs one Argon2id run, as guessing against the
GCM tag does.

## Encryption

```
ciphertext || tag = AES-256-GCM(key, nonce, plaintext = payload, additional data = header)
```

The additional data is the whole header, checksum included (bytes 0 to *H* − 1). Changing any
header byte, even with a recomputed checksum, makes the tag check fail.

## Payload (type 1)

```
payload = innerKey (32 bytes) || SQLCipher database file
```

The database file is a full copy of `fitness.db`, made with `sqlcipher_export` into a new
SQLCipher 4 database that is encrypted with `innerKey`, a fresh random 256-bit key used as a raw
key (`x'<64 hex>'`, no PBKDF2). SQLCipher 4 defaults: 4096-byte pages, AES-256-CBC, HMAC-SHA512,
80 reserved bytes per page, the 16-byte salt at the start of page 1. Its `user_version` equals the
header's schema version.

Why the inner layer: the copy has to exist as a file for a moment, and a SQLCipher file encrypted
with a key that only ever lives in memory is never plaintext on disk. On import the payload can be
written to a temp file in the same form and attached with `innerKey`, again without plaintext on
disk. See docs/decisions.md, "Ticket: encrypted export".

## Reading a file (for the import ticket)

Check in this order and stop at the first failure. Steps 1 to 6 need no passphrase, so a foreign
or damaged file is refused before the slow KDF runs. Error codes are those of
`BackupFormatError` in `src/backup/format.ts`; `scripts/inspect-backup.js` uses the same ones.

1. At least 8 bytes and the magic matches, else `bad-magic`.
2. Format version is 1, else `unsupported-version` ("made by a newer version of the app, update
   the app first"). Checked before the checksum, because a newer version may lay the header out
   differently.
3. *H* is from 125 to 188, else `corrupt-header`. The file has at least *H* bytes, else `truncated`.
4. SHA-256 of bytes 0 to *H* − 33 equals the last 32 header bytes, else `bad-checksum`.
5. Every field has its version 1 value or range (payload type, ids, lengths, *n* = *H* − 124,
   printable app version, ciphertext length ≥ 16), else `corrupt-header`. The KDF settings are
   within the bounds below, else `kdf-params`.
6. File length − *H* equals the ciphertext length, else `truncated` (shorter) or `trailing-data`
   (longer).
7. Run Argon2id. The key check matches, else `wrong-passphrase`.
8. GCM decryption with the header as additional data succeeds, else `corrupt-payload`.
9. Payload type 1: at least 32 bytes; the rest is a SQLCipher database that opens with
   `innerKey`, passes `PRAGMA integrity_check` and has `user_version` = schema version. A schema
   version newer than the app's is refused ("update the app first"), an older one is migrated in
   the temp database (import ticket).

### KDF bounds

| Setting | Minimum | Maximum | Written by the app |
| --- | --- | --- | --- |
| Memory (KiB) | 19456 (19 MiB) | 262144 (256 MiB) | 65536 |
| Iterations | 1 | 10 | 3 |
| Parallelism | 1 | 4 | 1 |

The minimum stops a crafted file with weakened settings. The maximum stops a crafted file from
making the phone allocate gigabytes or run the KDF for minutes. The writer checks the same bounds,
so the app never writes a file it would refuse.

## Changing the format

Any change to the layout or meaning of a field needs a new format version. Readers refuse
versions they don't know. New KDF or cipher ids, or a new payload type, also mean a new format
version, so that a version 1 reader never sees them.
