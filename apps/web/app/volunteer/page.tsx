"use client";

import EnableAlertsButton from "../../components/EnableAlertsButton";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import LiveLocationMap from "../../components/LiveLocationMap";
import VolunteerProfileSettingsModal from "../../components/VolunteerProfileSettingsModal";
import {
  AuthUser,
  fetchUserProfile,
  getAuth,
  isProfileComplete,
  logout,
  requestBackendApi,
  resolveBackendBaseUrl,
  updateVolunteerAvailability,
  withAuthToken,
} from "../../lib/auth";
import { applyTheme, getSavedTheme } from "../../lib/contactsService";
import {
  fetchSosLocationHistory,
  LiveLocationUpdate,
} from "../../lib/locationService";

interface NearbySosAlert {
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

export default function VolunteerDashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [volunteerUser, setVolunteerUser] = useState<AuthUser | null>(null);
  const [isAvailable, setIsAvailable] = useState(true);
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [isProfileSettingsOpen, setIsProfileSettingsOpen] = useState(false);

  const [nearbyAlerts, setNearbyAlerts] = useState<NearbySosAlert[]>([]);
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [refreshingAlerts, setRefreshingAlerts] = useState(false);
  const [volunteerCoords, setVolunteerCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [routeHistory, setRouteHistory] = useState<LiveLocationUpdate[]>([]);

  const coordsRef = useRef(volunteerCoords);
  useEffect(() => {
    coordsRef.current = volunteerCoords;
  }, [volunteerCoords]);

  const fetchNearbyAlerts = useCallback(async () => {
    setRefreshingAlerts(true);
    try {
      const coords = coordsRef.current;
      const query = coords
        ? `?lat=${encodeURIComponent(coords.latitude)}&lng=${encodeURIComponent(
            coords.longitude
          )}`
        : "";
      const res = await requestBackendApi(`/api/sos/nearby${query}`);
      if (res.ok && res.data?.success && Array.isArray(res.data.alerts)) {
        const list: NearbySosAlert[] = res.data.alerts;
        setNearbyAlerts(list);
        setSelectedAlertId((prev) =>
          prev && list.some((a) => a.alertId === prev)
            ? prev
            : list[0]?.alertId || null
        );
      }
    } finally {
      setRefreshingAlerts(false);
    }
  }, []);

  useEffect(() => {
    const auth = getAuth();

    if (!auth || auth.role !== "volunteer") {
      router.replace("/login");
      return;
    }

    setVolunteerUser(auth.user);
    setIsAvailable(auth.user.isAvailable !== false);
    applyTheme(getSavedTheme());

    fetchUserProfile(auth.user.id)
      .then((fresh) => {
        if (fresh) {
          setVolunteerUser(fresh);
          if (typeof fresh.isAvailable === "boolean") {
            setIsAvailable(fresh.isAvailable);
          }
          if (!isProfileComplete(fresh)) {
            setIsProfileSettingsOpen(true);
          }
        }
      })
      .catch(() => {});

    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setVolunteerCoords({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
          void requestBackendApi("/api/volunteer/location", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            }),
          });
        },
        () => {},
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
      );
    }

    setLoading(false);
  }, [router]);

  // Keep the server's copy of this volunteer's position fresh so nearby alerts can reach them
  useEffect(() => {
    if (!volunteerUser || !isAvailable) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    const send = () =>
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          void requestBackendApi("/api/volunteer/location", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            }),
          });
        },
        () => {},
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
      );
    const id = window.setInterval(send, 60000);
    return () => window.clearInterval(id);
  }, [volunteerUser, isAvailable]);

  // Live SSE stream, BroadcastChannel, and periodic sync for nearby active SOS alerts
  useEffect(() => {
    if (!volunteerUser || !isAvailable) {
      setNearbyAlerts([]);
      setSelectedAlertId(null);
      return;
    }

    let cancelled = false;
    fetchNearbyAlerts();

    let eventSource: EventSource | null = null;
    if (typeof EventSource !== "undefined") {
      try {
        const streamBase = resolveBackendBaseUrl(true);
        const query = volunteerCoords
          ? `?lat=${encodeURIComponent(
              volunteerCoords.latitude
            )}&lng=${encodeURIComponent(volunteerCoords.longitude)}`
          : "";
        eventSource = new EventSource(
          withAuthToken(`${streamBase}/api/sos/nearby/stream${query}`)
        );
        eventSource.onmessage = (event) => {
          if (cancelled) return;
          try {
            const parsed = JSON.parse(event.data);
            if (
              parsed?.type === "ACTIVE_ALERTS_SYNC" &&
              Array.isArray(parsed.alerts)
            ) {
              setNearbyAlerts(parsed.alerts);
              setSelectedAlertId((prev) =>
                prev && parsed.alerts.some((a: NearbySosAlert) => a.alertId === prev)
                  ? prev
                  : parsed.alerts[0]?.alertId || null
              );
            } else if (
              (parsed?.type === "SOS_TRIGGERED" ||
                parsed?.type === "SOS_UPDATED") &&
              parsed.alert
            ) {
              const incoming: NearbySosAlert = parsed.alert;
              setNearbyAlerts((prev) => {
                const others = prev.filter(
                  (a) =>
                    a.alertId !== incoming.alertId &&
                    a.userId !== incoming.userId
                );
                return [incoming, ...others];
              });
              setSelectedAlertId((prev) => prev || incoming.alertId);
            } else if (parsed?.type === "SOS_LOCATION_UPDATED" && parsed.userId) {
              setNearbyAlerts((prev) =>
                prev.map((a) =>
                  a.userId === parsed.userId
                    ? { ...a, location: parsed.location }
                    : a
                )
              );
            } else if (parsed?.type === "SOS_ENDED" && parsed.payload?.userId) {
              const endedUserId = parsed.payload.userId;
              setNearbyAlerts((prev) => {
                const remaining = prev.filter((a) => a.userId !== endedUserId);
                setSelectedAlertId((curr) =>
                  curr && remaining.some((a) => a.alertId === curr)
                    ? curr
                    : remaining[0]?.alertId || null
                );
                return remaining;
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

    let channel: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      try {
        channel = new BroadcastChannel("safeher_location_channel");
        channel.onmessage = (ev) => {
          if (cancelled) return;
          if (ev.data?.type === "LOCATION_UPDATED" && ev.data?.payload?.isEmergency) {
            fetchNearbyAlerts();
          }
        };
      } catch {
        channel = null;
      }
    }

    const pollInterval = setInterval(() => {
      fetchNearbyAlerts();
    }, 5000);

    return () => {
      cancelled = true;
      eventSource?.close();
      channel?.close();
      clearInterval(pollInterval);
    };
  }, [volunteerUser, isAvailable, volunteerCoords, fetchNearbyAlerts]);

  const selectedAlert =
    nearbyAlerts.find((a) => a.alertId === selectedAlertId) ||
    nearbyAlerts[0] ||
    null;

  useEffect(() => {
    setShowHistory(false);
    setRouteHistory([]);
    if (!selectedAlert?.userId) return;
    fetchSosLocationHistory(selectedAlert.userId).then((hist) => {
      setRouteHistory(hist);
    });
  }, [selectedAlert?.userId, selectedAlert?.alertId]);

  useEffect(() => {
    const ts = selectedAlert?.location?.timestamp || selectedAlert?.triggeredAt;
    if (!ts) {
      setSecondsAgo(0);
      return;
    }
    const updateDiff = () => {
      const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
      setSecondsAgo(Math.max(0, diff));
    };
    updateDiff();
    const timer = setInterval(updateDiff, 1000);
    return () => clearInterval(timer);
  }, [selectedAlert?.location?.timestamp, selectedAlert?.triggeredAt]);

  async function handleToggleAvailability() {
    setAvailabilityError(null);
    if (!isProfileComplete(volunteerUser)) {
      setAvailabilityError(
        "Please complete your profile (Full Name, Age, Occupation, Address) before changing availability."
      );
      setIsProfileSettingsOpen(true);
      return;
    }

    const next = !isAvailable;
    setAvailabilitySaving(true);
    const res = await updateVolunteerAvailability(next);
    setAvailabilitySaving(false);

    if (res.success && typeof res.isAvailable === "boolean") {
      setIsAvailable(res.isAvailable);
      setVolunteerUser((prev) =>
        prev ? { ...prev, isAvailable: res.isAvailable } : prev
      );
    } else {
      setAvailabilityError(res.error || "Unable to update availability.");
    }
  }

  function handleLogout() {
    logout();
    router.replace("/");
  }

  if (loading || !volunteerUser) {
    return (
      <main className="auth-page">
        <h2>Loading SafeHer...</h2>
      </main>
    );
  }

  const firstName = volunteerUser.name.split(" ")[0] || volunteerUser.name;
  const profileReady = isProfileComplete(volunteerUser);
  const activeLoc = selectedAlert?.location || null;
  const hasCoords =
    Boolean(activeLoc) &&
    typeof activeLoc?.latitude === "number" &&
    typeof activeLoc?.longitude === "number";
  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${activeLoc!.latitude},${activeLoc!.longitude}`
    : "#";
  const callUserUrl = selectedAlert?.userPhone
    ? `tel:${selectedAlert.userPhone.replace(/[^0-9+]/g, "")}`
    : "#";

  return (
    <main className="dashboard">
      <header className="dashboard-header">
        <div>
          <div className="logo">
            Safe<span>Her</span>
          </div>

          <div className="tagline">Volunteer dashboard</div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="profile-icon-btn"
            onClick={() => setIsProfileSettingsOpen(true)}
            title="Volunteer Profile & Settings"
          >
            <span className="profile-btn-avatar">🤝</span>
            <span className="profile-btn-name">{firstName}</span>
            <span className="profile-btn-gear">⚙️</span>
          </button>

          <EnableAlertsButton />

          <button className="logout" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      <div className="dashboard-main">
        <h1 className="dashboard-title">Welcome, {firstName}</h1>

        <p className="dashboard-subtitle">
          Help people nearby during emergencies ({volunteerUser.phoneNumber}).
        </p>

        {!profileReady && (
          <div className="mandatory-profile-banner">
            <div>
              <strong>Complete Your Volunteer Profile</strong>
              <p>
                Every new joinee must complete Full Name, Age, Occupation, and
                Address before using SafeHer volunteer services.
              </p>
            </div>
            <button
              type="button"
              className="primary-button sm"
              onClick={() => setIsProfileSettingsOpen(true)}
            >
              Complete Profile ➜
            </button>
          </div>
        )}

        <div className="protected-card">
          <div className="protected-icon">🤝</div>

          <div>
            <strong>
              Volunteer status:{" "}
              {isAvailable ? "Available for Alerts" : "Currently Unavailable"}
            </strong>

            <p>
              {[
                volunteerUser.occupation || null,
                volunteerUser.age ? `Age ${volunteerUser.age}` : null,
                volunteerUser.address || null,
              ]
                .filter(Boolean)
                .join(" • ") || "Complete your profile details to activate alerts."}
            </p>
          </div>

          <div className={`status-dot ${isAvailable ? "" : "inactive"}`} />
        </div>

        {isAvailable && nearbyAlerts.length > 0 && (
          <section className="volunteer-sos-switcher-panel">
            <div className="wards-switcher-header">
              <div>
                <h2>
                  🚨 Active Nearby SOS Alerts ({nearbyAlerts.length})
                </h2>
                <p>
                  {nearbyAlerts.length > 1
                    ? "Select an emergency alert below to inspect the user's details and live GPS location."
                    : "A nearby SafeHer user needs immediate assistance. User details and live GPS location are shown below."}
                </p>
              </div>
              <button
                type="button"
                className="dark-button sm"
                disabled={refreshingAlerts}
                onClick={fetchNearbyAlerts}
              >
                {refreshingAlerts ? "Checking..." : "🔄 Refresh Alerts"}
              </button>
            </div>

            <div className="wards-switcher-grid">
              {nearbyAlerts.map((alert) => {
                const isSelected = selectedAlert?.alertId === alert.alertId;
                return (
                  <button
                    key={alert.alertId}
                    type="button"
                    aria-pressed={isSelected}
                    className={`ward-switch-card emergency ${
                      isSelected ? "active" : ""
                    }`}
                    onClick={() => setSelectedAlertId(alert.alertId)}
                  >
                    <div className="ward-switch-top">
                      <div className="ward-switch-identity">
                        <strong>👤 {alert.userName}</strong>
                        <span>
                          {alert.userPhone || "Phone unavailable"}
                          {alert.distanceKm !== null
                            ? ` • ${alert.distanceKm} km away`
                            : ""}
                        </span>
                      </div>
                      <span className="ward-status-pill sos">🚨 SOS ACTIVE</span>
                    </div>
                    {alert.location?.address && (
                      <div className="ward-switch-address">
                        📌 {alert.location.address}
                      </div>
                    )}
                    <div className="ward-switch-meta">
                      <span>
                        Triggered{" "}
                        {new Date(alert.triggeredAt).toLocaleTimeString()}
                      </span>
                      <span className="ward-switch-cta">
                        {isSelected ? "✓ Viewing Location" : "View SOS ➜"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <div className="dashboard-grid">
          <div className="guardian-live-panel">
            {!isAvailable ? (
              <div className="guardian-empty-state">
                <div className="empty-radar-icon">⏸️</div>
                <h3>Volunteer Alerts Are Paused</h3>
                <p>
                  Switch your status to &ldquo;Available&rdquo; to receive live
                  nearby SOS alerts, user details, and GPS coordinates.
                </p>
                <button
                  type="button"
                  className="primary-button"
                  style={{ marginTop: 14 }}
                  onClick={handleToggleAvailability}
                  disabled={availabilitySaving}
                >
                  Go Available Now ➜
                </button>
              </div>
            ) : selectedAlert ? (
              <>
                <div className="guardian-emergency-alert">
                  <div className="alert-badge-pulse">
                    🚨 NEARBY EMERGENCY SOS
                  </div>
                  <h3>{selectedAlert.userName.toUpperCase()} NEEDS HELP!</h3>
                  <p>
                    Triggered at{" "}
                    {new Date(selectedAlert.triggeredAt).toLocaleTimeString()}
                    {selectedAlert.distanceKm !== null
                      ? ` • Approx. ${selectedAlert.distanceKm} km from your location`
                      : ""}
                    {selectedAlert.helplineDispatched
                      ? ` • Helpline ${selectedAlert.helplineNumber} dispatched`
                      : " • Live SOS broadcast active"}
                  </p>
                  <div className="emergency-quick-actions">
                    {selectedAlert.userPhone && (
                      <a href={callUserUrl} className="primary-button alert-action">
                        📞 Call {selectedAlert.userName.split(" ")[0]}
                      </a>
                    )}
                    {hasCoords && (
                      <a
                        href={directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dark-button alert-action"
                      >
                        🧭 Navigate to User
                      </a>
                    )}
                    <a href="tel:112" className="danger-button alert-action">
                      🛡️ Call Police (112)
                    </a>
                  </div>
                </div>

                {/* User Details Card */}
                <div className="volunteer-user-details-card">
                  <div className="volunteer-user-details-header">
                    <strong>👤 User Details</strong>
                    <span className="ward-status-pill sos">
                      {selectedAlert.helplineDispatched
                        ? `Helpline ${selectedAlert.helplineNumber} Dispatched`
                        : "Active SOS"}
                    </span>
                  </div>
                  <div className="volunteer-user-details-grid">
                    <div>
                      <span className="strip-label">Full Name</span>
                      <strong className="strip-val">{selectedAlert.userName}</strong>
                    </div>
                    <div>
                      <span className="strip-label">Mobile Number</span>
                      <strong className="strip-val">
                        {selectedAlert.userPhone || "Not provided"}
                      </strong>
                    </div>
                    <div>
                      <span className="strip-label">Age &amp; Occupation</span>
                      <strong className="strip-val">
                        {[
                          selectedAlert.userAge
                            ? `Age ${selectedAlert.userAge}`
                            : null,
                          selectedAlert.userOccupation || null,
                        ]
                          .filter(Boolean)
                          .join(" • ") || "Not specified"}
                      </strong>
                    </div>
                    <div>
                      <span className="strip-label">Registered Address</span>
                      <strong
                        className="strip-val text-truncate"
                        title={selectedAlert.userAddress}
                      >
                        {selectedAlert.userAddress || "Not specified"}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="guardian-monitor-header" style={{ marginTop: 14 }}>
                  <div>
                    <div className="guardian-title-row">
                      <h2>Live SOS Location</h2>
                      <span className="live-tag tag-emergency">
                        <span className="live-tag-dot" />
                        EMERGENCY BROADCAST
                      </span>
                    </div>
                    <p className="panel-sub">
                      Real-time GPS position for {selectedAlert.userName}.
                    </p>
                  </div>

                  <div className="freshness-indicator">
                    <span className="ping-dot" />
                    <small>
                      {secondsAgo === 0 ? "Live ping" : `Updated ${secondsAgo}s ago`}
                    </small>
                  </div>
                </div>

                {hasCoords && activeLoc ? (
                  <div className="guardian-active-layout">
                    <div className="guardian-telemetry-strip">
                      <div className="strip-item">
                        <span className="strip-label">Current Area / Landmark</span>
                        <strong
                          className="strip-val text-truncate"
                          title={activeLoc.address}
                        >
                          {activeLoc.address ||
                            `${activeLoc.latitude.toFixed(5)}°, ${activeLoc.longitude.toFixed(5)}°`}
                        </strong>
                      </div>
                      <div className="strip-item">
                        <span className="strip-label">GPS Precision</span>
                        <strong className="strip-val">
                          ±{Math.round(activeLoc.accuracy || 10)} meters
                        </strong>
                      </div>
                      <div className="strip-item">
                        <span className="strip-label">Movement / Speed</span>
                        <strong className="strip-val">
                          {activeLoc.speed && activeLoc.speed > 0.5
                            ? `Moving (${(activeLoc.speed * 3.6).toFixed(1)} km/h)`
                            : "Stationary / SOS"}
                        </strong>
                      </div>
                      <div className="strip-item">
                        <span className="strip-label">Coordinates</span>
                        <strong className="strip-val">
                          {activeLoc.latitude.toFixed(5)}°,{" "}
                          {activeLoc.longitude.toFixed(5)}°
                        </strong>
                      </div>
                    </div>

                    <div className="guardian-map-holder">
                      <LiveLocationMap
                        latitude={activeLoc.latitude}
                        longitude={activeLoc.longitude}
                        accuracy={activeLoc.accuracy}
                        userName={selectedAlert.userName}
                        isSharing={true}
                        isEmergency={true}
                        height={360}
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
                      {selectedAlert.userPhone && (
                        <a
                          href={callUserUrl}
                          className="guardian-action-btn secondary"
                        >
                          📞 Call {selectedAlert.userName.split(" ")[0]}
                        </a>
                      )}
                      {routeHistory.length > 0 && (
                        <button
                          type="button"
                          className="guardian-action-btn outline"
                          onClick={() => setShowHistory((prev) => !prev)}
                        >
                          {showHistory
                            ? "Hide SOS Trail"
                            : `📜 SOS Trail (${routeHistory.length})`}
                        </button>
                      )}
                    </div>

                    {showHistory && routeHistory.length > 0 && (
                      <div className="route-history-panel" style={{ marginTop: 16 }}>
                        <h4>
                          Live SOS Route Breadcrumbs ({routeHistory.length} points)
                        </h4>
                        <div className="history-list">
                          {routeHistory.map((item, idx) => (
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
                ) : (
                  <div className="guardian-empty-state">
                    <div className="empty-radar-icon">📡</div>
                    <h3>Waiting for GPS Coordinates</h3>
                    <p>
                      {selectedAlert.userName} triggered SOS, and we are awaiting
                      their first GPS fix.
                      {selectedAlert.userAddress
                        ? ` Registered address: ${selectedAlert.userAddress}.`
                        : ""}
                    </p>
                    <button
                      type="button"
                      className="dark-button"
                      style={{ marginTop: 12 }}
                      onClick={fetchNearbyAlerts}
                    >
                      🔄 Refresh Location
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="guardian-empty-state">
                <div className="empty-radar-icon">📡</div>
                <h3>No Active Nearby Emergencies</h3>
                <p>
                  You are online and ready to respond. Whenever a nearby user
                  triggers an SOS alert, their details and live GPS location
                  will appear here automatically.
                </p>
                <button
                  type="button"
                  className="dark-button"
                  style={{ marginTop: 14 }}
                  disabled={refreshingAlerts}
                  onClick={fetchNearbyAlerts}
                >
                  {refreshingAlerts ? "Checking..." : "🔄 Check Nearby Alerts"}
                </button>
              </div>
            )}
          </div>

          <div className="panel">
            <h2>Your availability</h2>

            <p>Control whether you receive nearby emergency alerts.</p>

            {availabilityError && (
              <div className="auth-alert error">
                <span>⚠️</span> {availabilityError}
              </div>
            )}

            <button
              type="button"
              className={isAvailable ? "primary-button" : "dark-button"}
              style={{ marginTop: 20 }}
              disabled={availabilitySaving}
              onClick={handleToggleAvailability}
            >
              {availabilitySaving
                ? "Updating..."
                : isAvailable
                ? "✓ Available (Tap to Pause)"
                : "Paused (Tap to Go Available)"}
            </button>

            <div className="alert-item">
              <div className={`alert-status ${isAvailable ? "" : "inactive"}`} />

              <div>
                <strong>
                  {!isAvailable
                    ? "Volunteer alerts paused"
                    : nearbyAlerts.length > 0
                    ? `🚨 ${nearbyAlerts.length} active SOS alert${
                        nearbyAlerts.length > 1 ? "s" : ""
                      } nearby`
                    : "Listening for nearby emergencies"}
                </strong>

                <p>
                  {!isAvailable
                    ? "Switch back to Available whenever you are ready to respond."
                    : nearbyAlerts.length > 0
                    ? `Viewing ${selectedAlert?.userName}'s live coordinates and contact details.`
                    : "We'll notify you immediately when a nearby SOS occurs."}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <VolunteerProfileSettingsModal
        isOpen={isProfileSettingsOpen}
        onClose={() => setIsProfileSettingsOpen(false)}
        onLogout={handleLogout}
        onProfileUpdated={(updated) => setVolunteerUser(updated)}
        onToggleAvailability={handleToggleAvailability}
        isAvailable={isAvailable}
        volunteerUser={volunteerUser}
      />
    </main>
  );
}
