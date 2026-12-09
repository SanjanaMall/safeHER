import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

export const PREFIX = "SH1";
export const MAC_LENGTH = 8;
export const MAX_SMS_LENGTH = 160;

export type SosPayload = {
  shortId: string;
  lat: number;
  lng: number;
  minute: number;
  counter: number;
};

export type DecodedSos = SosPayload & {
  mac: string;
  signedPart: string;
};

const SHORT_ID_RE = /^[0-9a-z]{4,12}$/;
const MAC_RE = /^[0-9a-f]{8}$/;
const COORD_RE = /^-?\d{1,3}(\.\d{1,6})?$/;
const INT_RE = /^\d{1,12}$/;

export function currentMinute(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 60000);
}

export function sign(signedPart: string, secretHex: string): string {
  const mac = hmac(sha256, hexToBytes(secretHex), utf8ToBytes(signedPart));
  return bytesToHex(mac).slice(0, MAC_LENGTH);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function verify(signedPart: string, mac: string, secretHex: string): boolean {
  return constantTimeEqual(sign(signedPart, secretHex), mac.toLowerCase());
}

function buildSignedPart(p: SosPayload): string {
  if (!SHORT_ID_RE.test(p.shortId)) throw new Error("invalid shortId");
  if (!(p.lat >= -90 && p.lat <= 90)) throw new Error("invalid latitude");
  if (!(p.lng >= -180 && p.lng <= 180)) throw new Error("invalid longitude");
  if (!Number.isInteger(p.minute) || p.minute < 0) throw new Error("invalid minute");
  if (!Number.isInteger(p.counter) || p.counter < 0) throw new Error("invalid counter");
  return [
    PREFIX,
    p.shortId,
    `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`,
    p.minute,
    p.counter,
  ].join("|");
}

export function encode(p: SosPayload, secretHex: string): string {
  const signedPart = buildSignedPart(p);
  const body = `${signedPart}|${sign(signedPart, secretHex)}`;
  if (body.length > MAX_SMS_LENGTH) throw new Error("message too long for one SMS");
  return body;
}

export function decode(body: string): DecodedSos | null {
  if (typeof body !== "string") return null;
  const parts = body.trim().split("|");
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;

  const [, shortId, coords, minuteStr, counterStr, macRaw] = parts;
  const mac = macRaw.toLowerCase();
  if (!SHORT_ID_RE.test(shortId) || !MAC_RE.test(mac)) return null;
  if (!INT_RE.test(minuteStr) || !INT_RE.test(counterStr)) return null;

  const c = coords.split(",");
  if (c.length !== 2 || !COORD_RE.test(c[0]) || !COORD_RE.test(c[1])) return null;
  const lat = Number(c[0]);
  const lng = Number(c[1]);
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return {
    shortId,
    lat,
    lng,
    minute: Number(minuteStr),
    counter: Number(counterStr),
    mac,
    signedPart: parts.slice(0, 5).join("|"),
  };
}
