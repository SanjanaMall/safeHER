import { Request, Response } from "express";
import { SosAlertModel, ONE_MONTH_MS } from "../models";
import { isDbConnected } from "../db/connection";
import { findUserById } from "../services/userGuardianStore";
import {
  broadcastVolunteerAlert,
  getActiveSosAlertForUser,
  getAllActiveSosAlerts,
  memorySosAlerts,
  MemorySosAlert,
  recordSosLocationBreadcrumb,
  volunteerSseClients,
} from "../services/sosLocationStore";
import {
  ackSos,
  buildEnrichedSosAlert,
  EnrichedSosAlert,
  finishSosForUser,
  findAlertById,
  startSos,
} from "../services/sosService";
import { listDeliveries } from "../services/deliveryStore";
import { canAccessUser, isGuardianOf } from "../middleware/auth";

export type { EnrichedSosAlert };

const CLIENT_ID_RE = /^[A-Za-z0-9_.:-]{6,64}$/;

function parseClientAlertId(raw: unknown): string | undefined {
  return typeof raw === "string" && CLIENT_ID_RE.test(raw) ? raw : undefined;
}

function parseClientTime(raw: unknown): Date | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return undefined;
  // ignore obviously wrong device clocks (more than a day off)
  return Math.abs(d.getTime() - Date.now()) < 24 * 60 * 60 * 1000 ? d : undefined;
}

async function listEnrichedActiveSosAlerts(
  volunteerCoords?: { latitude: number; longitude: number } | null
): Promise<EnrichedSosAlert[]> {
  const active = await getAllActiveSosAlerts();
  const enriched = await Promise.all(active.map((a) => buildEnrichedSosAlert(a, volunteerCoords)));
  enriched.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm !== null) {
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    } else if (a.distanceKm !== null) {
      return -1;
    } else if (b.distanceKm !== null) {
      return 1;
    }
    return new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime();
  });
  return enriched;
}

async function finishSos(req: Request, res: Response, targetStatus: "CANCELLED" | "RESOLVED") {
  const { userId = "user-1" } = req.body;
  await finishSosForUser(userId, targetStatus);
  return res.json({
    success: true,
    message:
      targetStatus === "CANCELLED"
        ? "SOS Alert cancelled successfully"
        : "SOS Alert resolved successfully",
    status: targetStatus,
  });
}

