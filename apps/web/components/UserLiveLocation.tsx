"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import LiveLocationMap from "./LiveLocationMap";
import { getAuth, requestBackendApi } from "../lib/auth";
import {
  LiveLocationUpdate,
  LocationRequestEvent,
  GuardianInfo,
  DEFAULT_COORDINATES,
  DEFAULT_GUARDIAN,
  getSavedGuardian,
  saveGuardianInfo,
  getStoredLocation,
  persistLocation,
  setLocationSharing,
  reverseGeocode,
  getPendingLocationRequest,
  respondToLocationRequest,
  clearLocationRequest,
  subscribeToLocationRequests,
} from "../lib/locationService";
import {
  getPrimaryContact,
  getTrustedContacts,
  saveTrustedContacts,
  subscribeToContacts,
  MAX_CONTACTS,
} from "../lib/contactsService";

interface UserLiveLocationProps {
  userId?: string;
  userName?: string;
  userPhone?: string;
  isSosTriggered?: boolean;
  onOpenGuardianModal?: () => void;
}

export default function UserLiveLocation({
  userId: propUserId,
  userName: propUserName,
  userPhone: propUserPhone,
  isSosTriggered = false,
  onOpenGuardianModal,
}: UserLiveLocationProps) {
  const authUser = getAuth()?.user;
  const userId = propUserId || authUser?.id || "user-1";
  const userName = propUserName || authUser?.name || "SafeHer User";
  const userPhone = propUserPhone || authUser?.phoneNumber || "";
  const firstName = userName.split(" ")[0] || userName;

  const [isSharing, setIsSharing] = useState<boolean>(true);
  const [isTracking, setIsTracking] = useState<boolean>(true);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [location, setLocation] = useState<LiveLocationUpdate>({
    userId,
    userName,
    userPhone,
    latitude: DEFAULT_COORDINATES.latitude,
    longitude: DEFAULT_COORDINATES.longitude,
    accuracy: DEFAULT_COORDINATES.accuracy,
    address: DEFAULT_COORDINATES.address,
    timestamp: new Date().toISOString(),
    isSharing: true,
    isEmergency: isSosTriggered,
  });

  const [guardian, setGuardian] = useState<GuardianInfo | null>(() => {
    const primary = getPrimaryContact(userId);
    if (primary) {
      return {
        name: primary.name,
        phone: primary.phone,
        relationship: primary.relationship,
      };
    }
    const saved = getSavedGuardian(userId);
    return saved.phone ? saved : null;
  });
  const [isEditingGuardian, setIsEditingGuardian] = useState(false);
  const [guardianForm, setGuardianForm] = useState<GuardianInfo>(
    guardian || { name: "", phone: "", relationship: "Father" }
  );
  const [guardianError, setGuardianError] = useState<string | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [incomingRequest, setIncomingRequest] =
    useState<LocationRequestEvent | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const simTimerRef = useRef<NodeJS.Timeout | null>(null);
  const simStepRef = useRef(0);
  const prevSosRef = useRef<boolean>(isSosTriggered);

  const isEmergency = Boolean(isSosTriggered);

  // Keep track of how many seconds ago location was updated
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

  // Load initial stored location, contacts, and pending guardian ping requests
  useEffect(() => {
    const stored = getStoredLocation(userId);
    if (stored) {
      const hydrated: LiveLocationUpdate = {
        ...stored,
        userId,
        userName,
        userPhone,
        isEmergency: isSosTriggered,
      };
      setLocation(hydrated);
      setIsSharing(stored.isSharing);
      if (stored.isSharing || isSosTriggered) {
        persistLocation(hydrated);
      }
    } else {
      persistLocation({
        userId,
        userName,
        userPhone,
        latitude: DEFAULT_COORDINATES.latitude,
        longitude: DEFAULT_COORDINATES.longitude,
        accuracy: DEFAULT_COORDINATES.accuracy,
        address: DEFAULT_COORDINATES.address,
        timestamp: new Date().toISOString(),
        isSharing: true,
        isEmergency: isSosTriggered,
      });
    }

    const syncPrimary = (contactsList: ReturnType<typeof getTrustedContacts>) => {
      const p = contactsList.find((c) => c.isPrimary) || contactsList[0];
      if (p) {
        const info = {
          name: p.name,
          phone: p.phone,
          relationship: p.relationship,
        };
        setGuardian(info);
        setGuardianForm(info);
      } else {
        setGuardian(null);
      }
    };

    syncPrimary(getTrustedContacts(userId));

    const unsubContacts = subscribeToContacts((contactsList) => {
      syncPrimary(contactsList);
    }, userId);

    const pending = getPendingLocationRequest(userId);
    if (pending) {
      setIncomingRequest(pending);
    }

    // Also poll backend once/periodically for cross-device guardian request pings
    const checkBackendPing = () => {
      requestBackendApi(`/api/location/request-ping/${encodeURIComponent(userId)}`)
        .then((res) => {
          const json = res.ok ? res.data : null;
          if (json?.success && json.data && json.data.status === "pending") {
            setIncomingRequest(json.data);
          }
        })
        .catch(() => {});
    };
    checkBackendPing();
    const pingTimer = setInterval(checkBackendPing, 5000);

    const unsubRequests = subscribeToLocationRequests(
      (req) => {
        setIncomingRequest(req);
      },
      undefined,
      userId
    );

    return () => {
      clearInterval(pingTimer);
      unsubRequests();
      unsubContacts();
    };
  }, [userId, userName, userPhone]);

  // Sync emergency status when SOS triggers OR gets cancelled
  useEffect(() => {
    if (isSosTriggered) {
      setIsSharing(true);
      setLocation((prev: LiveLocationUpdate) => {
        const updated: LiveLocationUpdate = {
          ...prev,
          userId,
          userName,
          userPhone,
          isSharing: true,
          isEmergency: true,
          timestamp: new Date().toISOString(),
        };
        persistLocation(updated);
        return updated;
      });
    } else if (prevSosRef.current && !isSosTriggered) {
      setLocation((prev: LiveLocationUpdate) => {
        const updated: LiveLocationUpdate = {
          ...prev,
          userId,
          userName,
          userPhone,
          isEmergency: false,
          timestamp: new Date().toISOString(),
        };
        persistLocation(updated);
        return updated;
      });
    }
    prevSosRef.current = isSosTriggered;
  }, [isSosTriggered, userId, userName, userPhone]);

  // Process a new position from Geolocation or Simulation
  const handlePositionUpdate = useCallback(
    async (coords: {
      latitude: number;
      longitude: number;
      accuracy?: number;
      speed?: number | null;
      heading?: number | null;
    }) => {
      setGeoError(null);

      const addr = await reverseGeocode(coords.latitude, coords.longitude);

      setLocation((prev: LiveLocationUpdate) => {
        const update: LiveLocationUpdate = {
          ...prev,
          userId,
          userName,
          userPhone,
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy || 10,
          speed: coords.speed ?? (coords.speed === null ? null : 0),
          heading: coords.heading ?? null,
          address: addr || prev.address,
          timestamp: new Date().toISOString(),
          isSharing,
          isEmergency: isSosTriggered,
          guardianName: guardian?.name || DEFAULT_GUARDIAN.name,
          guardianPhone: guardian?.phone || "",
        };

        persistLocation(update);
        return update;
      });
    },
    [isSharing, isSosTriggered, userId, userName, userPhone, guardian?.name, guardian?.phone]
  );

  // Real browser geolocation watcher
  useEffect(() => {
    if (!isTracking || isSimulating) {
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!("geolocation" in navigator)) {
      setGeoError(
        "Geolocation is not supported by your browser. Using simulated location."
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handlePositionUpdate({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
        });
      },
      (err) => {
        console.warn("Initial geolocation error:", err.message);
        setGeoError(
          err.code === 1
            ? "Location permission was denied. You can enable 'Simulation Mode' below to test live location."
            : `Location unavailable: ${err.message}`
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        handlePositionUpdate({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
        });
      },
      (err) => {
        console.warn("Watch position error:", err.message);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 3000 }
    );

    watchIdRef.current = watchId;

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [isTracking, isSimulating, handlePositionUpdate]);

  // Demo Movement Simulation
  useEffect(() => {
    if (!isSimulating) {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      return;
    }

    const simPath = [
      { lat: 28.6139, lng: 77.209, addr: "Connaught Place Radial Rd 1, New Delhi" },
      { lat: 28.6146, lng: 77.2098, addr: "Inner Circle, Block B, Connaught Place" },
      { lat: 28.6155, lng: 77.2105, addr: "Near Rajiv Chowk Metro Gate 3" },
      { lat: 28.6162, lng: 77.2112, addr: "Barakhamba Road, Connaught Place" },
      { lat: 28.6169, lng: 77.2119, addr: "Near Tolstoy Marg Junction" },
      { lat: 28.616, lng: 77.2125, addr: "Janpath Road, Safe Commercial District" },
      { lat: 28.6148, lng: 77.2114, addr: "Connaught Place Outer Circle" },
      { lat: 28.6139, lng: 77.209, addr: "Connaught Place Central Park" },
    ];

    simTimerRef.current = setInterval(() => {
      simStepRef.current = (simStepRef.current + 1) % simPath.length;
      const point = simPath[simStepRef.current];

      const jitterLat = (Math.random() - 0.5) * 0.0001;
      const jitterLng = (Math.random() - 0.5) * 0.0001;

      const updatedLat = point.lat + jitterLat;
      const updatedLng = point.lng + jitterLng;

      setLocation((prev: LiveLocationUpdate) => {
        const update: LiveLocationUpdate = {
          ...prev,
          userId,
          userName,
          userPhone,
          latitude: updatedLat,
          longitude: updatedLng,
          accuracy: 5 + Math.floor(Math.random() * 6),
          speed: 1.1 + Math.random() * 0.6,
          heading: 45 + simStepRef.current * 40,
          address: point.addr,
          timestamp: new Date().toISOString(),
          isSharing,
          isEmergency: isSosTriggered,
        };
        persistLocation(update);
        return update;
      });
    }, 3500);

    return () => {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
    };
  }, [isSimulating, isSharing, isSosTriggered, userId, userName, userPhone]);

  async function handleToggleSharing() {
    const nextState = !isSharing;
    setIsSharing(nextState);
    await setLocationSharing(nextState, {
      id: userId,
      name: userName,
      phoneNumber: userPhone,
    });

    setLocation((prev: LiveLocationUpdate) => {
      const updated: LiveLocationUpdate = {
        ...prev,
        userId,
        userName,
        userPhone,
        isSharing: nextState,
        timestamp: new Date().toISOString(),
      };
      persistLocation(updated);
      return updated;
    });
  }

  async function handleAcceptLocationRequest() {
    respondToLocationRequest(true, userId);
    setIsSharing(true);
    await setLocationSharing(true, {
      id: userId,
      name: userName,
      phoneNumber: userPhone,
    });

    setLocation((prev: LiveLocationUpdate) => {
      const updated: LiveLocationUpdate = {
        ...prev,
        userId,
        userName,
        userPhone,
        isSharing: true,
        timestamp: new Date().toISOString(),
      };
      persistLocation(updated);
      return updated;
    });

    setIncomingRequest(null);
    clearLocationRequest(userId);
  }

  function handleDeclineLocationRequest() {
    respondToLocationRequest(false, userId);
    setIncomingRequest(null);
    clearLocationRequest(userId);
  }

  async function handleSaveGuardian(e: React.FormEvent) {
    e.preventDefault();
    setGuardianError(null);

    const existingContacts = getTrustedContacts(userId);
    const targetDigits = guardianForm.phone.replace(/\D/g, "").slice(-10);
    const existingIdx = existingContacts.findIndex(
      (c) =>
        targetDigits.length >= 10 &&
        c.phone.replace(/\D/g, "").slice(-10) === targetDigits
    );

    let saveResult: { success: boolean; error?: string } = { success: true };
    if (existingIdx >= 0) {
      const updatedList = existingContacts.map((c, idx) =>
        idx === existingIdx
          ? {
              ...c,
              name: guardianForm.name.trim(),
              phone: guardianForm.phone.trim(),
              relationship: guardianForm.relationship.trim() || "Guardian",
              isPrimary: true,
            }
          : { ...c, isPrimary: false }
      );
      saveResult = await saveTrustedContacts(updatedList, userId);
    } else if (existingContacts.length < MAX_CONTACTS) {
      const updatedList = existingContacts
        .map((c) => ({ ...c, isPrimary: false }))
        .concat({
          id: "contact_" + Date.now(),
          name: guardianForm.name.trim(),
          phone: guardianForm.phone.trim(),
          relationship: guardianForm.relationship.trim() || "Guardian",
          isPrimary: true,
        });
      saveResult = await saveTrustedContacts(updatedList, userId);
    } else {
      setGuardianError(
        `Maximum limit of ${MAX_CONTACTS} trusted contacts reached. Remove one in Manage Contacts first.`
      );
      return;
    }

    if (!saveResult.success) {
      setGuardianError(
        saveResult.error || "Please enter a valid name and 10-digit mobile number."
      );
      return;
    }

    saveGuardianInfo(guardianForm, userId);
    setGuardian(guardianForm);
    setIsEditingGuardian(false);

    setLocation((prev: LiveLocationUpdate) => {
      const updated: LiveLocationUpdate = {
        ...prev,
        guardianName: guardianForm.name,
        guardianPhone: guardianForm.phone,
      };
      persistLocation(updated);
      return updated;
    });
  }

  const guardianPhoneClean = (guardian?.phone || "").replace(/[^0-9]/g, "");
  const whatsappUrl = guardianPhoneClean
    ? `https://api.whatsapp.com/send?phone=${guardianPhoneClean}&text=${encodeURIComponent(
        `Hi ${guardian?.name}, I am sharing my live location with you via SafeHer: https://www.google.com/maps?q=${location.latitude},${location.longitude} (${location.address || "My location"})`
      )}`
    : "#";

  const smsUrl = guardian?.phone
    ? `sms:${guardian.phone.replace(/[^0-9+]/g, "")}?body=${encodeURIComponent(
        `SafeHer Live Location: https://www.google.com/maps?q=${location.latitude},${location.longitude}`
      )}`
    : "#";

  return (
    <section className="live-location-section" id="live-location">
      {isEmergency && (
        <div className="location-emergency-banner">
          <div className="emergency-pulse-icon">🚨</div>
          <div>
            <strong>EMERGENCY SOS ACTIVE: PRIORITY LOCATION STREAMING</strong>
            <p>
              Your real-time GPS breadcrumbs are being recorded in MongoDB (retained for 1 month) and transmitted to{" "}
              {guardian ? `your guardian (${guardian.name})` : "your family network"} and emergency responders.
            </p>
          </div>
        </div>
      )}

      {incomingRequest && (
        <div className="location-request-alert-banner">
          <div className="request-alert-icon">🔔</div>
          <div className="request-alert-content">
            <div className="request-alert-header">
              <strong>Location Request from Guardian</strong>
              <span className="request-badge">ACTION NEEDED</span>
            </div>
            <p>
              <strong>{incomingRequest.guardianName}</strong> is requesting access to your live location to ensure your safety.
            </p>
            <div className="request-action-buttons">
              <button
                type="button"
                className="accept-location-btn"
                onClick={handleAcceptLocationRequest}
              >
                ✓ Accept &amp; Share Location
              </button>
              <button
                type="button"
                className="decline-location-btn"
                onClick={handleDeclineLocationRequest}
              >
                ✕ Decline
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="location-card">
        <div className="location-header">
          <div className="location-header-title">
            <div className="location-icon-badge">📍</div>
            <div>
              <div className="location-heading-row">
                <h2>Live Location Tracking</h2>
                <span
                  className={`live-tag ${
                    isEmergency
                      ? "tag-emergency"
                      : isSharing
                      ? "tag-active"
                      : "tag-paused"
                  }`}
                >
                  <span className="live-tag-dot" />
                  {isEmergency
                    ? "SOS BROADCAST"
                    : isSharing
                    ? "SHARING ON"
                    : "SHARING PAUSED"}
                </span>
              </div>
              <p className="location-subtitle">
                Share your continuous, real-time GPS coordinates with your family network.
              </p>
            </div>
          </div>

          <div className="location-toggle-container">
            <span className="toggle-label">
              <strong>Share with Guardian</strong>
              <small>{isSharing ? "Enabled (Visible)" : "Disabled (Hidden)"}</small>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={isSharing}
              className={`ios-switch ${isSharing ? "checked" : ""}`}
              onClick={handleToggleSharing}
              title={isSharing ? "Click to stop sharing" : "Click to enable sharing"}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>

        <div
          className={`sharing-status-banner ${
            isSharing ? "banner-active" : "banner-paused"
          }`}
        >
          <div className="banner-icon">{isSharing ? "📡" : "🔒"}</div>
          <div className="banner-content">
            <strong>
              {isSharing
                ? guardian
                  ? `Sharing live with ${guardian.name} (${guardian.relationship || "Guardian"})`
                  : "Live location active — add guardians to link your family network"
                : "Location sharing is private"}
            </strong>
            <p>
              {isSharing
                ? "Your linked guardians can view your real-time position, speed, and SOS route safely."
                : "Your guardians cannot see your position until you enable location sharing or trigger SOS."}
            </p>
          </div>
        </div>

        {geoError && (
          <div className="location-error-banner">
            <span>⚠️</span>
            <div>
              <p>{geoError}</p>
              <button
                type="button"
                className="retry-btn"
                onClick={() => setIsSimulating(true)}
              >
                Enable Movement Demo Mode ➜
              </button>
            </div>
          </div>
        )}

        <div className="telemetry-grid">
          <div className="telemetry-card">
            <span className="telemetry-label">Latitude &amp; Longitude</span>
            <strong className="telemetry-value">
              {location.latitude.toFixed(5)}°, {location.longitude.toFixed(5)}°
            </strong>
            <span className="telemetry-meta">
              Precision ±{Math.round(location.accuracy || 8)}m
            </span>
          </div>

          <div className="telemetry-card">
            <span className="telemetry-label">Current Area / Landmark</span>
            <strong className="telemetry-value text-truncate" title={location.address}>
              {location.address || "Fetching address..."}
            </strong>
            <span className="telemetry-meta">GPS High Accuracy</span>
          </div>

          <div className="telemetry-card">
            <span className="telemetry-label">Movement Status</span>
            <strong className="telemetry-value">
              {location.speed && location.speed > 0.5
                ? `Moving (~${(location.speed * 3.6).toFixed(1)} km/h)`
                : "Stationary / Safe"}
            </strong>
            <span className="telemetry-meta">
              Heading: {location.heading ? `${Math.round(location.heading)}°` : "North"}
            </span>
          </div>

          <div className="telemetry-card">
            <span className="telemetry-label">Last Transmission</span>
            <strong className="telemetry-value">
              {secondsAgo === 0 ? "Just now" : `${secondsAgo}s ago`}
            </strong>
            <span className="telemetry-meta">
              {isTracking ? "🟢 Live connection" : "⚪ Tracking paused"}
            </span>
          </div>
        </div>

        <div className="map-section">
          <LiveLocationMap
            latitude={location.latitude}
            longitude={location.longitude}
            accuracy={location.accuracy}
            userName={`You (${firstName})`}
            isSharing={isSharing}
            isEmergency={isEmergency}
            height={340}
          />
        </div>

        <div className="location-toolbar">
          <div className="toolbar-left">
            <button
              type="button"
              className={`pill-btn ${isTracking && !isSimulating ? "active" : ""}`}
              onClick={() => {
                setIsSimulating(false);
                setIsTracking(true);
              }}
            >
              📍 Use Device GPS
            </button>

            <button
              type="button"
              className={`pill-btn ${isSimulating ? "sim-active" : ""}`}
              onClick={() => {
                setIsSimulating((prev: boolean) => !prev);
                setIsTracking(true);
              }}
              title="Simulates smooth walking movement to test live guardian sync"
            >
              {isSimulating ? "⏸️ Pause Demo Movement" : "🚶 Test Movement (Demo Mode)"}
            </button>
          </div>

          <div className="toolbar-right">
            <button
              type="button"
              className="pill-btn outline"
              onClick={() => {
                if ("geolocation" in navigator) {
                  navigator.geolocation.getCurrentPosition((pos) => {
                    handlePositionUpdate({
                      latitude: pos.coords.latitude,
                      longitude: pos.coords.longitude,
                      accuracy: pos.coords.accuracy,
                    });
                  });
                }
              }}
            >
              🔄 Refresh GPS
            </button>
          </div>
        </div>

        <div className="guardian-sharing-box">
          <div className="guardian-info-header">
            <div>
              <h3>Linked Parent / Guardian</h3>
              <p>Location updates and emergency alerts are streamed to your family network.</p>
            </div>
            <div className="guardian-header-buttons">
              {onOpenGuardianModal && (
                <button
                  type="button"
                  className="manage-guardians-btn"
                  onClick={onOpenGuardianModal}
                  title="Open trusted contacts pop-up window"
                >
                  👥 Manage Contacts (Max 5)
                </button>
              )}
              <button
                type="button"
                className="edit-guardian-btn"
                onClick={() => setIsEditingGuardian((prev: boolean) => !prev)}
              >
                {isEditingGuardian ? "Cancel" : guardian ? "✏️ Quick Edit" : "+ Add Guardian"}
              </button>
            </div>
          </div>

          {isEditingGuardian ? (
            <form onSubmit={handleSaveGuardian} className="guardian-edit-form">
              {guardianError && (
                <div className="auth-alert error" style={{ marginTop: 0, marginBottom: 10 }}>
                  <span>⚠️</span> {guardianError}
                </div>
              )}
              <div className="form-row">
                <div>
                  <label className="form-sublabel">Guardian Name</label>
                  <input
                    className="input sm"
                    value={guardianForm.name}
                    onChange={(e) =>
                      setGuardianForm({ ...guardianForm, name: e.target.value })
                    }
                    placeholder="e.g. Vikram Roy"
                    required
                  />
                </div>
                <div>
                  <label className="form-sublabel">Relationship</label>
                  <input
                    className="input sm"
                    value={guardianForm.relationship}
                    onChange={(e) =>
                      setGuardianForm({
                        ...guardianForm,
                        relationship: e.target.value,
                      })
                    }
                    placeholder="Father, Mother, Sister"
                  />
                </div>
                <div>
                  <label className="form-sublabel">Phone Number</label>
                  <input
                    className="input sm"
                    value={guardianForm.phone}
                    onChange={(e) =>
                      setGuardianForm({ ...guardianForm, phone: e.target.value })
                    }
                    placeholder="+91 98765 XXXXX"
                    required
                  />
                </div>
              </div>
              <div className="form-buttons">
                <button type="submit" className="primary-button sm">
                  Save Guardian
                </button>
              </div>
            </form>
          ) : guardian ? (
            <div className="guardian-profile-row">
              <div className="guardian-avatar">👨‍👧</div>
              <div className="guardian-details">
                <strong>{guardian.name}</strong>
                <span>
                  {guardian.relationship} • {guardian.phone}
                </span>
              </div>

              <div className="guardian-actions">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dispatch-btn whatsapp"
                  title="Send live location link via WhatsApp"
                >
                  💬 Share on WhatsApp
                </a>

                <a
                  href={smsUrl}
                  className="dispatch-btn sms"
                  title="Send live location link via SMS"
                >
                  📱 SMS Link
                </a>
              </div>
            </div>
          ) : (
            <div className="guardian-profile-row">
              <div className="guardian-avatar">🛡️</div>
              <div className="guardian-details">
                <strong>No Primary Guardian Added Yet</strong>
                <span>
                  Click &ldquo;Manage Contacts (Max 5)&rdquo; to build your own family safety network.
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
