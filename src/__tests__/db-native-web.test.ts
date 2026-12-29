import {
  databaseFileExists,
  databaseFiles,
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

  it("has no database files", async () => {
    expect(databaseFiles.exists("fitness.db")).toBe(false);
    expect(databaseFiles.size("fitness.db")).toBe(0);
    expect(() => databaseFiles.path("fitness.db")).toThrow("not available on web");
    expect(() => databaseFiles.remove("fitness.db")).toThrow("not available on web");
    expect(databaseFiles.databaseSize("fitness.db")).toBe(0);
    await expect(databaseFiles.copyDatabase("a", "b")).rejects.toThrow("not available on web");
    await expect(databaseFiles.move("a", "b")).rejects.toThrow("not available on web");
  });

  it("throws when opening a connection", () => {
    expect(() => openNativeConnection("fitness.db", "key")).toThrow(
      "not available on web",
    );
  });
});
