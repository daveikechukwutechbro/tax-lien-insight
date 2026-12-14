import { getPool } from "../../db/pool.js";
import { config } from "../../shared/config.js";
import { ConfigurationError } from "../../shared/errors.js";
import { randomUUID } from "node:crypto";
import { createHash, createHmac } from "node:crypto";
import { writeFile, mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "../../shared/logger.js";

export interface StorageProvider {
  readonly name: string;
  putObject(key: string, body: Buffer, mimeType: string): Promise<{ key: string }>;
  getSignedUrl(key: string, expiresSeconds: number): Promise<string>;
  deleteObject(key: string): Promise<void>;
}

class LocalStorageProvider implements StorageProvider {
  readonly name = "local-dev";
  private root = join(process.cwd(), ".storage");
  async putObject(key: string, body: Buffer, _mime: string) {
    await mkdir(join(this.root, ...key.split("/").slice(0, -1)), { recursive: true });
    await writeFile(join(this.root, key), body);
    return { key };
  }
  async getSignedUrl(key: string) {
    // Local dev: direct file path is not a real signed URL; flagged dev-only.
    return `local://${key}`;
  }
  async deleteObject(key: string) {
    await unlink(join(this.root, key)).catch(() => {});
  }
}

// S3-compatible scaffold. Enabled only when OBJECT_STORAGE_* are present.
class S3StorageProvider implements StorageProvider {
  readonly name = "s3";
  constructor(
    private endpoint: string,
    private bucket: string,
    private accessKey: string,
    private secretKey: string,
  ) {}
  async putObject(key: string, body: Buffer, mimeType: string) {
    const url = this.objectUrl(key);
    const date = new Date();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = createHash("sha256").update(body).digest("hex");
    const headers = {
      "content-type": mimeType,
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    const authorization = this.authorization("PUT", url, headers, payloadHash, dateStamp, amzDate);
    const res = await fetch(url, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        Authorization: authorization,
      },
      body,
    });
    if (!res.ok) throw new ConfigurationError("Object storage put failed");
    return { key };
  }
  async getSignedUrl(key: string, expiresSeconds: number) {
    const url = this.objectUrl(key);
    const date = new Date();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const scope = `${dateStamp}/${config.objectStorageRegion}/s3/aws4_request`;
    const params: Record<string, string> = {
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.accessKey}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(Math.min(Math.max(Math.floor(expiresSeconds), 1), 604800)),
      "X-Amz-SignedHeaders": "host",
    };
    const canonicalQuery = this.canonicalQuery(params);
    const canonicalRequest = `GET\n${url.pathname}\n${canonicalQuery}\nhost:${url.host}\n\nhost\nUNSIGNED-PAYLOAD`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${this.hash(canonicalRequest)}`;
    const signature = this.sign(stringToSign, dateStamp);
    return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }
  async deleteObject(key: string) {
    const url = this.objectUrl(key);
    const date = new Date();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = createHash("sha256").update("").digest("hex");
    const headers = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    const authorization = this.authorization("DELETE", url, headers, payloadHash, dateStamp, amzDate);
    const res = await fetch(url, {
      method: "DELETE",
      headers: {
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        Authorization: authorization,
      },
    });
    if (!res.ok) throw new ConfigurationError("Object storage delete failed");
  }

  private objectUrl(key: string): URL {
    const endpoint = new URL(this.endpoint);
    const prefix = endpoint.pathname.split("/").filter(Boolean);
    const path = [...prefix, this.bucket, ...key.split("/")]
      .map((part) => this.awsEncode(decodeURIComponent(part)))
      .join("/");
    endpoint.pathname = `/${path}`;
    endpoint.search = "";
    endpoint.hash = "";
    return endpoint;
  }

  private authorization(
    method: string,
    url: URL,
    headers: Record<string, string>,
    payloadHash: string,
    dateStamp: string,
    amzDate: string,
  ): string {
    const signedHeaders = Object.keys(headers).sort().join(";");
    const canonicalHeaders = Object.keys(headers)
      .sort()
      .map((name) => `${name}:${headers[name].trim().replace(/\s+/g, " ")}`)
      .join("\n");
    const canonicalRequest = `${method}\n${url.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
    const scope = `${dateStamp}/${config.objectStorageRegion}/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${this.hash(canonicalRequest)}`;
    const signature = this.sign(stringToSign, dateStamp);
    return `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  }

  private canonicalQuery(params: Record<string, string>): string {
    return Object.entries(params)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${this.awsEncode(key)}=${this.awsEncode(value)}`)
      .join("&");
  }

  private awsEncode(value: string): string {
    return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
      `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  }

  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  private sign(value: string, dateStamp: string): string {
    const hmac = (key: Buffer | string, data: string) =>
      createHmac("sha256", key).update(data).digest();
    const dateKey = hmac(`AWS4${this.secretKey}`, dateStamp);
    const regionKey = hmac(dateKey, config.objectStorageRegion);
    const serviceKey = hmac(regionKey, "s3");
    const signingKey = hmac(serviceKey, "aws4_request");
    return createHmac("sha256", signingKey).update(value).digest("hex");
  }
}

let provider: StorageProvider | null = null;
export function getStorageProvider(): StorageProvider {
  if (provider) return provider;
  const storageSettings = [
    config.objectStorageBucket,
    config.objectStorageAccessKey,
    config.objectStorageSecretKey,
    config.objectStorageEndpoint,
  ];
  const hasAnyStorageSetting = storageSettings.some(Boolean);
  const storageConfigured = storageSettings.every(Boolean);

  if (storageConfigured) {
    let endpoint: URL;
    try {
      endpoint = new URL(config.objectStorageEndpoint);
    } catch {
      throw new ConfigurationError("Object storage endpoint is invalid");
    }
    if (
      endpoint.protocol !== "https:" ||
      !endpoint.hostname ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new ConfigurationError("Object storage endpoint must be a clean HTTPS URL");
    }
    provider = new S3StorageProvider(
      endpoint.toString().replace(/\/$/, ""),
      config.objectStorageBucket,
      config.objectStorageAccessKey,
      config.objectStorageSecretKey,
    );
  } else if (config.isProduction || hasAnyStorageSetting) {
    throw new ConfigurationError("Object storage is not fully configured");
  } else {
    provider = new LocalStorageProvider();
    logger.warn("Object storage NOT_CONFIGURED — using local-dev storage (NOT for production)", {
      provider: "local-dev",
    });
  }
  return provider;
}

export async function storeDocument(opts: {
  ownerId: string | null;
  resourceType: string;
  resourceId: string | null;
  accessScope: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  body: Buffer;
}): Promise<string> {
  const storageKey = `${opts.resourceType}/${opts.resourceId ?? randomUUID()}/${randomUUID()}`;
  await getStorageProvider().putObject(storageKey, opts.body, opts.mimeType);
  const { rows } = await getPool().query<{ id: string }>(
    `INSERT INTO documents (owner_id, resource_type, resource_id, access_scope, mime_type, size_bytes, checksum, storage_key, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active') RETURNING id`,
    [
      opts.ownerId,
      opts.resourceType,
      opts.resourceId,
      opts.accessScope,
      opts.mimeType,
      opts.sizeBytes,
      opts.checksum,
      storageKey,
    ],
  );
  return rows[0].id;
}
