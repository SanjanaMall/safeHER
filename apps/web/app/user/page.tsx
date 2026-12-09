"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";

import ToolCard from "../../components/ToolCard";
import UserLiveLocation from "../../components/UserLiveLocation";
import GuardianModal from "../../components/GuardianModal";
import ProfileSettingsModal from "../../components/ProfileSettingsModal";
import {
  AuthUser,
  fetchUserProfile,
  getAuth,
  isProfileComplete,
  logout,
  requestBackendApi,
} from "../../lib/auth";
import {
  getSavedTheme,
  applyTheme,
  fetchTrustedContacts,
} from "../../lib/contactsService";
import { getStoredLocation } from "../../lib/locationService";
import { useSosRecorder } from "../../lib/sosMedia";

export default function UserDashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isSosActive, setIsSosActive] = useState(false);
  const [sosCountdown, setSosCountdown] = useState(15);
  const [isHelplineDispatched, setIsHelplineDispatched] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("location");

  const [isGuardianModalOpen, setIsGuardianModalOpen] = useState(false);
  const [isProfileSettingsOpen, setIsProfileSettingsOpen] = useState(false);

  const sosTimerRef = useRef<NodeJS.Timeout | null>(null);
  const recorder = useSosRecorder(currentUser?.id);

  useEffect(() => {
    const auth = getAuth();

    if (!auth || auth.role !== "user") {
      router.replace("/login");
      return;
    }

    setCurrentUser(auth.user);
    applyTheme(getSavedTheme());

    // Load latest profile details & family network from MongoDB
    fetchUserProfile(auth.user.id)
      .then((fresh) => {
        if (fresh) {
          setCurrentUser(fresh);
          if (!isProfileComplete(fresh)) {
            setIsProfileSettingsOpen(true);
          }
        }
      })
      .catch(() => {});
    fetchTrustedContacts(auth.user.id).catch(() => {});

    requestBackendApi(`/api/sos/active/${encodeURIComponent(auth.user.id)}`)
      .then((res) => {
        if (res.ok && res.data?.hasActiveSos) {
          setIsSosActive(true);
          if (res.data.alert?.helplineDispatched) {
            setIsHelplineDispatched(true);
          }
        }
      })
      .catch(() => {});

    setLoading(false);
  }, [router]);

  // 15-second SOS Countdown timer for Auto-calling Helpline 112
  useEffect(() => {
    if (!isSosActive) {
      if (sosTimerRef.current) {
        clearInterval(sosTimerRef.current);
        sosTimerRef.current = null;
      }
      setSosCountdown(15);
      setIsHelplineDispatched(false);
      return;
    }

    setSosCountdown(15);
    setIsHelplineDispatched(false);

    sosTimerRef.current = setInterval(() => {
      setSosCountdown((prev) => {
        if (prev <= 1) {
          if (sosTimerRef.current) {
            clearInterval(sosTimerRef.current);
            sosTimerRef.current = null;
          }
          triggerHelplineCall();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (sosTimerRef.current) {
        clearInterval(sosTimerRef.current);
        sosTimerRef.current = null;
      }
    };
  }, [isSosActive]);

  async function triggerHelplineCall() {
    setIsHelplineDispatched(true);
    const userId = currentUser?.id || getAuth()?.user?.id || "user-1";
    const loc = getStoredLocation(userId);

    try {
      await requestBackendApi("/api/sos/dispatch-helpline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          helplineNumber: "112",
          latitude: loc?.latitude,
          longitude: loc?.longitude,
          address: loc?.address,
        }),
      });
    } catch {
      // ignore
    }

    if (typeof window !== "undefined") {
      window.location.href = "tel:112";
    }
  }

  function handleLogout() {
    logout();
    router.replace("/");
  }

  async function handleSosTrigger() {
    if (!isProfileComplete(currentUser)) {
      setIsProfileSettingsOpen(true);
      return;
    }
    setIsSosActive(true);
    setSosCountdown(15);
    setIsHelplineDispatched(false);

    void recorder.start("video");
    const user = currentUser || getAuth()?.user;
    const userId = user?.id || "user-1";
    const loc = getStoredLocation(userId);

    try {
      await requestBackendApi("/api/sos/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          userName: user?.name || "SafeHer User",
          userPhone: user?.phoneNumber || "",
          latitude: loc?.latitude,
          longitude: loc?.longitude,
          address: loc?.address,
        }),
      });
    } catch {
      // ignore
    }

    document
      .getElementById("live-location")
      ?.scrollIntoView({ behavior: "smooth" });
  }

  async function handleCancelSos() {
    recorder.stop();
    setIsSosActive(false);
    if (sosTimerRef.current) {
      clearInterval(sosTimerRef.current);
      sosTimerRef.current = null;
    }
    setSosCountdown(15);
    setIsHelplineDispatched(false);

    const userId = currentUser?.id || getAuth()?.user?.id || "user-1";

    try {
      await requestBackendApi("/api/sos/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
    } catch {
      // ignore
    }
  }

  function scrollToSection(id: string) {
    setActiveTab(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }

  if (loading || !currentUser) {
    return (
      <main className="auth-page">
        <h2>Loading SafeHer...</h2>
      </main>
    );
  }

  const firstName = currentUser.name.split(" ")[0] || currentUser.name;

  return (
    <main className="dashboard">
      <header className="dashboard-header">
        <div>
          <div className="logo">
            Safe<span>Her</span>
          </div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="profile-icon-btn"
            onClick={() => setIsProfileSettingsOpen(true)}
            title="Profile & Settings"
          >
            <span className="profile-btn-avatar">👩</span>
            <span className="profile-btn-name">{firstName}</span>
            <span className="profile-btn-gear">⚙️</span>
          </button>

          <button className="logout" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      <div className="dashboard-main">
        <h1 className="dashboard-title">Welcome back, {firstName}</h1>

        <p className="dashboard-subtitle">
          Your personal safety network ({currentUser.phoneNumber}) is ready.
        </p>

        {!isProfileComplete(currentUser) && (
          <div className="mandatory-profile-banner">
            <div>
              <strong>Complete Your Profile Required</strong>
              <p>
                Every new joinee must complete Full Name, Age, Occupation, and
                Address before using SOS, Live Location, or Guardian services.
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

        {/* Protection Status Banner */}
        <div className="protected-card">
          <div className="protected-icon">🛡️</div>

          <div>
            <strong>You&apos;re protected</strong>
            <p>Your family safety network &amp; MongoDB SOS audit trail are active.</p>
          </div>

          <div className="status-dot" />
        </div>

        {/* Emergency SOS Section */}
        <section className="sos-area">
          <div className="sos-label">EMERGENCY</div>

          {isSosActive ? (
            <div className="sos-active-container">
              <button
                type="button"
                className="dashboard-sos active-pulse"
                onClick={handleCancelSos}
              >
                <strong>SOS</strong>
                <span>TAP TO CANCEL ALERT</span>
              </button>

              <div className="sos-active-callout">
                {isHelplineDispatched ? (
                  <div className="helpline-dispatched-box">
                    <span className="helpline-call-badge">
                      📞 EMERGENCY HELPLINE (112) DISPATCHED
                    </span>
                    <p className="helpline-text">
                      Emergency call to Helpline 112 was automatically placed after
                      15 seconds. Response Support System and your trusted
                      guardians have received your exact GPS coordinates and live route.
                    </p>
                    <div className="helpline-quick-buttons">
                      <a href="tel:112" className="helpline-call-btn">
                        📞 Call 112 Again
                      </a>
                      <a href="tel:1091" className="helpline-call-btn women">
                        🛡️ Women Helpline (1091)
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="sos-countdown-box">
                    <span className="sos-alert-badge">
                      🚨 SOS ALERT BROADCASTING
                    </span>
                    <div className="countdown-timer-row">
                      <span className="timer-icon">⏱️</span>
                      <strong className="timer-count">
                        Auto-calling Emergency Helpline (112) in {sosCountdown}s
                      </strong>
                    </div>
                    <div className="countdown-progress-bar">
                      <div
                        className="countdown-progress-fill"
                        style={{ width: `${(sosCountdown / 15) * 100}%` }}
                      />
                    </div>
                    <p className="countdown-note">
                      Location breadcrumbs are being recorded while SOS remains active (retained 30 days).
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  className="cancel-sos-btn"
                  onClick={handleCancelSos}
                >
                  False Alarm / Cancel SOS Alert
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="dashboard-sos"
                onClick={handleSosTrigger}
              >
                <strong>SOS</strong>
                <span>TAP TO SEND ALERT</span>
              </button>

              <p className="muted">
                Sends an instant emergency alert with your live GPS location to
                your guardians, records route history while active (auto-deleted after 1 month),
                and auto-dials Emergency Helpline 112 if active for 15s.
              </p>
            </>
          )}
        </section>

        {(recorder.isRecording || recorder.error) && (
          <div className="protected-card" style={{ marginTop: 12 }}>
            <div>
              <strong>
                {recorder.isRecording
                  ? `Recording ${recorder.kind} (${recorder.seconds}s)`
                  : "Recording problem"}
              </strong>
              <p>
                {recorder.isRecording
                  ? `Uploading so your guardians can watch or listen. ${recorder.uploadedKb} KB sent.`
                  : recorder.error}
              </p>
            </div>
          </div>
        )}

        {/* Safety Tools Grid */}
        <h2 className="section-title">Safety tools</h2>

        <div className="tools-grid">
          <ToolCard
            icon="📍"
            title="Location"
            description="Live GPS & Guardian Sharing"
            active={activeTab === "location"}
            onClick={() => scrollToSection("live-location")}
          />

          <ToolCard
            icon="🎙️"
            title="Audio"
            description="Record audio"
            onClick={() => {
              if (recorder.isRecording) { recorder.stop(); } else { recorder.start("audio"); }
            }}
          />

          <ToolCard
            icon="🎥"
            title="Video"
            description="Record video"
            onClick={() => {
              if (recorder.isRecording) { recorder.stop(); } else { recorder.start("video"); }
            }}
          />

          <ToolCard
            icon="👥"
            title="Guardians"
            description="Manage trusted contacts (Max 5)"
            active={isGuardianModalOpen}
            onClick={() => {
              if (!isProfileComplete(currentUser)) {
                setIsProfileSettingsOpen(true);
                return;
              }
              setIsGuardianModalOpen(true);
            }}
          />
        </div>

        <UserLiveLocation
          userId={currentUser.id}
          userName={currentUser.name}
          userPhone={currentUser.phoneNumber}
          isSosTriggered={isSosActive}
          onOpenGuardianModal={() => setIsGuardianModalOpen(true)}
        />

        <div className="tip">
          <div className="tip-icon">💡</div>

          <div>
            <strong>Safety tip</strong>
            <p>
              Keep your trusted guardians updated (up to 5 contacts). In an emergency,
              SOS alerts and location breadcrumbs are stored securely for up to 1 month,
              and emergency services (112) are contacted automatically after 15 seconds.
            </p>
          </div>
        </div>
      </div>

      <GuardianModal
        isOpen={isGuardianModalOpen}
        onClose={() => setIsGuardianModalOpen(false)}
        userId={currentUser.id}
      />

      <ProfileSettingsModal
        isOpen={isProfileSettingsOpen}
        onClose={() => setIsProfileSettingsOpen(false)}
        onOpenGuardianModal={() => setIsGuardianModalOpen(true)}
        onLogout={handleLogout}
        onProfileUpdated={(updated) => setCurrentUser(updated)}
        user={currentUser}
      />
    </main>
  );
}
