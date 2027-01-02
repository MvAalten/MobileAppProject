/**
 * One write gate shared by the Gym logger and the copy picker. Start, add, save, finish and copy
 * all touch the open workout, so they must not interleave: with a per-hook guard, a Start and a
 * Copy could each see "no open workout" and both insert one. JavaScript runs on one thread, so a
 * module-level flag is enough.
 */
let held = false;

/** Takes the gate. Returns false, and takes nothing, when another write holds it. */
export function acquireWriteGate(): boolean {
  if (held) return false;
  held = true;
  return true;
}

export function releaseWriteGate(): void {
  held = false;
}
