import * as biometricsDevice from "@/platform/biometrics.device";
import * as biometricsWeb from "@/platform/biometrics.device.web";
import * as cameraDevice from "@/platform/camera.device";
import * as cameraWeb from "@/platform/camera.device.web";
import * as cryptoDevice from "@/platform/crypto.device";
import * as cryptoWeb from "@/platform/crypto.device.web";
import {
  NotImplementedError,
  PlatformUnavailableError,
  type Capability,
} from "@/platform/common";
import * as filesDevice from "@/platform/files.device";
import * as filesWeb from "@/platform/files.device.web";
import * as locationDevice from "@/platform/location.device";
import * as locationWeb from "@/platform/location.device.web";
import * as secretDevice from "@/platform/secret-store.device";
import * as secretWeb from "@/platform/secret-store.device.web";

jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked-this-device-only",
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-local-authentication", () => ({ SecurityLevel: {} }));
jest.mock("expo-crypto", () => ({ getRandomBytesAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  File: jest.fn(),
  Directory: jest.fn(),
  Paths: {},
}));

type AnyCapability = Capability & Record<string, unknown>;

function methods(capability: AnyCapability): string[] {
  return Object.keys(capability)
    .filter((k) => typeof capability[k] === "function")
    .sort();
}

const notYetBuilt: [string, AnyCapability, AnyCapability][] = [
  ["location", locationDevice.location as never, locationWeb.location as never],
  ["camera", cameraDevice.camera as never, cameraWeb.camera as never],
];

describe.each(notYetBuilt)("%s (not implemented yet)", (name, device, web) => {
  it("reports not-implemented on the device and unavailable on web", () => {
    expect(device.support).toBe("not-implemented");
    expect(web.support).toBe("unavailable");
  });

  it("has the same methods on device and web", () => {
    expect(methods(device).length).toBeGreaterThan(0);
    expect(methods(web)).toEqual(methods(device));
  });

  it("every device method rejects with NotImplementedError naming the capability and method", async () => {
    for (const method of methods(device)) {
      const call = device[method] as (...args: unknown[]) => Promise<unknown>;
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotImplementedError);
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({
        name: "NotImplementedError",
        capability: name,
        method,
        message: `${name}.${method} is not implemented yet.`,
      });
    }
  });

  it("every web method rejects with PlatformUnavailableError, not NotImplementedError", async () => {
    for (const method of methods(web)) {
      const call = web[method] as (...args: unknown[]) => Promise<unknown>;
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PlatformUnavailableError);
      expect(error).not.toBeInstanceOf(NotImplementedError);
      expect(error).toMatchObject({ capability: name, method, platform: "web" });
    }
  });

  it("returns a rejected promise instead of throwing synchronously", () => {
    for (const capability of [device, web]) {
      for (const method of methods(capability)) {
        const result = (capability[method] as () => Promise<unknown>)();
        expect(result).toBeInstanceOf(Promise);
        result.catch(() => {});
      }
    }
  });
});

describe("device and web implementations export the same names", () => {
  it.each([
    ["secret-store", secretDevice, secretWeb],
    ["files", filesDevice, filesWeb],
    ["biometrics", biometricsDevice, biometricsWeb],
    ["location", locationDevice, locationWeb],
    ["camera", cameraDevice, cameraWeb],
    ["crypto", cryptoDevice, cryptoWeb],
  ])("%s", (_name, device, web) => {
    // TEMP_FOLDER is an Android detail (the cache subfolder), not part of the interface.
    const names = (m: object) => Object.keys(m).filter((k) => k !== "TEMP_FOLDER").sort();
    expect(names(web)).toEqual(names(device));
  });

  it("files has the same methods on device and web", () => {
    expect(methods(filesWeb.files as never)).toEqual(methods(filesDevice.files as never));
  });

  it.each([
    ["biometrics", biometricsDevice.biometrics, biometricsWeb.biometrics],
    ["crypto", cryptoDevice.deviceCrypto, cryptoWeb.deviceCrypto],
  ])("%s (built) has the same methods and is unavailable on web", (_name, device, web) => {
    expect(device.support).toBe("available");
    expect(web.support).toBe("unavailable");
    expect(methods(web as never)).toEqual(methods(device as never));
  });

  it("secret store has the same methods on device and web", () => {
    const device = secretDevice.createSecretStore({ service: "s" });
    const web = secretWeb.createSecretStore({ service: "s" });
    expect(methods(web as never)).toEqual(methods(device as never));
  });
});

describe("@/platform index", () => {
  it("exports the device implementations and the errors", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const platform = require("@/platform");
    expect(platform.files).toBe(filesDevice.files);
    expect(platform.biometrics).toBe(biometricsDevice.biometrics);
    expect(platform.location).toBe(locationDevice.location);
    expect(platform.camera).toBe(cameraDevice.camera);
    expect(platform.deviceCrypto).toBe(cryptoDevice.deviceCrypto);
    expect(platform.createSecretStore).toBe(secretDevice.createSecretStore);
    expect(platform.NotImplementedError).toBe(NotImplementedError);
    expect(platform.PlatformUnavailableError).toBe(PlatformUnavailableError);
  });
});
