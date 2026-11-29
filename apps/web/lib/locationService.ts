import { getAuth, requestBackendApi } from "./auth";
import { getPrimaryContact } from "./contactsService";

export interface LiveLocationUpdate {
  userId: string;
  userName: string;
  userPhone?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  timestamp: string;
  isSharing: boolean;
  isEmergency?: boolean;
  guardianId?: string;
  guardianName?: string;
  guardianPhone?: string;
  address?: string;
  batteryLevel?: number | null;
}

export interface LocationRequestEvent {
  requestId: string;
  guardianName: string;
  guardianPhone?: string;
  timestamp: string;
  status: "pending" | "accepted" | "declined";
}

const CHANNEL_NAME = "safeher_location_channel";

// Default mock coordinates (Connaught Place, New Delhi) for fallback / demo simulation
export const DEFAULT_COORDINATES = {
  latitude: 28.6139,
  longitude: 77.209,
  accuracy: 12,
  address: "Connaught Place, New Delhi, Delhi 110001",
};

export interface GuardianInfo {
  name: string;
  phone: string;
  relationship: string;
}

export const DEFAULT_GUARDIAN: GuardianInfo = {
  name: "No Guardian Linked",
  phone: "",
  relationship: "Guardian",
};

function resolveUserId(explicitUserId?: string): string {
  if (explicitUserId) return explicitUserId;
  return getAuth()?.user?.id || "user-1";
}

function getLocationStorageKey(userId: string): string {
  return `safeher_live_location_${userId}`;
}

function getHistoryStorageKey(userId: string): string {
  return `safeher_location_history_${userId}`;
}

function getGuardianStorageKey(userId: string): string {
  return `safeher_guardian_info_${userId}`;
}

function getRequestStorageKey(userId: string): string {
  return `safeher_location_request_${userId}`;
}

let broadcastChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === "undefined") return null;
  if (!broadcastChannel && "BroadcastChannel" in window) {
    try {
      broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      broadcastChannel = null;
    }
  }
  return broadcastChannel;
}

// Get saved primary guardian info for a user
export function getSavedGuardian(explicitUserId?: string): GuardianInfo {
  const userId = resolveUserId(explicitUserId);
  const primary = getPrimaryContact(userId);
  if (primary) {
    return {
      name: primary.name,
      phone: primary.phone,
      relationship: primary.relationship,
    };
  }
  if (typeof window === "undefined") return DEFAULT_GUARDIAN;
  try {
    const raw = localStorage.getItem(getGuardianStorageKey(userId));
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return DEFAULT_GUARDIAN;
}

// Save guardian info scoped to user
export function saveGuardianInfo(info: GuardianInfo, explicitUserId?: string) {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return;
  localStorage.setItem(getGuardianStorageKey(userId), JSON.stringify(info));
  const channel = getChannel();
  channel?.postMessage({ type: "GUARDIAN_UPDATED", userId, payload: info });
}

// Get stored live location for user
export function getStoredLocation(
  explicitUserId?: string
): LiveLocationUpdate | null {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(getLocationStorageKey(userId));
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return null;
}

// Get stored SOS location history for user
export function getStoredLocationHistory(
  explicitUserId?: string
): LiveLocationUpdate[] {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(getHistoryStorageKey(userId));
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return [];
}

// Fetch persisted 1-month SOS location history from MongoDB
export async function fetchSosLocationHistory(
  userId: string
): Promise<LiveLocationUpdate[]> {
  const result = await requestBackendApi(
    `/api/location/history/${encodeURIComponent(userId)}`
  );
  if (result.ok && result.data?.success && Array.isArray(result.data.history)) {
    if (typeof window !== "undefined") {
      localStorage.setItem(
        getHistoryStorageKey(userId),
        JSON.stringify(result.data.history)
      );
    }
    return result.data.history;
  }
  return getStoredLocationHistory(userId);
}

// Save location locally, broadcast across tabs, and sync to backend
export async function persistLocation(location: LiveLocationUpdate) {
  if (typeof window === "undefined") return;

  const userId = location.userId || resolveUserId();

  try {
    localStorage.setItem(getLocationStorageKey(userId), JSON.stringify(location));

    // Only append local history trail while SOS is active (mirrors MongoDB behavior)
    if (location.isEmergency) {
      const history = getStoredLocationHistory(userId);
      history.push(location);
      if (history.length > 50) {
        history.shift();
      }
      localStorage.setItem(getHistoryStorageKey(userId), JSON.stringify(history));
    }

    const channel = getChannel();
    channel?.postMessage({
      type: "LOCATION_UPDATED",
      userId,
      payload: location,
    });

    syncLocationToBackend(location).catch(() => {});
  } catch (err) {
    console.warn("Failed to persist location:", err);
  }
}

// Toggle location sharing state for the logged-in user
export async function setLocationSharing(
  isSharing: boolean,
  explicitUser?: { id: string; name: string; phoneNumber?: string }
) {
  if (typeof window === "undefined") return;

  const authUser = getAuth()?.user;
  const userId = explicitUser?.id || authUser?.id || "user-1";
  const userName = explicitUser?.name || authUser?.name || "SafeHer User";
  const userPhone = explicitUser?.phoneNumber || authUser?.phoneNumber || "";

  const current = getStoredLocation(userId);
  const guardian = getSavedGuardian(userId);

  const update: LiveLocationUpdate = current
    ? {
        ...current,
        userId,
        userName,
        userPhone,
        isSharing,
        timestamp: new Date().toISOString(),
      }
    : {
        userId,
        userName,
        userPhone,
        latitude: DEFAULT_COORDINATES.latitude,
        longitude: DEFAULT_COORDINATES.longitude,
        accuracy: DEFAULT_COORDINATES.accuracy,
        address: DEFAULT_COORDINATES.address,
        timestamp: new Date().toISOString(),
        isSharing,
        guardianName: guardian.name,
        guardianPhone: guardian.phone,
      };

  await persistLocation(update);

  await requestBackendApi("/api/location/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, isSharing }),
  });

  return update;
}