export const sosController = {
  // Trigger emergency SOS alert (userId is bound to the logged-in user by middleware)
  triggerSos: async (req: Request, res: Response) => {
    const { userId = "user-1", userName, userPhone, latitude, longitude, address } = req.body;

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before triggering SOS services.",
      });
    }

    const result = await startSos({
      userId,
      source: req.body.source === "SHAKE" ? "SHAKE" : "APP",
      userName: typeof userName === "string" ? userName : undefined,
      userPhone: typeof userPhone === "string" ? userPhone : undefined,
      latitude,
      longitude,
      address: typeof address === "string" ? address : undefined,
      clientAlertId: parseClientAlertId(req.body.clientAlertId),
      triggeredAtClient: parseClientTime(req.body.triggeredAtClient),
      prefetchedUser: userRecord,
    });

    return res.json({
      success: true,
      message: result.created
        ? "Emergency SOS Alert Activated"
        : "SOS is already active - alert updated",
      created: result.created,
      alertId: result.alert.alertId,
      alert: result.alert,
    });
  },

  // A guardian or volunteer confirms they have seen the alert
  ackSos: async (req: Request, res: Response) => {
    const alertId = req.body?.alertId;
    if (typeof alertId !== "string" || !alertId) {
      return res.status(400).json({ success: false, error: "alertId is required" });
    }
    if (!req.auth) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    const alert = await findAlertById(alertId);
    if (!alert) return res.status(404).json({ success: false, error: "Alert not found" });
    if (alert.status !== "ACTIVE") {
      return res.status(409).json({ success: false, error: "This alert is no longer active" });
    }

    const allowed =
      req.auth.role === "admin" ||
      req.auth.role === "volunteer" ||
      (await isGuardianOf(req.auth, alert.userId));
    if (!allowed) {
      return res.status(403).json({ success: false, error: "You cannot acknowledge this alert" });
    }

    const me = await findUserById(req.auth.userId);
    const result = await ackSos({
      alertId,
      byUserId: req.auth.userId,
      byName: me?.name || "Responder",
      byRole: req.auth.role,
    });
    if (!result) {
      return res.status(409).json({ success: false, error: "This alert is no longer active" });
    }

    return res.json({
      success: true,
      firstAck: result.firstAck,
      acknowledgedAt: result.alert.acknowledgedAt,
      acknowledgedBy: result.alert.acknowledgedBy,
    });
  },

  // Per-channel delivery status (for the user's screen)
  getDeliveryStatus: async (req: Request, res: Response) => {
    const alertId = String(req.params.alertId || "");
    const alert = await findAlertById(alertId);
    if (!alert) return res.status(404).json({ success: false, error: "Alert not found" });
    if (req.auth && !(await canAccessUser(req.auth, alert.userId))) {
      return res.status(403).json({ success: false, error: "You do not have access to this alert" });
    }

    const rows = await listDeliveries(alertId);
    const summary: Record<string, Record<string, Record<string, number>>> = {};
    for (const r of rows) {
      const byRole = (summary[r.recipientRole] ||= {});
      const byChannel = (byRole[r.channel] ||= {});
      byChannel[r.status] = (byChannel[r.status] || 0) + 1;
    }

    return res.json({
      success: true,
      alertId,
      source: alert.source || "APP",
      acknowledgedAt: alert.acknowledgedAt || null,
      acknowledgedBy: alert.acknowledgedBy || null,
      summary,
      deliveries: rows.map((r) => ({
        recipientName: r.recipientName || null,
        recipientRole: r.recipientRole,
        channel: r.channel,
        status: r.status,
        error: r.error || null,
        queuedAt: r.queuedAt,
        sentAt: r.sentAt || null,
        deliveredAt: r.deliveredAt || null,
        ackedAt: r.ackedAt || null,
      })),
    });
  },

  // Called when 15-second countdown finishes without cancellation
  dispatchHelpline: async (req: Request, res: Response) => {
    const { userId = "user-1", helplineNumber = "112", latitude, longitude, address } = req.body;

    const dispatchedAt = new Date();
    console.log(
      `[EMERGENCY HELPLINE ${helplineNumber} DISPATCHED] threshold reached for user ${userId} at ${dispatchedAt.toLocaleTimeString()}`
    );

    const activeAlert = await getActiveSosAlertForUser(userId);

    try {
      if (isDbConnected()) {
        await SosAlertModel.findOneAndUpdate(
          { userId, status: "ACTIVE" },
          {
            $set: {
              helplineDispatched: true,
              helplineDispatchedAt: dispatchedAt,
              helplineNumber,
            },
          },
          { sort: { createdAt: -1 } }
        );
      }
    } catch {
      // fallback
    }

    const list = memorySosAlerts.get(userId) || [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].status === "ACTIVE") {
        list[i].helplineDispatched = true;
        list[i].helplineDispatchedAt = dispatchedAt;
        list[i].helplineNumber = helplineNumber;
        break;
      }
    }

    if (typeof latitude === "number" && typeof longitude === "number") {
      await recordSosLocationBreadcrumb({
        userId,
        alertId: activeAlert?.alertId,
        latitude,
        longitude,
        address: address || `Emergency Helpline ${helplineNumber} Dispatch Point`,
        createdAt: dispatchedAt,
      });
    }

    if (activeAlert) {
      const updatedAlert: MemorySosAlert = {
        ...activeAlert,
        helplineDispatched: true,
        helplineDispatchedAt: dispatchedAt,
        helplineNumber,
      };
      const enriched = await buildEnrichedSosAlert(updatedAlert);
      broadcastVolunteerAlert({ type: "SOS_UPDATED", alert: enriched });
    }

    return res.json({
      success: true,
      message: `Emergency Helpline ${helplineNumber} dispatched successfully`,
      helplineDispatched: true,
      helplineNumber,
      dispatchedAt,
    });
  },

  cancelSos: async (req: Request, res: Response) => finishSos(req, res, "CANCELLED"),

  resolveSos: async (req: Request, res: Response) => finishSos(req, res, "RESOLVED"),

  getActiveSos: async (req: Request, res: Response) => {
    const userId = (req.params.userId as string) || "user-1";
    const active = await getActiveSosAlertForUser(userId);
    return res.json({ success: true, hasActiveSos: Boolean(active), alert: active });
  },

  getSosHistory: async (req: Request, res: Response) => {
    const userId = (req.params.userId as string) || "user-1";
    const thirtyDaysAgo = new Date(Date.now() - ONE_MONTH_MS);

    if (isDbConnected()) {
      try {
        const alerts = await SosAlertModel.find({
          userId,
          triggeredAt: { $gte: thirtyDaysAgo },
        })
          .sort({ triggeredAt: -1 })
          .limit(50)
          .lean();
        return res.json({ success: true, alerts });
      } catch {
        // fall through to memory
      }
    }

    const alerts = (memorySosAlerts.get(userId) || [])
      .filter((a) => new Date(a.triggeredAt).getTime() >= thirtyDaysAgo.getTime())
      .slice()
      .reverse();

    return res.json({ success: true, alerts });
  },

  getNearbyActiveSos: async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const volunteerCoords =
      Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null;

    const alerts = await listEnrichedActiveSosAlerts(volunteerCoords);
    return res.json({ success: true, count: alerts.length, alerts });
  },

  streamNearbySos: async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const volunteerCoords =
      Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const alerts = await listEnrichedActiveSosAlerts(volunteerCoords);
    res.write(`data: ${JSON.stringify({ type: "ACTIVE_ALERTS_SYNC", alerts })}\n\n`);

    volunteerSseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(": heartbeat\n\n");
      } catch {
        clearInterval(heartbeat);
        volunteerSseClients.delete(res);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(heartbeat);
      volunteerSseClients.delete(res);
    });
  },
};
