import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config";
import { allow } from "../services/rateLimiter";

/** Shared-secret check for the SMS gateway webhook and the metrics endpoint. */
export function gatewayAuth(req: Request, res: Response, next: NextFunction): void {
  const expected = config.sms.gatewayToken;
  if (!expected) {
    res.status(503).json({ success: false, error: "gateway not configured" });
    return;
  }
  const queryToken = typeof req.query?.token === "string" ? req.query.token : "";
  const provided =
    req.get("x-gateway-token") ||
    (req.get("authorization") || "").replace(/^Bearer\s+/i, "") ||
    queryToken;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ success: false, error: "unauthorized" });
    return;
  }
  next();
}

/** Coarse per-IP limit in front of the webhook. */
export function ipLimit(limit = 120, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!allow(`ip:${req.ip}`, limit, windowMs)) {
      res.status(429).json({ success: false, error: "too many requests" });
      return;
    }
    next();
  };
}
