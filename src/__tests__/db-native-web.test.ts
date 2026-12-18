import {
  databaseFileExists,
  isDatabaseAvailable,
  openNativeConnection,
  readSecret,
  secureRandomBytes,
  writeSecret,
} from "@/db/native.web";

describe("native.web stubs", () => {
  it("reports no database and no files", () => {
    expect(isDatabaseAvailable).toBe(false);
    expect(databaseFileExists("fitness.db")).toBe(false);
  });

  it("rejects the Keystore and random functions", async () => {
    await expect(readSecret("k")).rejects.toThrow("not available on web");
    await expect(writeSecret("k", "v")).rejects.toThrow("not available on web");
    await expect(secureRandomBytes(32)).rejects.toThrow("not available on web");
  });

  it("throws when opening a connection", () => {
    expect(() => openNativeConnection("fitness.db", "key")).toThrow(
      "not available on web",
    );
  });
});
