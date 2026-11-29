import crypto from "node:crypto";
import { config } from "../config";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

function key(): Buffer {
  const k = Buffer.from(config.sms.encKey, "base64");
  if (k.length !== 32) {
    throw new Error("SMS_ENC_KEY must be 32 random bytes, base64-encoded");
  }
  return k;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, enc].map((b) => b.toString("base64")).join(".");
}

export function decryptSecret(payload: string): string {
  const [iv, tag, enc] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

export function randomSecretHex(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function randomShortId(len = 8): string {
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}