// Sync to backend API
async function syncLocationToBackend(location: LiveLocationUpdate) {
  const result = await requestBackendApi("/api/location/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(location),
  });
  return result.ok ? result.data : null;
}

// Reverse geocode using OpenStreetMap Nominatim
const geocodeCache = new Map<string, string>();
export async function reverseGeocode(lat: number, lon: number): Promise<string> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (geocodeCache.has(key)) {
    return geocodeCache.get(key)!;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`,
      {
        signal: controller.signal,
        headers: {
          "Accept-Language": "en",
        },
      }
    );
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      const addr =
        data.display_name ||
        data.name ||
        `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
      geocodeCache.set(key, addr);
      return addr;
    }
  } catch {
    // Network or abort fallback
  }

  return `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`;
}

// Subscribe to location updates for a specific userId
export function subscribeToLocationUpdates(
  callback: (location: LiveLocationUpdate | null) => void,
  explicitUserId?: string
): () => void {
  if (typeof window === "undefined") return () => {};
  const targetUserId = resolveUserId(explicitUserId);
  const storageKey = getLocationStorageKey(targetUserId);
  const channel = getChannel();

  const handleChannelMessage = (event: MessageEvent) => {
    if (
      event.data?.type === "LOCATION_UPDATED" &&
      event.data?.userId === targetUserId
    ) {
      callback(event.data.payload);
    }
  };

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.key === storageKey && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue);
        callback(parsed);
      } catch {
        // ignore
      }
    }
  };

  channel?.addEventListener("message", handleChannelMessage);
  window.addEventListener("storage", handleStorageEvent);

  return () => {
    channel?.removeEventListener("message", handleChannelMessage);
    window.removeEventListener("storage", handleStorageEvent);
  };
}

// -------------------------------------------------------------
// GUARDIAN LOCATION REQUEST PING FUNCTIONS (SCOPED BY USER)
// -------------------------------------------------------------

export function sendLocationRequest(
  guardianName: string,
  guardianPhone?: string,
  targetUserId?: string
): LocationRequestEvent {
  const userId = resolveUserId(targetUserId);
  const req: LocationRequestEvent = {
    requestId: "req_" + Date.now(),
    guardianName: guardianName || "Parent / Guardian",
    guardianPhone,
    timestamp: new Date().toISOString(),
    status: "pending",
  };

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(getRequestStorageKey(userId), JSON.stringify(req));
      const channel = getChannel();
      channel?.postMessage({
        type: "LOCATION_REQUESTED",
        userId,
        payload: req,
      });

      requestBackendApi("/api/location/request-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, guardianName, guardianPhone }),
      }).catch(() => {});
    } catch (err) {
      console.warn("Failed to send location request:", err);
    }
  }

  return req;
}

export function getPendingLocationRequest(
  explicitUserId?: string
): LocationRequestEvent | null {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(getRequestStorageKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.status === "pending") return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

export function respondToLocationRequest(
  accepted: boolean,
  explicitUserId?: string
) {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return;

  const current = getPendingLocationRequest(userId);
  const updated: LocationRequestEvent = {
    requestId: current?.requestId || "req_" + Date.now(),
    guardianName: current?.guardianName || "Parent / Guardian",
    timestamp: new Date().toISOString(),
    status: accepted ? "accepted" : "declined",
  };

  try {
    localStorage.setItem(getRequestStorageKey(userId), JSON.stringify(updated));
    const channel = getChannel();
    channel?.postMessage({
      type: accepted ? "LOCATION_REQUEST_ACCEPTED" : "LOCATION_REQUEST_DECLINED",
      userId,
      payload: updated,
    });

    requestBackendApi("/api/location/respond-ping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, accepted }),
    }).catch(() => {});
  } catch (err) {
    console.warn("Failed to respond to location request:", err);
  }
}

export function clearLocationRequest(explicitUserId?: string) {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(getRequestStorageKey(userId));
  } catch {
    // ignore
  }
}

export function subscribeToLocationRequests(
  onRequest: (req: LocationRequestEvent | null) => void,
  onResponse?: (res: LocationRequestEvent) => void,
  explicitUserId?: string
): () => void {
  if (typeof window === "undefined") return () => {};
  const targetUserId = resolveUserId(explicitUserId);
  const requestKey = getRequestStorageKey(targetUserId);
  const channel = getChannel();

  const handleMessage = (event: MessageEvent) => {
    if (event.data?.userId && event.data.userId !== targetUserId) return;
    if (event.data?.type === "LOCATION_REQUESTED") {
      onRequest(event.data.payload);
    } else if (
      event.data?.type === "LOCATION_REQUEST_ACCEPTED" ||
      event.data?.type === "LOCATION_REQUEST_DECLINED"
    ) {
      if (onResponse) onResponse(event.data.payload);
      if (event.data?.type === "LOCATION_REQUEST_ACCEPTED") {
        onRequest(null);
      }
    }
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === requestKey) {
      if (!event.newValue) {
        onRequest(null);
      } else {
        try {
          const parsed = JSON.parse(event.newValue);
          if (parsed.status === "pending") {
            onRequest(parsed);
          } else {
            if (onResponse) onResponse(parsed);
            onRequest(null);
          }
        } catch {
          // ignore
        }
      }
    }
  };

  channel?.addEventListener("message", handleMessage);
  window.addEventListener("storage", handleStorage);

  return () => {
    channel?.removeEventListener("message", handleMessage);
    window.removeEventListener("storage", handleStorage);
  };
}
