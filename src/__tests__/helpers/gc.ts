/**
 * Garbage collection for tests that check an object stays referenced (or is collected).
 * V8's `gc()` is switched on here, so Jest needs no `--expose-gc` flag.
 */
function getGc(): () => void {
  const existing = (global as { gc?: () => void }).gc;
  if (existing) return existing;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('v8').setFlagsFromString('--expose-gc');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('vm').runInNewContext('gc') as () => void;
}

/** Run a full GC a few times, with a macrotask in between so WeakRef targets can be released. */
export async function collectGarbage(): Promise<void> {
  const gc = getGc();
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
}
