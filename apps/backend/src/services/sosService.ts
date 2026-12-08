import { LiveLocationUpdate } from "@safeher/types";
import { SosAlertModel } from "../models";
import { isDbConnected } from "../db/connection";
import { findUserById, StoredUser } from "./userGuardianStore";
import {
  activeLocations,
  broadcastLocation,
  broadcastVolunteerAlert,
  getActiveSosAlertForUser,
  getLatestUserLocation,
  memorySosAlerts,
  MemorySosAlert,
  recordSosLocationBreadcrumb,
  saveLatestUserLocation,
} from "./sosLocationStore";
import { recordAlertEvent } from "./alertEvents";
import { fanOut, stopEscalation } from "./fanoutService";
import { markAckedForRecipient } from "./deliveryStore";
import { randomShortId } from "./secretCrypto";

export function calculateDistanceKm(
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
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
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
  source: "APP" | "SMS" | "SHAKE";
  triggeredAt: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  helplineDispatched: boolean;
  helplineDispatchedAt?: string;
  helplineNumber: string;
  location: LiveLocationUpdate | null;
  distanceKm: number | null;
}

/** Builds the volunteer-facing alert from data that is already in memory (no database reads). */
export function buildEnrichedSync(
  alert: MemorySosAlert,
  userRecord: StoredUser | null,
  latestLoc: LiveLocationUpdate | null,
  volunteerCoords?: { latitude: number; longitude: number } | null
): EnrichedSosAlert {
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
    source: alert.source || "APP",
    triggeredAt: new Date(alert.triggeredAt).toISOString(),
    ...(alert.acknowledgedAt
      ? {
          acknowledgedAt: new Date(alert.acknowledgedAt).toISOString(),
          acknowledgedBy: alert.acknowledgedBy,
        }
      : {}),
    helplineDispatched: Boolean(alert.helplineDispatched),
    ...(alert.helplineDispatchedAt
      ? { helplineDispatchedAt: new Date(alert.helplineDispatchedAt).toISOString() }
      : {}),
    helplineNumber: alert.helplineNumber || "112",
    location,
    distanceKm,
  };
}

export async function buildEnrichedSosAlert(
  alert: MemorySosAlert,
  volunteerCoords?: { latitude: number; longitude: number } | null
): Promise<EnrichedSosAlert> {
  const [userRecord, latestLoc] = await Promise.all([
    findUserById(alert.userId),
    getLatestUserLocation(alert.userId),
  ]);
  return buildEnrichedSync(alert, userRecord, latestLoc, volunteerCoords);
}

export async function findAlertById(alertId: string): Promise<MemorySosAlert | null> {
  for (const list of memorySosAlerts.values()) {
    const hit = list.find((a) => a.alertId === alertId);
    if (hit) return hit;
  }
  if (isDbConnected()) {
    try {
      const doc = await SosAlertModel.findOne({ alertId }).lean();
      if (doc) return doc as unknown as MemorySosAlert;
    } catch {
      // ignore
    }
  }
  return null;
}

async function findAlertByClientId(
  userId: string,
  clientAlertId: string
): Promise<MemorySosAlert | null> {
  const list = memorySosAlerts.get(userId) || [];
  const hit = list.find((a) => a.clientAlertId === clientAlertId);
  if (hit) return hit;
  if (isDbConnected()) {
    try {
      const doc = await SosAlertModel.findOne({ userId, clientAlertId }).lean();
      if (doc) return doc as unknown as MemorySosAlert;
    } catch {
      // ignore
    }
  }
  return null;
}

export interface StartSosInput {
  userId: string;
  source: "APP" | "SMS" | "SHAKE";
  userName?: string;
  userPhone?: string;
  latitude?: number;
  longitude?: number;
  address?: string;
  clientAlertId?: string;
  triggeredAtClient?: Date;
  composedAt?: Date;
  /** Pass the already-loaded user to avoid a second database read. */
  prefetchedUser?: StoredUser | null;
}

export interface StartSosResult {
  alert: MemorySosAlert;
  created: boolean;
}

