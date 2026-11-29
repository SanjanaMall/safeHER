import crypto from "crypto";
import { Request } from "express";
import { config } from "../config";

export interface AuthTokenPayload {
  userId: string;
  role: string;
  phoneNormalized: string;
  iat: number;
  exp: number;
}

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function base64UrlEncode(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function sign(data: string): string {
  return crypto
    .createHmac("sha256", config.authSecret)
    .update(data)
    .digest("base64url");
}

export function createAuthToken(payload: {
  userId: string;
  role: string;
  phoneNormalized: string;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const body: AuthTokenPayload = {
    ...payload,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const bodyB64 = base64UrlEncode(JSON.stringify(body));
  const signature = sign(`${headerB64}.${bodyB64}`);
  return `${headerB64}.${bodyB64}.${signature}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, signature] = parts;
    const expectedSig = sign(`${headerB64}.${bodyB64}`);
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(bodyB64)) as AuthTokenPayload;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function getTokenPayloadFromRequest(req: Request): AuthTokenPayload | null {
  const authHeader = req.headers?.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return verifyAuthToken(token);
}
