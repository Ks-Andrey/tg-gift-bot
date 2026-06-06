import crypto from "node:crypto";
import { config } from "../config";

// AES-256-GCM. Формат хранения: base64(iv[12] | tag[16] | ciphertext).
const IV_LEN = 12;
const TAG_LEN = 16;

function getKey(): Buffer {
  if (!config.encryptionKey) throw new Error("SESSION_ENCRYPTION_KEY не задан");
  // Производим стабильный 32-байтный ключ из секрета.
  return crypto.createHash("sha256").update(config.encryptionKey).digest();
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decrypt(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}
