import { Response } from "express";
import { LiveLocationUpdate, LocationRequestEvent } from "@safeher/types";
import {
  LocationHistoryModel,
  SosAlertModel,
  UserModel,
  ONE_MONTH_MS,
} from "../models";
import { isDbConnected } from "../db/connection";

export interface MemorySosAlert {
  alertId: string;
  userId: string;
  userName: string;
  userPhone: string;
  status: "ACTIVE" | "CANCELLED" | "RESOLVED";
  triggeredAt: Date;
  resolvedAt?: Date;
  helplineDispatched: boolean;
  helplineDispatchedAt?: Date;
  helplineNumber: string;
  source?: "APP" | "SMS" | "SHAKE";
  clientAlertId?: string;
  triggeredAtClient?: Date;
  serverReceivedAt?: Date;
  acknowledgedAt?: Date;
  acknowledgedBy?: string;
  initialLocation?: {
    latitude?: number;
    longitude?: number;
    address?: string;
  };
}

export interface LocationHistoryPoint {
  userId: string;
  alertId?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  address?: string;
  isEmergency: boolean;
  timestamp: string;
}

export const activeLocations = new Map<string, LiveLocationUpdate>();
export const memorySosAlerts = new Map<string, MemorySosAlert[]>();
export const memorySosLocationHistory = new Map<string, LocationHistoryPoint[]>();
export const pendingRequests = new Map<string, LocationRequestEvent>();
export const sseClients = new Map<string, Response[]>();
export const volunteerSseClients = new Set<Response>();

export function broadcastLocation(userId: string, data: any) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  const clients = sseClients.get(userId) || [];
  clients.forEach((client) => {
    try {
      client.write(payload);
    } catch {
      // client disconnected
    }
  });
}

export function broadcastVolunteerAlert(data: any) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  volunteerSseClients.forEach((client) => {
    try {
      client.write(payload);
    } catch {
      volunteerSseClients.delete(client);
    }
  });
}

export async function saveLatestUserLocation(
  update: LiveLocationUpdate
): Promise<void> {
  activeLocations.set(update.userId, update);

  if (isDbConnected()) {
    try {
      await UserModel.updateOne(
        { userId: update.userId },
        {
          $set: {
            lastLocation: {
              latitude: update.latitude,
              longitude: update.longitude,
              accuracy: update.accuracy,
              speed: update.speed ?? null,
              heading: update.heading ?? null,
              address: update.address,
              isSharing: Boolean(update.isSharing),
              isEmergency: Boolean(update.isEmergency),
              timestamp: new Date(update.timestamp || Date.now()),
            },
          },
        }
      );
    } catch {
      // ignore DB write error and retain in-memory copy
    }
  }
}

export async function getLatestUserLocation(
  userId: string
): Promise<LiveLocationUpdate | null> {
  if (!userId) return null;

  const memLoc = activeLocations.get(userId);
  if (memLoc) {
    return memLoc;
  }

  if (isDbConnected()) {
    try {
      const userDoc: any = await UserModel.findOne({ userId })
        .select("userId name phoneNumber lastLocation")
        .lean();

      if (
        userDoc?.lastLocation &&
        typeof userDoc.lastLocation.latitude === "number" &&
        typeof userDoc.lastLocation.longitude === "number"
      ) {
        const restored: LiveLocationUpdate = {
          userId: userDoc.userId,
          userName: userDoc.name || "SafeHer User",
          userPhone: userDoc.phoneNumber || "",
          latitude: userDoc.lastLocation.latitude,
          longitude: userDoc.lastLocation.longitude,
          accuracy: userDoc.lastLocation.accuracy,
          speed: userDoc.lastLocation.speed ?? null,
          heading: userDoc.lastLocation.heading ?? null,
          address: userDoc.lastLocation.address,
          timestamp: userDoc.lastLocation.timestamp
            ? new Date(userDoc.lastLocation.timestamp).toISOString()
            : new Date().toISOString(),
          isSharing: Boolean(userDoc.lastLocation.isSharing),
          isEmergency: Boolean(userDoc.lastLocation.isEmergency),
        };
        activeLocations.set(userId, restored);
        return restored;
      }

      const recentPoint: any = await LocationHistoryModel.findOne({ userId })
        .sort({ createdAt: -1 })
        .lean();
      if (recentPoint) {
        const fromHistory: LiveLocationUpdate = {
          userId,
          userName: userDoc?.name || "SafeHer User",
          userPhone: userDoc?.phoneNumber || "",
          latitude: recentPoint.latitude,
          longitude: recentPoint.longitude,
          accuracy: recentPoint.accuracy,
          speed: recentPoint.speed ?? null,
          heading: recentPoint.heading ?? null,
          address: recentPoint.address,
          timestamp: new Date(recentPoint.createdAt).toISOString(),
          isSharing: false,
          isEmergency: false,
        };
        return fromHistory;
      }
    } catch {
      // fall through
    }
  }

  return null;
}

export function pruneMemoryHistoryForUser(userId: string): LocationHistoryPoint[] {
  const cutoff = Date.now() - ONE_MONTH_MS;
  const current = memorySosLocationHistory.get(userId) || [];
  const valid = current.filter((item) => new Date(item.timestamp).getTime() >= cutoff);
  memorySosLocationHistory.set(userId, valid);
  return valid;
}