function validCoords(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Starts (or updates) an SOS.
 * Order matters for speed: broadcast to open dashboards first, kick off push/SMS next,
 * and only then wait for database writes.
 */
export async function startSos(input: StartSosInput): Promise<StartSosResult> {
  const receivedAt = new Date();
  const { userId } = input;

  const userRecord =
    input.prefetchedUser !== undefined ? input.prefetchedUser : await findUserById(userId);
  const resolvedName = input.userName || userRecord?.name || "SafeHer User";
  const resolvedPhone = input.userPhone || userRecord?.phoneNumber || "";
  const hasCoords = validCoords(input.latitude, input.longitude);
  const latitude = input.latitude as number;
  const longitude = input.longitude as number;

  // Idempotency: a retry (or an SMS followed by an online sync) must not create a duplicate alert.
  if (input.clientAlertId) {
    const duplicate = await findAlertByClientId(userId, input.clientAlertId);
    if (duplicate) return { alert: duplicate, created: false };
  }

  const existing = await getActiveSosAlertForUser(userId);
  if (existing) {
    if (hasCoords) {
      const prev = activeLocations.get(userId) || (await getLatestUserLocation(userId));
      const loc: LiveLocationUpdate = {
        ...(prev || { userId, userName: resolvedName, userPhone: resolvedPhone }),
        userId,
        userName: resolvedName,
        userPhone: resolvedPhone,
        latitude,
        longitude,
        address: input.address,
        isSharing: true,
        isEmergency: true,
        timestamp: receivedAt.toISOString(),
      };
      activeLocations.set(userId, loc);
      broadcastLocation(userId, loc);
      broadcastVolunteerAlert({
        type: "SOS_LOCATION_UPDATED",
        userId,
        alertId: existing.alertId,
        location: loc,
      });
      await Promise.allSettled([
        saveLatestUserLocation(loc),
        recordSosLocationBreadcrumb({
          userId,
          alertId: existing.alertId,
          latitude,
          longitude,
          address: input.address,
          createdAt: receivedAt,
        }),
      ]);
    }
    return { alert: existing, created: false };
  }

  const alertId = `sos_${Date.now()}_${randomShortId(4)}`;
  const alertData: MemorySosAlert = {
    alertId,
    userId,
    userName: resolvedName,
    userPhone: resolvedPhone,
    status: "ACTIVE",
    triggeredAt: input.composedAt || receivedAt,
    helplineDispatched: false,
    helplineNumber: "112",
    source: input.source,
    clientAlertId: input.clientAlertId,
    triggeredAtClient: input.triggeredAtClient,
    serverReceivedAt: receivedAt,
    initialLocation: hasCoords
      ? { latitude, longitude, address: input.address }
      : undefined,
  };

  console.log(
    `[SOS TRIGGERED] ${resolvedName} (${resolvedPhone}) [${userId}] source=${input.source} at ${receivedAt.toLocaleTimeString()}`
  );

  // 1. Memory first, so any read right now already sees the alert.
  const list = memorySosAlerts.get(userId) || [];
  list.push(alertData);
  memorySosAlerts.set(userId, list);

  // 2. Work out the location to show (memory only).
  let liveLoc: LiveLocationUpdate | null = null;
  if (hasCoords) {
    const prev = activeLocations.get(userId);
    liveLoc = {
      ...(prev || { userId, userName: resolvedName, userPhone: resolvedPhone }),
      userId,
      userName: resolvedName,
      userPhone: resolvedPhone,
      latitude,
      longitude,
      address: input.address,
      isSharing: true,
      isEmergency: true,
      timestamp: receivedAt.toISOString(),
    };
  } else {
    const prev = activeLocations.get(userId) || (await getLatestUserLocation(userId));
    if (prev) {
      liveLoc = {
        ...prev,
        isSharing: true,
        isEmergency: true,
        timestamp: receivedAt.toISOString(),
      };
    }
  }
  if (liveLoc) activeLocations.set(userId, liveLoc);

  // 3. Broadcast to open guardian and volunteer dashboards immediately.
  if (liveLoc) broadcastLocation(userId, liveLoc);
  broadcastLocation(userId, { type: "SOS_TRIGGERED", payload: alertData });
  broadcastVolunteerAlert({
    type: "SOS_TRIGGERED",
    alert: buildEnrichedSync(alertData, userRecord, liveLoc),
  });
  const broadcastAt = new Date();

  // 4. Kick off push + SMS (not awaited).
  fanOut({
    alertId,
    userId,
    userName: resolvedName,
    userPhone: resolvedPhone,
    latitude: liveLoc?.latitude,
    longitude: liveLoc?.longitude,
    address: liveLoc?.address,
    triggeredAt: receivedAt,
    source: input.source,
  }).catch((err) => console.warn("[fanout] failed:", err?.message || err));

  // 5. Persist (database writes) and record the timeline.
  const writes: Promise<unknown>[] = [
    recordAlertEvent(
      alertId,
      "TRIGGER_RECEIVED",
      {
        source: input.source,
        clientAlertId: input.clientAlertId,
        triggeredAtClient: input.triggeredAtClient?.toISOString(),
        composedAt: input.composedAt?.toISOString(),
      },
      receivedAt
    ),
    recordAlertEvent(alertId, "SSE_BROADCAST", undefined, broadcastAt),
  ];
  if (isDbConnected()) {
    writes.push(
      SosAlertModel.create(alertData).catch((err: any) =>
        console.warn("MongoDB SOS write error:", err.message)
      )
    );
  }
  if (liveLoc) {
    writes.push(saveLatestUserLocation(liveLoc));
    writes.push(
      recordSosLocationBreadcrumb({
        userId,
        alertId,
        latitude: liveLoc.latitude,
        longitude: liveLoc.longitude,
        accuracy: liveLoc.accuracy,
        speed: liveLoc.speed,
        heading: liveLoc.heading,
        address: liveLoc.address,
        createdAt: receivedAt,
      })
    );
  }
  await Promise.allSettled(writes);

  return { alert: alertData, created: true };
}

export async function ackSos(params: {
  alertId: string;
  byUserId: string;
  byName: string;
  byRole: string;
}): Promise<{ alert: MemorySosAlert; firstAck: boolean } | null> {
  const alert = await findAlertById(params.alertId);
  if (!alert || alert.status !== "ACTIVE") return null;

  const firstAck = !alert.acknowledgedAt;
  const now = new Date();

  if (firstAck) {
    alert.acknowledgedAt = now;
    alert.acknowledgedBy = params.byName;
    for (const item of memorySosAlerts.get(alert.userId) || []) {
      if (item.alertId === alert.alertId) {
        item.acknowledgedAt = now;
        item.acknowledgedBy = params.byName;
      }
    }
    if (isDbConnected()) {
      try {
        await SosAlertModel.updateOne(
          { alertId: alert.alertId },
          { $set: { acknowledgedAt: now, acknowledgedBy: params.byName } }
        );
      } catch {
        // memory copy remains
      }
    }
    stopEscalation(alert.alertId);
  }

  void recordAlertEvent(alert.alertId, "ACKED", {
    byUserId: params.byUserId,
    byRole: params.byRole,
    firstAck,
  });
  await markAckedForRecipient(alert.alertId, params.byUserId);

  broadcastLocation(alert.userId, {
    type: "SOS_ACKED",
    payload: {
      alertId: alert.alertId,
      acknowledgedBy: alert.acknowledgedBy || params.byName,
      acknowledgedAt: new Date(alert.acknowledgedAt || now).toISOString(),
      byRole: params.byRole,
    },
  });
  const enriched = await buildEnrichedSosAlert(alert);
  broadcastVolunteerAlert({ type: "SOS_UPDATED", alert: enriched });

  return { alert, firstAck };
}

export async function finishSosForUser(
  userId: string,
  targetStatus: "CANCELLED" | "RESOLVED"
): Promise<void> {
  const resolvedAt = new Date();
  const active = await getActiveSosAlertForUser(userId);

  console.log(
    `[SOS ${targetStatus}] User ${userId} marked SOS as ${targetStatus} at ${resolvedAt.toLocaleTimeString()}`
  );

  try {
    if (isDbConnected()) {
      await SosAlertModel.updateMany(
        { userId, status: "ACTIVE" },
        { $set: { status: targetStatus, resolvedAt } }
      );
    }
  } catch {
    // fall back to memory
  }

  const list = memorySosAlerts.get(userId) || [];
  for (const item of list) {
    if (item.status === "ACTIVE") {
      item.status = targetStatus;
      item.resolvedAt = resolvedAt;
    }
  }
  memorySosAlerts.set(userId, list);

  if (active) {
    stopEscalation(active.alertId);
    void recordAlertEvent(active.alertId, targetStatus === "CANCELLED" ? "CANCELLED" : "RESOLVED");
  }

  const currentLoc = await getLatestUserLocation(userId);
  if (currentLoc) {
    currentLoc.isEmergency = false;
    currentLoc.timestamp = resolvedAt.toISOString();
    await saveLatestUserLocation(currentLoc);
    broadcastLocation(userId, currentLoc);
  }

  const payload = { userId, status: targetStatus, resolvedAt: resolvedAt.toISOString() };
  broadcastLocation(userId, { type: "SOS_ENDED", payload });
  broadcastVolunteerAlert({ type: "SOS_ENDED", payload });
}
