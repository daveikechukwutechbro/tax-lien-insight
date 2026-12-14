import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_ENV_KEYS = [
  "OBJECT_STORAGE_ENDPOINT",
  "OBJECT_STORAGE_REGION",
  "OBJECT_STORAGE_BUCKET",
  "OBJECT_STORAGE_ACCESS_KEY",
  "OBJECT_STORAGE_SECRET_KEY",
];

describe("object storage configuration", () => {
  beforeEach(() => {
    vi.stubEnv("ENVIRONMENT", "production");
    vi.stubEnv("OBJECT_STORAGE_REGION", "auto");
    for (const key of STORAGE_ENV_KEYS.filter((name) => name !== "OBJECT_STORAGE_REGION")) {
      vi.stubEnv(key, "");
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function loadStorage() {
    vi.resetModules();
    return import("../src/providers/storage/index.js");
  }

  it("fails closed in production when private storage is not configured", async () => {
    const { getStorageProvider } = await loadStorage();

    expect(() => getStorageProvider()).toThrow("Object storage is not fully configured");
  });

  it("rejects partial storage configuration instead of falling back to local files", async () => {
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "voucher-receipts");
    const { getStorageProvider } = await loadStorage();

    expect(() => getStorageProvider()).toThrow("Object storage is not fully configured");
  });

  it("rejects insecure or credential-bearing storage endpoints", async () => {
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "http://user:pass@storage.example");
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "voucher-receipts");
    vi.stubEnv("OBJECT_STORAGE_ACCESS_KEY", "access-key");
    vi.stubEnv("OBJECT_STORAGE_SECRET_KEY", "secret-key");
    const { getStorageProvider } = await loadStorage();

    expect(() => getStorageProvider()).toThrow("Object storage endpoint must be a clean HTTPS URL");
  });

  it("uses the S3-compatible provider when all required production settings are present", async () => {
    vi.stubEnv("OBJECT_STORAGE_ENDPOINT", "https://storage.example/");
    vi.stubEnv("OBJECT_STORAGE_BUCKET", "voucher-receipts");
    vi.stubEnv("OBJECT_STORAGE_ACCESS_KEY", "access-key");
    vi.stubEnv("OBJECT_STORAGE_SECRET_KEY", "secret-key");
    const { getStorageProvider } = await loadStorage();

    expect(getStorageProvider().name).toBe("s3");
  });
});
