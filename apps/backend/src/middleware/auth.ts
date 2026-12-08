import type { NextFunction, Request, Response } from "express";
import { config } from "../config";
import {
  AuthTokenPayload,
  getTokenPayloadFromRequest,
  verifyAuthToken,
} from "../utils/authToken";
import { phonesMatch } from "../utils/phone";
import { getUserGuardians } from "../services/userGuardianStore";
import { getActiveSosAlertForUser } from "../services/sosLocationStore";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthTokenPayload;
    }
  }
}

function readToken(req: Request, allowQueryToken: boolean): AuthTokenPayload | null {
  const fromHeader = getTokenPayloadFromRequest(req);
  if (fromHeader) return fromHeader;
  // EventSource cannot set headers, so streams may pass ?token=
  if (allowQueryToken && typeof req.query?.token === "string") {
    return verifyAuthToken(req.query.token);
  }
  return null;
}

/** Requires a valid Bearer token (or ?token= for streams). Set AUTH_ENFORCE=false to bypass in local debugging. */
export function requireAuth(options: { allowQueryToken?: boolean } = {}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const payload = readToken(req, Boolean(options.allowQueryToken));
    if (payload) req.auth = payload;

    if (!config.authEnforce) {
      next();
      return;
    }
    if (!payload) {
      res.status(401).json({ success: false, error: "Authentication required" });
      return;
    }
    next();
  };
}

/** Forces body.userId to the logged-in user, so a client cannot act as someone else. */
export function bindSelf(req: Request, _res: Response, next: NextFunction): void {
  if (config.authEnforce && req.auth) {
    req.body = { ...(req.body || {}), userId: req.auth.userId };
  }
  next();
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!config.authEnforce) {
      next();
      return;
    }
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ success: false, error: "You do not have access to this resource" });
      return;
    }
    next();
  };
}

export async function isGuardianOf(auth: AuthTokenPayload, wardUserId: string): Promise<boolean> {
  const contacts = await getUserGuardians(wardUserId);
  return contacts.some((g) => phonesMatch(g.phoneNormalized || g.phone, auth.phoneNormalized));
}

/**
 * Can this person see this user's location / SOS data?
 * Self, admin, a guardian listed on the user's profile, or a volunteer while an SOS is active.
 */
export async function canAccessUser(
  auth: AuthTokenPayload,
  targetUserId: string
): Promise<boolean> {
  if (auth.userId === targetUserId) return true;
  if (auth.role === "admin") return true;
  if (await isGuardianOf(auth, targetUserId)) return true;
  if (auth.role === "volunteer") {
    const active = await getActiveSosAlertForUser(targetUserId);
    if (active) return true;
  }
  return false;
}

/** Applies to routes with :userId (param or ?userId=). Falls back to the caller's own id. */
export async function requireUserAccess(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!config.authEnforce) {
    next();
    return;
  }
  if (!req.auth) {
    res.status(401).json({ success: false, error: "Authentication required" });
    return;
  }
  const requested =
    (req.params?.userId as string | undefined) ||
    (typeof req.query?.userId === "string" ? req.query.userId : undefined);
  const target = requested || req.auth.userId;
  if (!requested) {
    (req.params as Record<string, string>).userId = target;
  }
  if (!(await canAccessUser(req.auth, target))) {
    res.status(403).json({ success: false, error: "You do not have access to this user" });
    return;
  }
  next();
}

/** For guardian-initiated actions on a ward (body.userId = the ward). */
export async function requireGuardianOfBodyUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!config.authEnforce) {
    next();
    return;
  }
  const ward = req.body?.userId;
  if (!req.auth || typeof ward !== "string" || !ward) {
    res.status(400).json({ success: false, error: "userId is required" });
    return;
  }
  if (req.auth.role === "admin" || (await isGuardianOf(req.auth, ward))) {
    next();
    return;
  }
  res.status(403).json({ success: false, error: "You are not a guardian of this user" });
}