export async function getActiveSosAlertForUser(
  userId: string
): Promise<MemorySosAlert | null> {
  if (!userId) return null;
  if (isDbConnected()) {
    try {
      const active = await SosAlertModel.findOne({
        userId,
        status: "ACTIVE",
      })
        .sort({ createdAt: -1 })
        .lean();
      if (active) {
        return active as unknown as MemorySosAlert;
      }
      return null;
    } catch {
      // fall through to memory
    }
  }

  const list = memorySosAlerts.get(userId) || [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].status === "ACTIVE") return list[i];
  }
  return null;
}

export async function getAllActiveSosAlerts(): Promise<MemorySosAlert[]> {
  const byAlertId = new Map<string, MemorySosAlert>();

  if (isDbConnected()) {
    try {
      const dbAlerts = await SosAlertModel.find({ status: "ACTIVE" })
        .sort({ triggeredAt: -1 })
        .lean();
      for (const a of dbAlerts as any[]) {
        byAlertId.set(a.alertId, {
          alertId: a.alertId,
          userId: a.userId,
          userName: a.userName,
          userPhone: a.userPhone,
          status: a.status,
          triggeredAt: new Date(a.triggeredAt),
          resolvedAt: a.resolvedAt ? new Date(a.resolvedAt) : undefined,
          helplineDispatched: Boolean(a.helplineDispatched),
          helplineDispatchedAt: a.helplineDispatchedAt
            ? new Date(a.helplineDispatchedAt)
            : undefined,
          helplineNumber: a.helplineNumber || "112",
          source: a.source || "APP",
          clientAlertId: a.clientAlertId,
          triggeredAtClient: a.triggeredAtClient ? new Date(a.triggeredAtClient) : undefined,
          serverReceivedAt: a.serverReceivedAt ? new Date(a.serverReceivedAt) : undefined,
          acknowledgedAt: a.acknowledgedAt ? new Date(a.acknowledgedAt) : undefined,
          acknowledgedBy: a.acknowledgedBy,
          initialLocation: a.initialLocation,
        });
      }
    } catch {
      // fall through to memory
    }
  }

  for (const list of memorySosAlerts.values()) {
    for (const a of list) {
      if (a.status === "ACTIVE" && !byAlertId.has(a.alertId)) {
        byAlertId.set(a.alertId, a);
      }
    }
  }

  return Array.from(byAlertId.values()).sort(
    (a, b) => new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime()
  );
}

export async function recordSosLocationBreadcrumb(params: {
  userId: string;
  alertId?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  address?: string;
  createdAt?: Date;
}): Promise<void> {
  const timestampDate = params.createdAt || new Date();

  if (isDbConnected()) {
    try {
      await LocationHistoryModel.create({
        userId: params.userId,
        alertId: params.alertId,
        latitude: params.latitude,
        longitude: params.longitude,
        accuracy: params.accuracy,
        speed: params.speed ?? null,
        heading: params.heading ?? null,
        address: params.address,
        isEmergency: true,
        createdAt: timestampDate,
      });
    } catch {
      // keep memory copy as fallback
    }
  }

  const list = pruneMemoryHistoryForUser(params.userId);
  list.push({
    userId: params.userId,
    alertId: params.alertId,
    latitude: params.latitude,
    longitude: params.longitude,
    accuracy: params.accuracy,
    speed: params.speed ?? null,
    heading: params.heading ?? null,
    address: params.address,
    isEmergency: true,
    timestamp: timestampDate.toISOString(),
  });
  memorySosLocationHistory.set(params.userId, list);
}

export async function getSosLocationHistoryForUser(params: {
  userId: string;
  alertId?: string;
  limit?: number;
  userName?: string;
}): Promise<LiveLocationUpdate[]> {
  const { userId, alertId, limit = 100, userName = "User" } = params;
  const thirtyDaysAgo = new Date(Date.now() - ONE_MONTH_MS);

  if (isDbConnected()) {
    try {
      const query: Record<string, any> = {
        userId,
        createdAt: { $gte: thirtyDaysAgo },
      };
      if (alertId) query.alertId = alertId;

      const dbHistory = await LocationHistoryModel.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

      return dbHistory.map((item: any) => ({
        userId: item.userId,
        userName,
        latitude: item.latitude,
        longitude: item.longitude,
        accuracy: item.accuracy,
        speed: item.speed,
        heading: item.heading,
        address: item.address,
        timestamp: new Date(item.createdAt).toISOString(),
        isSharing: true,
        isEmergency: Boolean(item.isEmergency),
      }));
    } catch {
      // fall through to memory
    }
  }

  const pruned = pruneMemoryHistoryForUser(userId);
  const filtered = alertId ? pruned.filter((p) => p.alertId === alertId) : pruned;
  return filtered
    .slice()
    .reverse()
    .slice(0, limit)
    .map((item) => ({
      userId: item.userId,
      userName,
      latitude: item.latitude,
      longitude: item.longitude,
      accuracy: item.accuracy,
      speed: item.speed,
      heading: item.heading,
      address: item.address,
      timestamp: item.timestamp,
      isSharing: true,
      isEmergency: true,
    }));
}
