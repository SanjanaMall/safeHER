import { Request, Response } from "express";
import { LiveLocationUpdate } from "@safeher/types";
import { SosAlertModel, ONE_MONTH_MS } from "../models";
import { isDbConnected } from "../db/connection";
import { findUserById } from "../services/userGuardianStore";
import {
  broadcastLocation,
  broadcastVolunteerAlert,
  getActiveSosAlertForUser,
  getAllActiveSosAlerts,
  getLatestUserLocation,
  memorySosAlerts,
  MemorySosAlert,
  recordSosLocationBreadcrumb,
  saveLatestUserLocation,
  volunteerSseClients,
} from "../services/sosLocationStore";

function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export interface EnrichedSosAlert {
  alertId: string;
  userId: string;
  userName: string;
  userPhone: string;
  userAge: number | null;
  userOccupation: string;
  userAddress: string;
  status: "ACTIVE" | "CANCELLED" | "RESOLVED";
  triggeredAt: string;
  helplineDispatched: boolean;
  helplineDispatchedAt?: string;
  helplineNumber: string;
  location: LiveLocationUpdate | null;
  distanceKm: number | null;
}

async function buildEnrichedSosAlert(
  alert: MemorySosAlert,
  volunteerCoords?: { latitude: number; longitude: number } | null
): Promise<EnrichedSosAlert> {
  const [userRecord, latestLoc] = await Promise.all([
    findUserById(alert.userId),
    getLatestUserLocation(alert.userId),
  ]);

  const resolvedName = alert.userName || userRecord?.name || "SafeHer User";
  const resolvedPhone = alert.userPhone || userRecord?.phoneNumber || "";

  let location: LiveLocationUpdate | null = null;
  if (latestLoc) {
    location = {
      ...latestLoc,
      userName: latestLoc.userName || resolvedName,
      userPhone: latestLoc.userPhone || resolvedPhone,
      isSharing: true,
      isEmergency: true,
    };
  } else if (
    alert.initialLocation &&
    typeof alert.initialLocation.latitude === "number" &&
    typeof alert.initialLocation.longitude === "number"
  ) {
    location = {
      userId: alert.userId,
      userName: resolvedName,
      userPhone: resolvedPhone,
      latitude: alert.initialLocation.latitude,
      longitude: alert.initialLocation.longitude,
      address: alert.initialLocation.address,
      timestamp: new Date(alert.triggeredAt).toISOString(),
      isSharing: true,
      isEmergency: true,
    };
  }

  const distanceKm =
    volunteerCoords &&
    location &&
    typeof location.latitude === "number" &&
    typeof location.longitude === "number"
      ? calculateDistanceKm(
          volunteerCoords.latitude,
          volunteerCoords.longitude,
          location.latitude,
          location.longitude
        )
      : null;

  return {
    alertId: alert.alertId,
    userId: alert.userId,
    userName: resolvedName,
    userPhone: resolvedPhone,
    userAge: userRecord?.age ?? null,
    userOccupation: userRecord?.occupation || "",
    userAddress: userRecord?.address || "",
    status: alert.status,
    triggeredAt: new Date(alert.triggeredAt).toISOString(),
    helplineDispatched: Boolean(alert.helplineDispatched),
    ...(alert.helplineDispatchedAt
      ? { helplineDispatchedAt: new Date(alert.helplineDispatchedAt).toISOString() }
      : {}),
    helplineNumber: alert.helplineNumber || "112",
    location,
    distanceKm,
  };
}

