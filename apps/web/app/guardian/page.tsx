"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import GuardianLiveLocation from "../../components/GuardianLiveLocation";
import GuardianSosMedia from "../../components/GuardianSosMedia";
import GuardianModal from "../../components/GuardianModal";
import GuardianProfileSettingsModal from "../../components/GuardianProfileSettingsModal";
import {
  AuthUser,
  LinkedProtectedUser,
  fetchGuardianNetwork,
  fetchUserProfile,
  getAuth,
  isProfileComplete,
  logout,
} from "../../lib/auth";
import { getSavedTheme, applyTheme } from "../../lib/contactsService";
import { LiveLocationUpdate } from "../../lib/locationService";

export default function GuardianDashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [guardianUser, setGuardianUser] = useState<AuthUser | null>(null);
  const [linkedUsers, setLinkedUsers] = useState<LinkedProtectedUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const [isNetworkModalOpen, setIsNetworkModalOpen] = useState(false);
  const [isProfileSettingsOpen, setIsProfileSettingsOpen] = useState(false);
  const [refreshingWards, setRefreshingWards] = useState(false);

  const refreshWardNetwork = useCallback(async (phoneNumber: string) => {
    setRefreshingWards(true);
    try {
      const users = await fetchGuardianNetwork(phoneNumber);
      setLinkedUsers(users);
      if (users.length > 0) {
        setSelectedUserId((prev) =>
          prev && users.some((u) => u.userId === prev) ? prev : users[0].userId
        );
      } else {
        setSelectedUserId(null);
      }
    } finally {
      setRefreshingWards(false);
    }
  }, []);

  const handleWardStatusChange = useCallback(
    (
      userId: string,
      status: {
        isSharing: boolean;
        isEmergency: boolean;
        lastAddress?: string;
        lastUpdatedAt?: string;
        lastLocation?: LiveLocationUpdate | null;
      }
    ) => {
      setLinkedUsers((prev) => {
        let changed = false;
        const next = prev.map((w) => {
          if (w.userId !== userId) return w;
          const nextAddress = status.lastAddress ?? w.lastAddress;
          const nextUpdatedAt = status.lastUpdatedAt ?? w.lastUpdatedAt;
          if (
            Boolean(w.isSharing) === status.isSharing &&
            Boolean(w.isEmergency) === status.isEmergency &&
            w.lastAddress === nextAddress &&
            w.lastUpdatedAt === nextUpdatedAt
          ) {
            return w;
          }
          changed = true;
          return {
            ...w,
            isSharing: status.isSharing,
            isEmergency: status.isEmergency,
            lastAddress: nextAddress,
            lastUpdatedAt: nextUpdatedAt,
            ...(status.lastLocation !== undefined
              ? { lastLocation: status.lastLocation }
              : {}),
          };
        });
        return changed ? next : prev;
      });
    },
    []
  );

  useEffect(() => {
    const auth = getAuth();

    if (!auth || auth.role !== "guardian") {
      router.replace("/login");
      return;
    }

    setGuardianUser(auth.user);
    applyTheme(getSavedTheme());

    fetchUserProfile(auth.user.id)
      .then((fresh) => {
        if (fresh) {
          setGuardianUser(fresh);
          if (!isProfileComplete(fresh)) {
            setIsProfileSettingsOpen(true);
          }
        }
      })
      .catch(() => {});

    const initialLinked = auth.linkedUsers || [];
    if (initialLinked.length > 0) {
      setLinkedUsers(initialLinked);
      setSelectedUserId(initialLinked[0].userId);
    }

    refreshWardNetwork(auth.user.phoneNumber).finally(() => {
      setLoading(false);
    });

    const syncInterval = setInterval(() => {
      refreshWardNetwork(auth.user.phoneNumber);
    }, 10000);

    const handleFocus = () => {
      refreshWardNetwork(auth.user.phoneNumber);
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      clearInterval(syncInterval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [router, refreshWardNetwork]);

  function handleLogout() {
    logout();
    router.replace("/");
  }

  if (loading || !guardianUser) {
    return (
      <main className="auth-page">
        <h2>Loading SafeHer...</h2>
      </main>
    );
  }

  const selectedUser =
    linkedUsers.find((u) => u.userId === selectedUserId) || linkedUsers[0] || null;
  const guardianFirstName = guardianUser.name.split(" ")[0] || guardianUser.name;
  const otherEmergencyWards = linkedUsers.filter(
    (u) => u.isEmergency && u.userId !== selectedUser?.userId
  );

  return (
    <main className="dashboard">
      <header className="dashboard-header">
        <div>
          <div className="logo">
            Safe<span>Her</span>
          </div>

          <div className="tagline">Guardian dashboard</div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="profile-icon-btn"
            onClick={() => setIsProfileSettingsOpen(true)}
            title="Guardian Profile & Settings"
          >
            <span className="profile-btn-avatar">👨</span>
            <span className="profile-btn-name">{guardianFirstName}</span>
            <span className="profile-btn-gear">⚙️</span>
          </button>

          <button className="logout" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      <div className="dashboard-main">
        <h1 className="dashboard-title">Guardian Dashboard</h1>

        <p className="dashboard-subtitle">
          Monitor your linked family member&apos;s real-time safety status, live location, and SOS history.
        </p>

        {!isProfileComplete(guardianUser) && (
          <div className="mandatory-profile-banner">
            <div>
              <strong>Complete Your Guardian Profile</strong>
              <p>
                Every new joinee must complete Full Name, Age, Occupation, and
                Address before using SafeHer services.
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

        {otherEmergencyWards.length > 0 && (
          <div className="ward-sos-banner">
            <div>
              <strong>
                🚨 Active SOS Alert for{" "}
                {otherEmergencyWards.map((w) => w.userName).join(", ")}
              </strong>
              <p>
                Another ward you are registered as guardian for has triggered an
                emergency SOS alert.
              </p>
            </div>
            <button
              type="button"
              className="danger-button sm"
              onClick={() => setSelectedUserId(otherEmergencyWards[0].userId)}
            >
              Switch to {otherEmergencyWards[0].userName.split(" ")[0]}&apos;s Location ➜
            </button>
          </div>
        )}

        {/* Monitored Wards Switcher */}
        <section className="wards-switcher-panel">
          <div className="wards-switcher-header">
            <div>
              <h2>
                Monitored Wards ({linkedUsers.length})
              </h2>
              <p>
                {linkedUsers.length > 1
                  ? "Select a ward below to switch their live GPS map, telemetry, and SOS history."
                  : linkedUsers.length === 1
                  ? "You are registered as a guardian for this protected user."
                  : "No users have added your mobile number to their guardian contacts yet."}
              </p>
            </div>
            <div className="wards-switcher-controls">
              {linkedUsers.length > 1 && (
                <select
                  aria-label="Switch monitored ward"
                  className="ward-quick-select"
                  value={selectedUser?.userId || ""}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                >
                  {linkedUsers.map((u) => (
                    <option key={u.userId} value={u.userId}>
                      {u.isEmergency ? "🚨 " : u.isSharing ? "📍 " : "⏸️ "}
                      {u.userName} ({u.relationship})
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="dark-button sm"
                disabled={refreshingWards}
                onClick={() => refreshWardNetwork(guardianUser.phoneNumber)}
              >
                {refreshingWards ? "Checking..." : "🔄 Refresh Wards"}
              </button>
            </div>
          </div>

          {linkedUsers.length > 0 && (
            <div className="wards-switcher-grid">
              {linkedUsers.map((u) => {
                const isSelected = selectedUser?.userId === u.userId;
                return (
                  <button
                    key={u.userId}
                    type="button"
                    aria-pressed={isSelected}
                    className={`ward-switch-card ${isSelected ? "active" : ""} ${
                      u.isEmergency ? "emergency" : ""
                    }`}
                    onClick={() => setSelectedUserId(u.userId)}
                  >
                    <div className="ward-switch-top">
                      <div className="ward-switch-identity">
                        <strong>👤 {u.userName}</strong>
                        <span>
                          {u.relationship}
                          {u.isPrimary ? " • ★ Primary" : ""} • {u.userPhone}
                        </span>
                      </div>
                      <span
                        className={`ward-status-pill ${
                          u.isEmergency
                            ? "sos"
                            : u.isSharing
                            ? "live"
                            : "paused"
                        }`}
                      >
                        {u.isEmergency
                          ? "🚨 SOS ACTIVE"
                          : u.isSharing
                          ? "📍 Live"
                          : "⏸️ Paused"}
                      </span>
                    </div>
                    {u.lastAddress && (
                      <div className="ward-switch-address">
                        📌 {u.lastAddress}
                      </div>
                    )}
                    <div className="ward-switch-meta">
                      <span>
                        {u.lastUpdatedAt
                          ? `Updated ${new Date(u.lastUpdatedAt).toLocaleTimeString()}`
                          : "Awaiting first GPS update"}
                      </span>
                      <span className="ward-switch-cta">
                        {isSelected ? "✓ Viewing Map" : "View Location ➜"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Protection card */}
        <div className="protected-card">
          <div className="protected-icon">🛡️</div>

          <div>
            <strong>
              {selectedUser
                ? `Monitoring: ${selectedUser.userName} (${selectedUser.relationship})`
                : "Network Status: Waiting for Family Link"}
            </strong>
            <p>
              {selectedUser
                ? `Linked to ${selectedUser.userName} (${selectedUser.userPhone}) • ${
                    selectedUser.isEmergency
                      ? "Emergency SOS broadcast active!"
                      : selectedUser.isSharing
                      ? "Receiving real-time GPS location."
                      : "Location sharing currently paused."
                  }`
                : `Logged in as ${guardianUser.name} (${guardianUser.phoneNumber}). Ask your family member to add your number in Manage Contacts.`}
            </p>
          </div>

          <div className="status-dot" />
        </div>

        <div className="dashboard-grid">
          <GuardianLiveLocation
            key={selectedUser?.userId || "no-ward"}
            targetUser={selectedUser}
            guardianUser={guardianUser}
            onWardStatusChange={handleWardStatusChange}
          />

          <div className="panel">
            <h2>Safety Status &amp; Activity</h2>

            <p>Emergency telemetry and confirmation history.</p>

            <div className="alert-item">
              <div
                className={`alert-status ${
                  selectedUser ? "" : "inactive"
                }`}
              />

              <div>
                <strong>
                  {selectedUser
                    ? selectedUser.isEmergency
                      ? `🚨 SOS Active for ${selectedUser.userName}`
                      : selectedUser.isSharing
                      ? `Live GPS Active for ${selectedUser.userName}`
                      : `Guardian Link Active (${selectedUser.userName})`
                    : "Guardian Link Pending"}
                </strong>
                <p>
                  {selectedUser
                    ? selectedUser.lastAddress
                      ? `Latest position: ${selectedUser.lastAddress}`
                      : `Monitoring ${selectedUser.userName}'s family network.`
                    : "Waiting for a protected user to list your phone number."}
                </p>
              </div>
            </div>

            <div className="alert-item">
              <div className="alert-status" />

              <div>
                <strong>1-Month SOS Location Retention</strong>
                <p>SOS route breadcrumbs are retained for 30 days, then auto-deleted.</p>
              </div>
            </div>

            <div className="alert-item">
              <div
                className={`alert-status ${
                  selectedUser?.isSharing ? "" : "inactive"
                }`}
              />

              <div>
                <strong>Ward Telemetry &amp; Multi-Ward Sync</strong>
                <p>
                  {linkedUsers.length > 0
                    ? `Tracking ${linkedUsers.filter((w) => w.isSharing).length} live of ${linkedUsers.length} registered ward${linkedUsers.length > 1 ? "s" : ""}.`
                    : "User device telemetry will appear once linked."}
                </p>
              </div>
            </div>
          </div>
        </div>

        <GuardianSosMedia key={selectedUser?.userId || "none"} targetUser={selectedUser} />

        {/* Guardian Actions */}
        <div className="panel" style={{ marginTop: 15 }}>
          <h2>Guardian Actions</h2>

          <div
            style={{
              display: "flex",
              gap: 10,
              marginTop: 18,
              flexWrap: "wrap",
            }}
          >
            {selectedUser && (
              <button
                type="button"
                className="primary-button"
                onClick={() => setIsNetworkModalOpen(true)}
              >
                👥 Manage {selectedUser.userName.split(" ")[0]}&apos;s Family Network (Max 5)
              </button>
            )}

            <button
              type="button"
              className="dark-button"
              disabled={!selectedUser}
              onClick={() => {
                if (selectedUser) {
                  alert(`Safe arrival request sent to ${selectedUser.userName}.`);
                }
              }}
            >
              Request Safe Arrival Confirmation
            </button>

            <button
              type="button"
              className="dark-button"
              disabled={refreshingWards}
              onClick={() => {
                refreshWardNetwork(guardianUser.phoneNumber);
              }}
            >
              {refreshingWards ? "Refreshing..." : "Refresh Guardian Stream"}
            </button>
          </div>
        </div>
      </div>

      {selectedUser && (
        <GuardianModal
          isOpen={isNetworkModalOpen}
          onClose={() => {
            setIsNetworkModalOpen(false);
            refreshWardNetwork(guardianUser.phoneNumber);
          }}
          userId={selectedUser.userId}
        />
      )}

      <GuardianProfileSettingsModal
        isOpen={isProfileSettingsOpen}
        onClose={() => setIsProfileSettingsOpen(false)}
        onOpenNetworkModal={() => setIsNetworkModalOpen(true)}
        onLogout={handleLogout}
        onProfileUpdated={(updated) => setGuardianUser(updated)}
        guardianUser={guardianUser}
        targetUser={selectedUser}
      />
    </main>
  );
}
