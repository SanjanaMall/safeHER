import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config";

export function gatewayAuth(req: Request, res: Response, next: NextFunction): void {
  const expected = config.sms.gatewayToken;
  if (!expected) {
    res.status(503).json({ error: "gateway not configured" });
    return;
  }
  const queryToken = typeof req.query.token === "string" ? req.query.token : "";
  const provided =
    req.get("x-gateway-token") ||
    (req.get("authorization") || "").replace(/^Bearer\s+/i, "") ||
    queryToken;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}
