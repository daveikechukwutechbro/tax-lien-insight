import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { config } from "../shared/config.js";
import { ConfigurationError, ValidationError } from "../shared/errors.js";

export interface EncryptedVoucherCode {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
  fingerprint: Buffer;
  last4: string;
}

function encryptionKey(): Buffer {
  const encoded = config.voucherEncryptionKey;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
    throw new ConfigurationError("Voucher encryption is not configured");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new ConfigurationError("Voucher encryption is not configured");
  return key;
}

export function encryptVoucherCode(code: string): EncryptedVoucherCode {
  const value = code.trim();
  if (value.length < 4 || value.length > 200) {
    throw new ValidationError("Voucher code must contain between 4 and 200 characters");
  }
  const key = encryptionKey();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const fingerprintKey = createHmac("sha256", key).update("voucher-code-fingerprint-v1").digest();
  const canonicalCode = value.replace(/[\s-]/g, "").toUpperCase();
  const fingerprint = createHmac("sha256", fingerprintKey).update(canonicalCode).digest();
  return {
    ciphertext,
    nonce,
    tag: cipher.getAuthTag(),
    fingerprint,
    last4: canonicalCode.slice(-4),
  };
}

export function decryptVoucherCode(input: {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
}): string {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), input.nonce);
  decipher.setAuthTag(input.tag);
  return Buffer.concat([decipher.update(input.ciphertext), decipher.final()]).toString("utf8");
}
