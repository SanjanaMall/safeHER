import type { Request, Response } from "express";
import { config } from "../config";
import {
  getPushSubsForUsers,
  removePushSub,
  savePushSub,
} from "../services/pushStore";
import { isWebPushConfigured, sendWebPush } from "../services/webPushService";
import { sendExpoPush } from "../services/expoPushService";
import { getDelivery, updateDelivery } from "../services/deliveryStore";
import { verifyReceiptToken } from "../services/secretCrypto";
import { recordAlertEvent } from "../services/alertEvents";

function callerId(req: Request): string | undefined {
  return req.auth?.userId || (!config.authEnforce ? req.body?.userId : undefined);
}

export const pushController = {
  vapidPublicKey: (_req: Request, res: Response) => {
    res.json({
      success: true,
      configured: isWebPushConfigured(),
      publicKey: config.push.vapidPublicKey || null,
    });
  },

  webSubscribe: async (req: Request, res: Response) => {
    const userId = callerId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const sub = req.body?.subscription;
    if (
      !sub ||
      typeof sub.endpoint !== "string" ||
      !/^https:\/\//.test(sub.endpoint) ||
      typeof sub.keys?.p256dh !== "string" ||
      typeof sub.keys?.auth !== "string"
    ) {
      return res.status(400).json({ success: false, error: "A valid push subscription is required" });
    }

    await savePushSub({
      key: sub.endpoint,
      userId,
      kind: "webpush",
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      userAgent: String(req.headers["user-agent"] || "").slice(0, 200),
    });
    return res.status(201).json({ success: true, message: "Push notifications enabled" });
  },

  expoRegister: async (req: Request, res: Response) => {
    const userId = callerId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const token = req.body?.token;
    if (typeof token !== "string" || !/^Expo(nent)?PushToken\[.+\]$/.test(token)) {
      return res.status(400).json({ success: false, error: "A valid Expo push token is required" });
    }
    await savePushSub({ key: token, userId, kind: "expo", token });
    return res.status(201).json({ success: true, message: "Push notifications enabled" });
  },

  unsubscribe: async (req: Request, res: Response) => {
    const userId = callerId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const key = req.body?.endpoint || req.body?.token;
    if (typeof key !== "string" || !key) {
      return res.status(400).json({ success: false, error: "endpoint or token is required" });
    }
    const mine = await getPushSubsForUsers([userId]);
    if (mine.some((s) => s.key === key)) await removePushSub(key);
    return res.json({ success: true });
  },

  // The service worker calls this (no login) when a push arrives, proving real delivery.
  receipt: async (req: Request, res: Response) => {
    const { deliveryId, receiptToken } = req.body || {};
    if (typeof deliveryId !== "string" || typeof receiptToken !== "string") {
      return res.status(400).json({ success: false, error: "deliveryId and receiptToken are required" });
    }
    if (!verifyReceiptToken(deliveryId, receiptToken)) {
      return res.status(403).json({ success: false, error: "invalid receipt" });
    }
    const delivery = await getDelivery(deliveryId);
    if (!delivery) return res.status(404).json({ success: false, error: "unknown delivery" });

    if (!delivery.deliveredAt) {
      const deliveredAt = new Date();
      await updateDelivery(deliveryId, {
        status: delivery.status === "ACKED" ? "ACKED" : "DELIVERED",
        deliveredAt,
      });
      void recordAlertEvent(delivery.alertId, "PUSH_RECEIPT", {
        deliveryId,
        channel: delivery.channel,
        role: delivery.recipientRole,
      });
    }
    return res.json({ success: true });
  },

  // Sends a harmless test notification to the caller's own devices.
  sendTest: async (req: Request, res: Response) => {
    const userId = callerId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const subs = await getPushSubsForUsers([userId]);
    if (subs.length === 0) {
      return res.status(404).json({ success: false, error: "No notification subscription found for this device" });
    }
    const payload = {
      type: "TEST",
      title: "SafeHer notifications are on",
      body: "You will be alerted here when someone you protect triggers an SOS.",
      url: req.auth?.role === "volunteer" ? "/volunteer" : "/guardian",
    };
    const results = await Promise.all(
      subs.map(async (s) =>
        s.kind === "webpush"
          ? sendWebPush(s, payload)
          : sendExpoPush(s, { title: payload.title, body: payload.body, data: payload })
      )
    );
    for (let i = 0; i < subs.length; i++) {
      if ((results[i] as { gone?: boolean }).gone) await removePushSub(subs[i].key);
    }
    const sent = results.filter((r) => r.ok).length;
    return res.json({ success: sent > 0, sent, total: subs.length, errors: results.filter((r) => !r.ok).map((r) => r.error) });
  },
};
