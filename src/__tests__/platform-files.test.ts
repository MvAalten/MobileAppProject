import { PlatformUnavailableError } from "@/platform/common";
import { InvalidPathError, splitRelativePath } from "@/platform/files";
import { files, TEMP_FOLDER } from "@/platform/files.device";
import { files as webFiles } from "@/platform/files.device.web";

/**
 * An in-memory stand-in for expo-file-system's File / Directory / Paths: files are a map
 * from URI to content, folders a set of URIs. Every native call is recorded in mockCalls.
 */
const mockFiles = new Map<string, string | Uint8Array>();
const mockDirs = new Set<string>();
const mockCalls: unknown[][] = [];

jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts
      .map((p) => (typeof p === "string" ? p : (p as { uri: string }).uri))
      .map((p, i) => (i === 0 ? p.replace(/\/+$/, "") : p.replace(/^\/+|\/+$/g, "")))
      .join("/");

  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
      mockCalls.push(["Directory", this.uri]);
    }
    get exists() {
      return mockDirs.has(this.uri);
    }
    create(options?: unknown) {
      mockCalls.push(["Directory.create", this.uri, options]);
      mockDirs.add(this.uri);
    }
    delete() {
      mockCalls.push(["Directory.delete", this.uri]);
      if (!mockDirs.has(this.uri)) throw new Error("no such directory");
      for (const key of [...mockFiles.keys()])
        if (key.startsWith(`${this.uri}/`)) mockFiles.delete(key);
      for (const key of [...mockDirs])
        if (key === this.uri || key.startsWith(`${this.uri}/`)) mockDirs.delete(key);
    }
  }

  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
      mockCalls.push(["File", this.uri]);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get parentDirectory() {
      return new Directory(this.uri.slice(0, this.uri.lastIndexOf("/")));
    }
    create() {
      mockCalls.push(["File.create", this.uri]);
      if (mockFiles.has(this.uri)) throw new Error("already exists");
      mockFiles.set(this.uri, "");
    }
    async write(content: string | Uint8Array) {
      mockCalls.push(["File.write", this.uri]);
      mockFiles.set(this.uri, content);
    }
    async text() {
      const value = mockFiles.get(this.uri);
      if (typeof value !== "string") throw new Error("no such file");
      return value;
    }
    async bytes() {
      const value = mockFiles.get(this.uri);
      if (!(value instanceof Uint8Array)) throw new Error("no such file");
      return value;
    }
    delete() {
      mockCalls.push(["File.delete", this.uri]);
      if (!mockFiles.delete(this.uri)) throw new Error("no such file");
    }
  }

  return {
    File,
    Directory,
    Paths: {
      get document() {
        return new Directory("file:///data/files/");
      },
      get cache() {
        return new Directory("file:///data/cache/");
      },
    },
  };
});

const DOC = "file:///data/files";
const TMP = `file:///data/cache/${TEMP_FOLDER}`;

beforeEach(() => {
  mockFiles.clear();
  mockDirs.clear();
  mockCalls.length = 0;
});

function calls(kind: string) {
  return mockCalls.filter(([k]) => k === kind);
}

