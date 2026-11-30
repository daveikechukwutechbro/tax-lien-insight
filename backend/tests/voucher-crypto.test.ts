import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("voucher code encryption", () => {
  beforeEach(() => {
    vi.stubEnv("VOUCHER_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function loadCrypto() {
    vi.resetModules();
    return import("../src/vouchers/voucher-crypto.js");
  }

  it("encrypts codes and decrypts them only with the authentication tag", async () => {
    const { decryptVoucherCode, encryptVoucherCode } = await loadCrypto();
    const encrypted = encryptVoucherCode("ABCD-1234-EFGH");

    expect(encrypted.ciphertext.equals(Buffer.from("ABCD-1234-EFGH"))).toBe(false);
    expect(decryptVoucherCode(encrypted)).toBe("ABCD-1234-EFGH");
    expect(() => decryptVoucherCode({ ...encrypted, tag: Buffer.alloc(16) })).toThrow();
  });

  it("creates the same duplicate fingerprint for formatting variants", async () => {
    const { encryptVoucherCode } = await loadCrypto();
    const first = encryptVoucherCode("abcd-1234 efgh");
    const second = encryptVoucherCode("ABCD1234EFGH");

    expect(first.fingerprint).toEqual(second.fingerprint);
    expect(first.last4).toBe("EFGH");
  });

  it("rejects malformed or undersized encryption keys", async () => {
    vi.stubEnv("VOUCHER_ENCRYPTION_KEY", "not-a-base64-key");
    const { encryptVoucherCode } = await loadCrypto();

    expect(() => encryptVoucherCode("ABCD1234")).toThrow("Voucher encryption is not configured");
  });

  it("rejects voucher codes outside the accepted length", async () => {
    const { encryptVoucherCode } = await loadCrypto();

    expect(() => encryptVoucherCode("abc")).toThrow("Voucher code must contain between 4 and 200 characters");
  });
});
