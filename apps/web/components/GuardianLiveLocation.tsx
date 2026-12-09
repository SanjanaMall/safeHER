"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import LiveLocationMap from "./LiveLocationMap";
import {
  AuthUser,
  LinkedProtectedUser,
  requestBackendApi,
  resolveBackendBaseUrl,
  withAuthToken,
} from "../lib/auth";
import {
  LiveLocationUpdate,
  fetchSosLocationHistory,
  getStoredLocation,
  getStoredLocationHistory,
  subscribeToLocationUpdates,
  sendLocationRequest,
  subscribeToLocationRequests,
} from "../lib/locationService";

interface GuardianLiveLocationProps {
  targetUser?: LinkedProtectedUser | null;
  guardianUser?: AuthUser | null;
  onWardStatusChange?: (
    userId: string,
    status: {
      isSharing: boolean;
      isEmergency: boolean;
      lastAddress?: string;
      lastUpdatedAt?: string;
      lastLocation?: LiveLocationUpdate | null;
    }
  ) => void;
}

export default function GuardianLiveLocation({
  targetUser,
  guardianUser,
  onWardStatusChange,
}: GuardianLiveLocationProps) {
  const targetUserId = targetUser?.userId;
  const targetUserName = targetUser?.userName || "Protected User";

  const [location, setLocation] = useState<LiveLocationUpdate | null>(() => {
    if (!targetUserId) return null;
    return targetUser?.lastLocation || getStoredLocation(targetUserId) || null;
  });
  const [history, setHistory] = useState<LiveLocationUpdate[]>(() =>
    targetUserId ? getStoredLocationHistory(targetUserId) : []
  );
  const [secondsAgo, setSecondsAgo] = useState<number>(0);
  const [pingState, setPingState] = useState<
    "idle" | "sent" | "accepted" | "declined"
  >("idle");
  const [showHistory, setShowHistory] = useState(false);
  const [activeAlert, setActiveAlert] = useState<{
    alertId: string;
    acknowledgedBy: string | null;
    acknowledgedAt: string | null;
  } | null>(null);
  const [acking, setAcking] = useState(false);

  const refreshActiveAlert = useCallback(async () => {
    if (!targetUserId) {
      setActiveAlert(null);
      return;
    }
    const res = await requestBackendApi(`/api/sos/active/${encodeURIComponent(targetUserId)}`);
    const alert = res.data?.alert;
    setActiveAlert(
      res.ok && res.data?.hasActiveSos && alert?.alertId
        ? {
            alertId: alert.alertId,
            acknowledgedBy: alert.acknowledgedBy ?? null,
            acknowledgedAt: alert.acknowledgedAt ? String(alert.acknowledgedAt) : null,
          }
        : null
    );
  }, [targetUserId]);

  useEffect(() => {
    void refreshActiveAlert();
  }, [refreshActiveAlert, location?.isEmergency]);

  async function handleAck() {
    if (!activeAlert) return;
    setAcking(true);
    const res = await requestBackendApi("/api/sos/ack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alertId: activeAlert.alertId }),
    });
    setAcking(false);
    if (res.ok) await refreshActiveAlert();
  }

  const onWardStatusChangeRef = useRef(onWardStatusChange);
  useEffect(() => {
    onWardStatusChangeRef.current = onWardStatusChange;
  }, [onWardStatusChange]);

  const targetLastLocationRef = useRef(targetUser?.lastLocation || null);
  useEffect(() => {
    targetLastLocationRef.current = targetUser?.lastLocation || null;
  }, [targetUser?.lastLocation]);

  const refreshLocation = useCallback(async () => {
    if (!targetUserId) {
      setLocation(null);
      setHistory([]);
      return;
    }

    const stored = getStoredLocation(targetUserId);
    const seedLoc = targetLastLocationRef.current || stored;
    if (seedLoc) {
      setLocation((prev) => prev || seedLoc);
    }
    const storedHistory = getStoredLocationHistory(targetUserId);
    if (storedHistory.length > 0) {
      setHistory((prev) => (prev.length > 0 ? prev : storedHistory));
    }

    const res = await requestBackendApi(
      `/api/location/${encodeURIComponent(targetUserId)}`
    );
    if (res.ok && res.data?.success) {
      const json = res.data;
      const activeData: LiveLocationUpdate | null =
        json.data || json.lastKnown || null;

      if (activeData) {
        const normalizedLoc: LiveLocationUpdate = {
          ...activeData,
          isSharing: Boolean(json.isSharing),
          isEmergency: Boolean(json.hasActiveSos || activeData.isEmergency),
        };
        setLocation(normalizedLoc);
        onWardStatusChangeRef.current?.(targetUserId, {
          isSharing: Boolean(json.isSharing),
          isEmergency: Boolean(json.hasActiveSos || activeData.isEmergency),
          lastAddress: normalizedLoc.address,
          lastUpdatedAt: normalizedLoc.timestamp,
          lastLocation: normalizedLoc,
        });
      } else if (!stored && !targetLastLocationRef.current) {
        setLocation(null);
        onWardStatusChangeRef.current?.(targetUserId, {
          isSharing: Boolean(json.isSharing),
          isEmergency: Boolean(json.hasActiveSos),
        });
      }

      if (Array.isArray(json.history)) {
        setHistory(json.history);
      }
    }
  }, [targetUserId]);

  // Initial load, SSE stream, BroadcastChannel, and periodic sync
  useEffect(() => {
    let cancelled = false;
    const initialLoc =
      (targetUserId &&
        (targetLastLocationRef.current || getStoredLocation(targetUserId))) ||
      null;
    setLocation(initialLoc);
    setHistory(targetUserId ? getStoredLocationHistory(targetUserId) : []);
    setPingState("idle");
    setShowHistory(false);
    setSecondsAgo(0);

    if (!targetUserId) return;

    refreshLocation();
    fetchSosLocationHistory(targetUserId).then((hist) => {
      if (!cancelled && hist.length > 0) setHistory(hist);
    });

    const unsubscribeUpdates = subscribeToLocationUpdates((updated) => {
      if (cancelled || !updated) return;
      setLocation(updated);
      onWardStatusChangeRef.current?.(targetUserId, {
        isSharing: Boolean(updated.isSharing || updated.isEmergency),
        isEmergency: Boolean(updated.isEmergency),
        lastAddress: updated.address,
        lastUpdatedAt: updated.timestamp,
        lastLocation: updated,
      });
      if (updated.isEmergency) {
        setHistory((prev) => [updated, ...prev].slice(0, 50));
      }
    }, targetUserId);

    const unsubscribeRequests = subscribeToLocationRequests(
      () => {},
      (res) => {
        if (cancelled) return;
        if (res.status === "accepted") {
          setPingState("accepted");
          refreshLocation();
          setTimeout(() => setPingState("idle"), 4000);
        } else if (res.status === "declined") {
          setPingState("declined");
          setTimeout(() => setPingState("idle"), 4500);
        }
      },
      targetUserId
    );

    // Real-time SSE connection to backend scoped to this user
    let eventSource: EventSource | null = null;
    if (typeof EventSource !== "undefined") {
      try {
        const streamBase = resolveBackendBaseUrl(true);
        eventSource = new EventSource(
          withAuthToken(`${streamBase}/api/location/stream/${encodeURIComponent(targetUserId)}`)
        );
        eventSource.onmessage = (event) => {
          if (cancelled) return;
          try {
            const parsed = JSON.parse(event.data);
            if (parsed?.type === "SOS_TRIGGERED") {
              refreshLocation();
              void refreshActiveAlert();
            } else if (parsed?.type === "SOS_ACKED") {
              void refreshActiveAlert();
            } else if (parsed?.type === "SOS_ENDED") {
              setActiveAlert(null);
              setLocation((prev) =>
                prev ? { ...prev, isEmergency: false } : prev
              );
              refreshLocation();
            } else if (parsed?.type === "LOCATION_REQUEST_ACCEPTED") {
              setPingState("accepted");
              refreshLocation();
              setTimeout(() => setPingState("idle"), 4000);
            } else if (parsed?.type === "LOCATION_REQUEST_DECLINED") {
              setPingState("declined");
              setTimeout(() => setPingState("idle"), 4500);
            } else if (typeof parsed?.latitude === "number") {
              setLocation(parsed);
              onWardStatusChangeRef.current?.(targetUserId, {
                isSharing: Boolean(parsed.isSharing || parsed.isEmergency),
                isEmergency: Boolean(parsed.isEmergency),
                lastAddress: parsed.address,
                lastUpdatedAt: parsed.timestamp,
                lastLocation: parsed,
              });
              if (parsed.isEmergency) {
                setHistory((prev) => [parsed, ...prev].slice(0, 50));
              }
            } else if (parsed && typeof parsed.isSharing === "boolean") {
              setLocation((prev) =>
                prev ? { ...prev, isSharing: parsed.isSharing } : prev
              );
              onWardStatusChangeRef.current?.(targetUserId, {
                isSharing: Boolean(parsed.isSharing),
                isEmergency: false,
              });
            }
          } catch {
            // ignore malformed heartbeat
          }
        };
      } catch {
        // ignore SSE error
      }
    }

    const pollInterval = setInterval(() => {
      refreshLocation();
    }, 5000);

    return () => {
      cancelled = true;
      unsubscribeUpdates();
      unsubscribeRequests();
      eventSource?.close();
      clearInterval(pollInterval);
    };
  }, [targetUserId, refreshLocation]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (location?.timestamp) {
        const diff = Math.floor(
          (Date.now() - new Date(location.timestamp).getTime()) / 1000
        );
        setSecondsAgo(Math.max(0, diff));
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [location?.timestamp]);

  function handleRequestPing() {
    if (!targetUserId) return;
    setPingState("sent");
    sendLocationRequest(
      guardianUser?.name || "Guardian",
      guardianUser?.phoneNumber || "",
      targetUserId
    );
  }

  if (!targetUser) {
    return (
      <div className="guardian-live-panel">
        <div className="guardian-empty-state">
          <div className="empty-radar-icon">👥</div>
          <h3>No Family Network Linked Yet</h3>
          <p>
            Your mobile number ({guardianUser?.phoneNumber}) is not listed as a
            trusted guardian for any user yet. Ask your family member to add your
            mobile number in their &ldquo;Manage Contacts (Max 5)&rdquo; window.
          </p>
        </div>
      </div>
    );
  }

  const isSharingActive = Boolean(location?.isSharing);
  const isEmergency = Boolean(location?.isEmergency);

  const googleMapsUrl = location
    ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}`
    : "#";

  const directionsUrl = location
    ? `https://www.google.com/maps/dir/?api=1&destination=${location.latitude},${location.longitude}`
    : "#";

  const userPhoneRaw = location?.userPhone || targetUser.userPhone;
  const callUserUrl = userPhoneRaw
    ? `tel:${userPhoneRaw.replace(/[^0-9+]/g, "")}`
    : "#";

  return (
    <div className="guardian-live-panel">
      {isEmergency && (
        <div className="guardian-emergency-alert">
          <div className="alert-badge-pulse">🚨 EMERGENCY ALERT</div>
          <h3>SOS TRIGGERED BY {targetUserName.toUpperCase()}!</h3>
          <p>
            Emergency alert was sent at{" "}
            {location?.timestamp
              ? new Date(location.timestamp).toLocaleTimeString()
              : "Just now"}
            . SOS route breadcrumbs are being archived for 30 days.
          </p>
          {activeAlert &&
            (activeAlert.acknowledgedAt ? (
              <p style={{ fontWeight: 600 }}>
                Acknowledged
                {activeAlert.acknowledgedBy ? ` by ${activeAlert.acknowledgedBy}` : ""}.
              </p>
            ) : (
              <button
                type="button"
                className="primary-button alert-action"
                onClick={handleAck}
                disabled={acking}
              >
                {acking ? "Sending..." : "✅ I have seen this - Acknowledge"}
              </button>
            ))}
          <div className="emergency-quick-actions">
            <a href={callUserUrl} className="primary-button alert-action">
              📞 Call {targetUserName.split(" ")[0]} Immediately
            </a>
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dark-button alert-action"
            >
              🧭 Navigate to Location
            </a>
            <a href="tel:112" className="danger-button alert-action">
              🛡️ Call Police (112)
            </a>
          </div>
        </div>
      )}

      <div className="guardian-monitor-header">
        <div>
          <div className="guardian-title-row">
            <h2>Live Location Monitor</h2>
            <span
              className={`live-tag ${
                isEmergency
                  ? "tag-emergency"
                  : isSharingActive
                  ? "tag-active"
                  : "tag-paused"
              }`}
            >
              <span className="live-tag-dot" />
              {isEmergency
                ? "EMERGENCY BROADCAST"
                : isSharingActive
                ? "USER LIVE"
                : "SHARING PAUSED"}
            </span>
          </div>
          <p className="panel-sub">
            {isSharingActive
              ? `Receiving continuous real-time coordinates from ${targetUserName}.`
              : `Location will appear here in real time when ${targetUserName} enables sharing or triggers an SOS.`}
          </p>
        </div>

        {isSharingActive && (
          <div className="freshness-indicator">
            <span className="ping-dot" />
            <small>
              {secondsAgo === 0 ? "Live ping" : `Updated ${secondsAgo}s ago`}
            </small>
          </div>
        )}
      </div>

      {isSharingActive && location ? (
        <div className="guardian-active-layout">
          <div className="guardian-telemetry-strip">
            <div className="strip-item">
              <span className="strip-label">Current Address / Landmark</span>
              <strong className="strip-val text-truncate" title={location.address}>
                {location.address ||
                  `${location.latitude.toFixed(5)}°, ${location.longitude.toFixed(5)}°`}
              </strong>
            </div>

            <div className="strip-item">
              <span className="strip-label">GPS Precision</span>
              <strong className="strip-val">
                ±{Math.round(location.accuracy || 10)} meters
              </strong>
            </div>

            <div className="strip-item">
              <span className="strip-label">Movement / Speed</span>
              <strong className="strip-val">
                {location.speed && location.speed > 0.5
                  ? `Moving (${(location.speed * 3.6).toFixed(1)} km/h)`
                  : "Stationary / Paused"}
              </strong>
            </div>

            <div className="strip-item">
              <span className="strip-label">Coordinates</span>
              <strong className="strip-val">
                {location.latitude.toFixed(5)}°, {location.longitude.toFixed(5)}°
              </strong>
            </div>
          </div>

          <div className="guardian-map-holder">
            <LiveLocationMap
              latitude={location.latitude}
              longitude={location.longitude}
              accuracy={location.accuracy}
              userName={targetUserName}
              isSharing={isSharingActive}
              isEmergency={isEmergency}
              height={380}
            />
          </div>

          <div className="guardian-action-bar">
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="guardian-action-btn primary"
            >
              🧭 Get Directions (Google Maps)
            </a>

            <a href={callUserUrl} className="guardian-action-btn secondary">
              📞 Call {targetUserName.split(" ")[0]}
            </a>

            <button
              type="button"
              className="guardian-action-btn outline"
              onClick={() => setShowHistory((prev) => !prev)}
            >
              {showHistory
                ? "Hide SOS History"
                : `📜 SOS History (${history.length})`}
            </button>
          </div>
        </div>
      ) : (
        <div className="guardian-empty-state">
          <div className="empty-radar-icon">📡</div>
          <h3>Location Sharing is Currently Paused</h3>
          <p>
            {targetUserName} has not enabled live location sharing or has
            temporarily paused it. Live location tracking will automatically turn
            on if an SOS emergency is triggered.
          </p>

          <div className="empty-actions">
            <button
              type="button"
              className={`primary-button ${
                pingState === "sent" ? "btn-pending" : ""
              }`}
              onClick={handleRequestPing}
              disabled={pingState === "sent"}
            >
              {pingState === "sent"
                ? `⏳ Request Sent! Waiting for ${targetUserName.split(" ")[0]}...`
                : pingState === "accepted"
                ? `✓ ${targetUserName.split(" ")[0]} Accepted! Loading...`
                : pingState === "declined"
                ? `✕ Request Declined by ${targetUserName.split(" ")[0]}`
                : `🔔 Ping ${targetUserName.split(" ")[0]} to Request Location`}
            </button>

            <button
              type="button"
              className="dark-button"
              onClick={refreshLocation}
            >
              🔄 Refresh Status
            </button>

            {history.length > 0 && (
              <button
                type="button"
                className="dark-button"
                onClick={() => setShowHistory((prev) => !prev)}
              >
                {showHistory
                  ? "Hide 30-Day SOS History"
                  : `📜 View 30-Day SOS History (${history.length})`}
              </button>
            )}
          </div>

          {pingState === "sent" && (
            <div className="ping-status-feedback">
              <span className="feedback-spinner">⏳</span>
              <small>
                A location request prompt has been delivered to{" "}
                {targetUserName}&apos;s dashboard. Waiting for confirmation...
              </small>
            </div>
          )}

          {pingState === "declined" && (
            <div className="ping-status-feedback error">
              <span>⚠️</span>
              <small>
                {targetUserName} declined the location request at this time.
              </small>
            </div>
          )}

          {location && (
            <div className="last-known-box">
              <span className="last-known-title">Last Known Position</span>
              <p>
                <strong>{location.address || "Recorded location"}</strong>
              </p>
              <small>
                Timestamp: {new Date(location.timestamp).toLocaleString()} (±
                {Math.round(location.accuracy || 10)}m)
              </small>
              <div style={{ marginTop: 10 }}>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="last-known-link"
                >
                  View Last Known Position on Google Maps ↗
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {showHistory && history.length > 0 && (
        <div className="route-history-panel" style={{ marginTop: 18 }}>
          <h4>
            SOS Route Breadcrumbs — Last 30 Days ({history.length} pings, auto-purged after 1 month)
          </h4>
          <div className="history-list">
            {history.map((item, idx) => (
              <div key={idx} className="history-row">
                <span className="history-dot" />
                <div className="history-details">
                  <strong>
                    {item.address ||
                      `${item.latitude.toFixed(4)}°, ${item.longitude.toFixed(4)}°`}
                  </strong>
                  <span className="history-time">
                    {new Date(item.timestamp).toLocaleString()} • ±
                    {Math.round(item.accuracy || 10)}m precision
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