describe("files (Android, expo-file-system)", () => {
  it("is available", () => {
    expect(files.support).toBe("available");
  });

  it("writes text under Paths.document, creating the parent folders first", async () => {
    await files.writeText("exports/a.json", "{}");
    expect(mockFiles.get(`${DOC}/exports/a.json`)).toBe("{}");
    expect(calls("Directory.create")).toEqual([
      ["Directory.create", `${DOC}/exports`, { intermediates: true, idempotent: true }],
    ]);
    const createIndex = mockCalls.findIndex(([k]) => k === "Directory.create");
    const writeIndex = mockCalls.findIndex(([k]) => k === "File.write");
    expect(createIndex).toBeLessThan(writeIndex);
  });

  it("reads back text and bytes, and reports existence", async () => {
    const bytes = Uint8Array.from([1, 2, 3]);
    await files.writeText("a.txt", "hello");
    await files.writeBytes("b/c.bin", bytes);
    await expect(files.readText("a.txt")).resolves.toBe("hello");
    await expect(files.readBytes("b/c.bin")).resolves.toBe(bytes);
    await expect(files.exists("a.txt")).resolves.toBe(true);
    await expect(files.exists("missing.txt")).resolves.toBe(false);
  });

  it("deletes a file, and does nothing for a missing one", async () => {
    await files.writeText("a.txt", "x");
    await files.delete("a.txt");
    expect(mockFiles.has(`${DOC}/a.txt`)).toBe(false);
    await expect(files.delete("a.txt")).resolves.toBeUndefined();
    expect(calls("File.delete")).toHaveLength(1);
  });

  it("turns a native error into a rejection", async () => {
    await expect(files.readText("missing.txt")).rejects.toThrow("no such file");
  });

  it.each([
    "",
    "/data/data/other.app/files/x",
    "../x",
    "a/../../x",
    "./x",
    "a//b",
    "a/",
    "a\\b",
    "file:///etc/passwd",
    "content://x/y",
    "a\0b",
  ])("rejects the path %j with InvalidPathError and touches no file", async (path) => {
    for (const call of [
      () => files.readText(path),
      () => files.writeText(path, "x"),
      () => files.readBytes(path),
      () => files.writeBytes(path, new Uint8Array(1)),
      () => files.exists(path),
      () => files.delete(path),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(InvalidPathError);
    }
    expect(calls("File")).toEqual([]);
  });

  it("accepts plain relative paths, including dots inside a name", () => {
    expect(splitRelativePath("a/b.c/d..e")).toEqual(["a", "b.c", "d..e"]);
  });
});

describe("files: temp files", () => {
  it("creates an empty file with the extension in cache/tmp", async () => {
    const temp = await files.createTempFile("jpg");
    expect(temp.uri.startsWith(`${TMP}/`)).toBe(true);
    expect(temp.uri.endsWith(".jpg")).toBe(true);
    expect(mockFiles.get(temp.uri)).toBe("");
    expect(calls("Directory.create")).toEqual([
      ["Directory.create", TMP, { intermediates: true, idempotent: true }],
    ]);
  });

  it("gives every temp file its own name", async () => {
    const a = await files.createTempFile("jpg");
    const b = await files.createTempFile("jpg");
    expect(a.uri).not.toBe(b.uri);
  });

  it("deletes one temp file, also when it is already gone", async () => {
    const temp = await files.createTempFile("png");
    await temp.delete();
    expect(mockFiles.has(temp.uri)).toBe(false);
    await expect(temp.delete()).resolves.toBeUndefined();
  });

  it("deleteAllTempFiles removes the tmp folder and leaves private files alone", async () => {
    await files.writeText("keep.txt", "x");
    const a = await files.createTempFile("jpg");
    const b = await files.createTempFile("bin");
    await files.deleteAllTempFiles();
    expect(mockFiles.has(a.uri)).toBe(false);
    expect(mockFiles.has(b.uri)).toBe(false);
    expect(mockDirs.has(TMP)).toBe(false);
    expect(mockFiles.get(`${DOC}/keep.txt`)).toBe("x");
  });

  it("deleteAllTempFiles does nothing when there is no tmp folder", async () => {
    await expect(files.deleteAllTempFiles()).resolves.toBeUndefined();
    expect(calls("Directory.delete")).toEqual([]);
  });

  it.each(["", ".jpg", "j/pg", "a.b", "x".repeat(11)])(
    "rejects the extension %j and creates nothing",
    async (ext) => {
      await expect(files.createTempFile(ext)).rejects.toBeInstanceOf(InvalidPathError);
      expect(calls("File.create")).toEqual([]);
    },
  );
});

describe("files (web stub)", () => {
  it("is unavailable", () => {
    expect(webFiles.support).toBe("unavailable");
  });

  it.each([
    ["exists", () => webFiles.exists("a")],
    ["readText", () => webFiles.readText("a")],
    ["writeText", () => webFiles.writeText("a", "x")],
    ["readBytes", () => webFiles.readBytes("a")],
    ["writeBytes", () => webFiles.writeBytes("a", new Uint8Array())],
    ["delete", () => webFiles.delete("a")],
    ["createTempFile", () => webFiles.createTempFile("jpg")],
    ["deleteAllTempFiles", () => webFiles.deleteAllTempFiles()],
  ])("%s rejects with PlatformUnavailableError", async (method, call) => {
    await expect(call()).rejects.toBeInstanceOf(PlatformUnavailableError);
    await expect(call()).rejects.toMatchObject({ capability: "files", method });
    expect(mockCalls).toEqual([]);
  });
});