async function listEnrichedActiveSosAlerts(
  volunteerCoords?: { latitude: number; longitude: number } | null
): Promise<EnrichedSosAlert[]> {
  const active = await getAllActiveSosAlerts();
  const enriched = await Promise.all(
    active.map((a) => buildEnrichedSosAlert(a, volunteerCoords))
  );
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

async function finishSos(
  req: Request,
  res: Response,
  targetStatus: "CANCELLED" | "RESOLVED"
) {
  const { userId = "user-1" } = req.body;
  const resolvedAt = new Date();

  console.log(
    `🛡️ [SOS ${targetStatus}] User ${userId} marked SOS as ${targetStatus} at ${resolvedAt.toLocaleTimeString()}`
  );

  try {
    if (isDbConnected()) {
      await SosAlertModel.updateMany(
        { userId, status: "ACTIVE" },
        { $set: { status: targetStatus, resolvedAt } }
      );
    }
  } catch {
    // fallback to memory
  }

  const list = memorySosAlerts.get(userId) || [];
  for (const item of list) {
    if (item.status === "ACTIVE") {
      item.status = targetStatus;
      item.resolvedAt = resolvedAt;
    }
  }
  memorySosAlerts.set(userId, list);

  const currentLoc = await getLatestUserLocation(userId);
  if (currentLoc) {
    currentLoc.isEmergency = false;
    currentLoc.timestamp = resolvedAt.toISOString();
    await saveLatestUserLocation(currentLoc);
    broadcastLocation(userId, currentLoc);
  }

  broadcastLocation(userId, {
    type: "SOS_ENDED",
    payload: { userId, status: targetStatus, resolvedAt: resolvedAt.toISOString() },
  });

  broadcastVolunteerAlert({
    type: "SOS_ENDED",
    payload: { userId, status: targetStatus, resolvedAt: resolvedAt.toISOString() },
  });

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
  // Trigger emergency SOS alert
  triggerSos: async (req: Request, res: Response) => {
    const {
      userId = "user-1",
      userName,
      userPhone,
      latitude,
      longitude,
      address,
    } = req.body;

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before triggering SOS services.",
      });
    }
    const resolvedName = userName || userRecord?.name || "SafeHer User";
    const resolvedPhone = userPhone || userRecord?.phoneNumber || "";

    const alertId = "sos_" + Date.now();
    const triggeredAt = new Date();
    const hasCoords =
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      !Number.isNaN(latitude) &&
      !Number.isNaN(longitude);

    const alertData: MemorySosAlert = {
      alertId,
      userId,
      userName: resolvedName,
      userPhone: resolvedPhone,
      status: "ACTIVE",
      triggeredAt,
      helplineDispatched: false,
      helplineNumber: "112",
      initialLocation: hasCoords ? { latitude, longitude, address } : undefined,
    };

    console.log(
      `🚨 [SOS TRIGGERED] User ${resolvedName} (${resolvedPhone}) [${userId}] triggered SOS at ${triggeredAt.toLocaleTimeString()}!`
    );

    try {
      if (isDbConnected()) {
        await SosAlertModel.create(alertData);
      }
    } catch (err: any) {
      console.warn("MongoDB SOS write error:", err.message);
    }

    const list = memorySosAlerts.get(userId) || [];
    list.push(alertData);
    memorySosAlerts.set(userId, list);

    if (hasCoords) {
      await recordSosLocationBreadcrumb({
        userId,
        alertId,
        latitude,
        longitude,
        address,
        createdAt: triggeredAt,
      });

      const prevLoc = await getLatestUserLocation(userId);
      const updatedLoc = {
        ...(prevLoc || {
          userId,
          userName: resolvedName,
          userPhone: resolvedPhone,
        }),
        userId,
        userName: resolvedName,
        userPhone: resolvedPhone,
        latitude,
        longitude,
        address,
        isSharing: true,
        isEmergency: true,
        timestamp: triggeredAt.toISOString(),
      };
      await saveLatestUserLocation(updatedLoc);
      broadcastLocation(userId, updatedLoc);
    } else {
      const existingLoc = await getLatestUserLocation(userId);
      if (existingLoc) {
        existingLoc.isSharing = true;
        existingLoc.isEmergency = true;
        existingLoc.timestamp = triggeredAt.toISOString();
        await saveLatestUserLocation(existingLoc);
        await recordSosLocationBreadcrumb({
          userId,
          alertId,
          latitude: existingLoc.latitude,
          longitude: existingLoc.longitude,
          accuracy: existingLoc.accuracy,
          speed: existingLoc.speed,
          heading: existingLoc.heading,
          address: existingLoc.address,
          createdAt: triggeredAt,
        });
        broadcastLocation(userId, existingLoc);
      }
    }

    broadcastLocation(userId, {
      type: "SOS_TRIGGERED",
      payload: alertData,
    });

    const enriched = await buildEnrichedSosAlert(alertData);
    broadcastVolunteerAlert({
      type: "SOS_TRIGGERED",
      alert: enriched,
    });

    return res.json({
      success: true,
      message: "Emergency SOS Alert Activated",
      alert: alertData,
    });
  },

  // Called when 15-second countdown finishes without cancellation
  dispatchHelpline: async (req: Request, res: Response) => {
    const {
      userId = "user-1",
      helplineNumber = "112",
      latitude,
      longitude,
      address,
    } = req.body;

    const dispatchedAt = new Date();
    console.log(
      `🚨 [EMERGENCY HELPLINE ${helplineNumber} DISPATCHED] 15-second threshold reached for user ${userId} at ${dispatchedAt.toLocaleTimeString()}!`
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
      broadcastVolunteerAlert({
        type: "SOS_UPDATED",
        alert: enriched,
      });
    }

    return res.json({
      success: true,
      message: `Emergency Helpline ${helplineNumber} dispatched successfully`,
      helplineDispatched: true,
      helplineNumber,
      dispatchedAt,
    });
  },

  // Cancel / false alarm SOS
  cancelSos: async (req: Request, res: Response) => {
    return finishSos(req, res, "CANCELLED");
  },

  // Resolve SOS safely
  resolveSos: async (req: Request, res: Response) => {
    return finishSos(req, res, "RESOLVED");
  },

  // Get active SOS status for a user
  getActiveSos: async (req: Request, res: Response) => {
    const userId = (req.params.userId as string) || "user-1";
    const active = await getActiveSosAlertForUser(userId);

    return res.json({
      success: true,
      hasActiveSos: Boolean(active),
      alert: active,
    });
  },

  // Get past 1-month SOS alerts for a user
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
        return res.json({
          success: true,
          alerts,
        });
      } catch {
        // fall through to memory
      }
    }

    const alerts = (memorySosAlerts.get(userId) || [])
      .filter((a) => new Date(a.triggeredAt).getTime() >= thirtyDaysAgo.getTime())
      .slice()
      .reverse();

    return res.json({
      success: true,
      alerts,
    });
  },

  // Get all active SOS alerts with live location & user details for nearby volunteers
  getNearbyActiveSos: async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const volunteerCoords =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? { latitude: lat, longitude: lng }
        : null;

    const alerts = await listEnrichedActiveSosAlerts(volunteerCoords);

    return res.json({
      success: true,
      count: alerts.length,
      alerts,
    });
  },

  // Real-time SSE stream of nearby active SOS alerts & live coordinates for volunteers
  streamNearbySos: async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const volunteerCoords =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? { latitude: lat, longitude: lng }
        : null;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const alerts = await listEnrichedActiveSosAlerts(volunteerCoords);
    res.write(
      `data: ${JSON.stringify({ type: "ACTIVE_ALERTS_SYNC", alerts })}\n\n`
    );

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
