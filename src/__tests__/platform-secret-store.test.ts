import { PlatformUnavailableError } from "@/platform/common";
import { createSecretStore } from "@/platform/secret-store.device";
import { createSecretStore as createWebSecretStore } from "@/platform/secret-store.device.web";

jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked-this-device-only",
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

// Only src/platform/ and src/db/native.ts and native.web.ts may import device modules (ESLint).
const SecureStore = jest.requireMock<{
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
}>("expo-secure-store");

const OPTIONS = {
  keychainService: "svc",
  requireAuthentication: false,
  keychainAccessible: "when-unlocked-this-device-only",
};

beforeEach(() => {
  SecureStore.getItemAsync.mockReset();
  SecureStore.setItemAsync.mockReset();
  SecureStore.deleteItemAsync.mockReset();
});

describe("secret store (Android, expo-secure-store)", () => {
  it("is available", () => {
    expect(createSecretStore({ service: "svc" }).support).toBe("available");
  });

  it("reads with the service as keychainService, no authentication, this device only", async () => {
    SecureStore.getItemAsync.mockResolvedValue("value");
    await expect(createSecretStore({ service: "svc" }).getItem("k")).resolves.toBe(
      "value",
    );
    expect(SecureStore.getItemAsync).toHaveBeenCalledTimes(1);
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith("k", OPTIONS);
  });

  it("passes null through for a missing item", async () => {
    SecureStore.getItemAsync.mockResolvedValue(null);
    await expect(createSecretStore({ service: "svc" }).getItem("k")).resolves.toBeNull();
  });

  it("writes and deletes with the same options", async () => {
    SecureStore.setItemAsync.mockResolvedValue(undefined);
    SecureStore.deleteItemAsync.mockResolvedValue(undefined);
    const store = createSecretStore({ service: "svc" });
    await store.setItem("k", "v");
    await store.deleteItem("k");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("k", "v", OPTIONS);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("k", OPTIONS);
  });

  it("keeps two services apart", async () => {
    SecureStore.getItemAsync.mockResolvedValue(null);
    await createSecretStore({ service: "a" }).getItem("k");
    await createSecretStore({ service: "b" }).getItem("k");
    expect(SecureStore.getItemAsync.mock.calls.map(([, o]) => o.keychainService)).toEqual(
      ["a", "b"],
    );
  });

  it("passes a native rejection through unchanged", async () => {
    const error = new Error("keystore");
    SecureStore.getItemAsync.mockRejectedValue(error);
    await expect(createSecretStore({ service: "svc" }).getItem("k")).rejects.toBe(error);
  });
});

describe("secret store (web stub)", () => {
  const store = createWebSecretStore({ service: "svc" });

  it("is unavailable", () => {
    expect(store.support).toBe("unavailable");
  });

  it.each([
    ["getItem", () => store.getItem("k")],
    ["setItem", () => store.setItem("k", "v")],
    ["deleteItem", () => store.deleteItem("k")],
  ])("%s rejects with PlatformUnavailableError and never touches SecureStore", async (method, call) => {
    const error = await call().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlatformUnavailableError);
    expect(error).toMatchObject({
      name: "PlatformUnavailableError",
      capability: "secretStore",
      method,
      platform: "web",
      message: `secretStore.${method} is not available on web.`,
    });
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });
});
