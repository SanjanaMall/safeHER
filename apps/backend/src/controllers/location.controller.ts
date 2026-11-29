import { Request, Response } from "express";
import { LiveLocationUpdate, LocationRequestEvent } from "@safeher/types";
import { findUserById } from "../services/userGuardianStore";
import {
  broadcastLocation,
  broadcastVolunteerAlert,
  getActiveSosAlertForUser,
  getLatestUserLocation,
  getSosLocationHistoryForUser,
  pendingRequests,
  recordSosLocationBreadcrumb,
  saveLatestUserLocation,
  sseClients,
} from "../services/sosLocationStore";

export const locationController = {
  // Update live location (called by user app periodically).
  // Records persistent location history ONLY while SOS remains triggered.
  updateLocation: async (req: Request, res: Response) => {
    const {
      userId = "user-1",
      userName,
      userPhone,
      latitude,
      longitude,
      accuracy,
      speed,
      heading,
      timestamp = new Date().toISOString(),
      isSharing = true,
      isEmergency = false,
      guardianId,
      guardianName,
      guardianPhone,
      address,
      batteryLevel,
    } = req.body;

    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return res.status(400).json({
        success: false,
        error: "Valid latitude and longitude numbers are required",
      });
    }

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before sharing live location.",
      });
    }
    const activeSos = await getActiveSosAlertForUser(userId);
    const sosActive = Boolean(activeSos) || Boolean(isEmergency);

    const update: LiveLocationUpdate = {
      userId,
      userName: userName || userRecord?.name || "SafeHer User",
      userPhone: userPhone || userRecord?.phoneNumber || "",
      latitude,
      longitude,
      accuracy,
      speed,
      heading,
      timestamp,
      isSharing: sosActive ? true : Boolean(isSharing),
      isEmergency: sosActive,
      guardianId,
      guardianName,
      guardianPhone,
      address,
      batteryLevel,
    };

    await saveLatestUserLocation(update);

    // Record location history ONLY while SOS remains triggered (auto-deleted after 1 month via TTL)
    let recordedToHistory = false;
    if (sosActive) {
      await recordSosLocationBreadcrumb({
        userId,
        alertId: activeSos?.alertId,
        latitude: update.latitude,
        longitude: update.longitude,
        accuracy: update.accuracy,
        speed: update.speed,
        heading: update.heading,
        address: update.address,
        createdAt: new Date(update.timestamp),
      });
      recordedToHistory = true;
    }

    // Push live update via SSE to listening guardians for this user
    broadcastLocation(userId, update);

    // Push live SOS movement to listening nearby volunteers
    if (sosActive) {
      broadcastVolunteerAlert({
        type: "SOS_LOCATION_UPDATED",
        userId,
        alertId: activeSos?.alertId,
        location: update,
      });
    }

    return res.json({
      success: true,
      message: "Location updated successfully",
      recordedToHistory,
      data: update,
    });
  },

  // Get current live location & SOS history (up to 1 month) for a specific user
  getLocation: async (req: Request, res: Response) => {
    const userId =
      (req.params.userId as string) || (req.query.userId as string) || "user-1";
    const location = await getLatestUserLocation(userId);
    const activeSos = await getActiveSosAlertForUser(userId);

    const history = await getSosLocationHistoryForUser({
      userId,
      userName: location?.userName,
      limit: 50,
    });

    if (!location) {
      return res.json({
        success: true,
        isSharing: false,
        hasActiveSos: Boolean(activeSos),
        message: "No active location available for this user",
        data: null,
        lastKnown: null,
        history,
      });
    }

    if (!location.isSharing && !activeSos) {
      return res.json({
        success: true,
        isSharing: false,
        hasActiveSos: false,
        message: "User has paused or disabled location sharing",
        data: null,
        lastKnown: location,
        history,
      });
    }

    return res.json({
      success: true,
      isSharing: true,
      hasActiveSos: Boolean(activeSos),
      data: {
        ...location,
        isEmergency: Boolean(activeSos) || Boolean(location.isEmergency),
      },
      lastKnown: location,
      history,
    });
  },

  // Get SOS location history (retained up to 1 month, auto-deleted afterwards)
  getHistory: async (req: Request, res: Response) => {
    const userId =
      (req.params.userId as string) || (req.query.userId as string) || "user-1";
    const alertId = req.query.alertId as string | undefined;
    const limit = Math.min(Number(req.query.limit) || 100, 500);

    const userRecord = await findUserById(userId);
    const history = await getSosLocationHistoryForUser({
      userId,
      alertId,
      limit,
      userName: userRecord?.name,
    });

    return res.json({
      success: true,
      userId,
      retentionDays: 30,
      count: history.length,
      history,
    });
  },

  // Toggle location sharing on/off
  toggleSharing: async (req: Request, res: Response) => {
    const { userId = "user-1", isSharing } = req.body;

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before sharing live location.",
      });
    }

    if (typeof isSharing !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "isSharing boolean flag is required",
      });
    }

    const current = await getLatestUserLocation(userId);
    if (current) {
      current.isSharing = isSharing;
      current.timestamp = new Date().toISOString();
      await saveLatestUserLocation(current);
      broadcastLocation(userId, current);
    } else {
      broadcastLocation(userId, { isSharing, userId });
    }

    return res.json({
      success: true,
      message: `Location sharing ${isSharing ? "enabled" : "disabled"}`,
      isSharing,
    });
  },

  // Guardian sends a location request ping to a specific user
  requestPing: (req: Request, res: Response) => {
    const {
      userId = "user-1",
      guardianName = "Guardian",
      guardianPhone = "",
    } = req.body;

    const requestEvent: LocationRequestEvent = {
      requestId: "req_" + Date.now(),
      guardianName,
      guardianPhone,
      timestamp: new Date().toISOString(),
      status: "pending",
    };

    pendingRequests.set(userId, requestEvent);

    broadcastLocation(userId, {
      type: "LOCATION_REQUESTED",
      payload: requestEvent,
    });

    return res.json({
      success: true,
      message: `Location request ping sent to user ${userId}`,
      data: requestEvent,
    });
  },

  // User accepts or declines guardian location request ping
  respondPing: async (req: Request, res: Response) => {
    const { userId = "user-1", accepted } = req.body;

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before responding to location requests.",
      });
    }

    const currentReq = pendingRequests.get(userId);
    if (currentReq) {
      currentReq.status = accepted ? "accepted" : "declined";
      pendingRequests.set(userId, currentReq);
    }

    broadcastLocation(userId, {
      type: accepted ? "LOCATION_REQUEST_ACCEPTED" : "LOCATION_REQUEST_DECLINED",
      payload: { userId, accepted, timestamp: new Date().toISOString() },
    });

    return res.json({
      success: true,
      message: `User ${accepted ? "accepted" : "declined"} location request`,
      accepted,
    });
  },

  // Get any pending request for user
  getPendingPing: (req: Request, res: Response) => {
    const userId =
      (req.params.userId as string) || (req.query.userId as string) || "user-1";
    const pending = pendingRequests.get(userId);

    return res.json({
      success: true,
      data: pending && pending.status === "pending" ? pending : null,
    });
  },

  // Real-time SSE stream scoped strictly to a specific userId
  streamLocation: async (req: Request, res: Response) => {
    const userId =
      (req.params.userId as string) || (req.query.userId as string) || "user-1";

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const [current, activeSos] = await Promise.all([
      getLatestUserLocation(userId),
      getActiveSosAlertForUser(userId),
    ]);
    if (current && (current.isSharing || activeSos)) {
      res.write(
        `data: ${JSON.stringify({
          ...current,
          isSharing: true,
          isEmergency: Boolean(activeSos) || Boolean(current.isEmergency),
        })}\n\n`
      );
    } else {
      res.write(`data: ${JSON.stringify({ isSharing: false, userId })}\n\n`);
    }

    const pending = pendingRequests.get(userId);
    if (pending && pending.status === "pending") {
      res.write(
        `data: ${JSON.stringify({ type: "LOCATION_REQUESTED", payload: pending })}\n\n`
      );
    }

    const clients = sseClients.get(userId) || [];
    clients.push(res);
    sseClients.set(userId, clients);

    const heartbeat = setInterval(() => {
      try {
        res.write(": heartbeat\n\n");
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(heartbeat);
      const remaining = (sseClients.get(userId) || []).filter((c) => c !== res);
      sseClients.set(userId, remaining);
    });
  },
};
