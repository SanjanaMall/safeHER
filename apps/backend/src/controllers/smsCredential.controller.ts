import type { Request, Response } from "express";
import { config } from "../config";
import { findUserById } from "../services/userGuardianStore";
import { provisionCredential } from "../services/smsCredentialStore";
import { listInbound } from "../services/smsInboundStore";

export const smsCredentialController = {
  // The app calls this after login and stores the secret in secure storage.
  // The raw secret is returned only once; calling again rotates it.
  provision: async (req: Request, res: Response) => {
    const userId = req.auth?.userId || (!config.authEnforce ? req.body?.userId : undefined);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const user = await findUserById(userId);
    if (!user || user.role !== "user") {
      return res
        .status(403)
        .json({ success: false, error: "Offline SMS SOS is available to user accounts only" });
    }

    const cred = await provisionCredential(userId);
    return res.status(201).json({
      success: true,
      prefix: "SH1",
      smsId: cred.smsId,
      secret: cred.secret,
      keyVersion: cred.keyVersion,
      gatewayNumber: config.smsProvider.gatewayNumber || null,
      note: "Store the secret in secure storage. It is not shown again.",
    });
  },

  // Recent inbound SMS results (gateway token required)
  recentInbound: async (_req: Request, res: Response) => {
    const rows = await listInbound(20);
    return res.json({ success: true, count: rows.length, inbound: rows });
  },
};
