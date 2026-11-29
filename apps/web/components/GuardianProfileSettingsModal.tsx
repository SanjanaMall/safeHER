"use client";

import { useState, useEffect } from "react";
import { AuthUser, LinkedProtectedUser } from "../lib/auth";
import PersonalDetailsForm from "./PersonalDetailsForm";
import RoleProgramsSection from "./RoleProgramsSection";
import {
  ThemeMode,
  getSavedTheme,
  applyTheme,
  getTrustedContacts,
  subscribeToContacts,
  TrustedContact,
} from "../lib/contactsService";

interface GuardianProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenNetworkModal: () => void;
  onLogout: () => void;
  onProfileUpdated?: (updatedUser: AuthUser) => void;
  guardianUser?: AuthUser | null;
  targetUser?: LinkedProtectedUser | null;
}

export default function GuardianProfileSettingsModal({
  isOpen,
  onClose,
  onOpenNetworkModal,
  onLogout,
  onProfileUpdated,
  guardianUser,
  targetUser,
}: GuardianProfileSettingsModalProps) {
  const [localGuardian, setLocalGuardian] = useState<AuthUser | null>(
    guardianUser || null
  );
  const activeGuardian = localGuardian || guardianUser || null;

  useEffect(() => {
    setLocalGuardian(guardianUser || null);
  }, [guardianUser, isOpen]);

  function handleProfileSaved(updated: AuthUser) {
    setLocalGuardian(updated);
    onProfileUpdated?.(updated);
  }
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [emergencySiren, setEmergencySiren] = useState(true);
  const [smsFallback, setSmsFallback] = useState(true);
  const [autoRefreshStream, setAutoRefreshStream] = useState(true);

  const targetUserId = targetUser?.userId;

  useEffect(() => {
    const saved = getSavedTheme();
    setTheme(saved);
    applyTheme(saved);

    if (!targetUserId) {
      setContacts([]);
      return;
    }

    setContacts(getTrustedContacts(targetUserId));
    const unsub = subscribeToContacts(
      (updated) => setContacts(updated),
      targetUserId
    );
    return () => unsub();
  }, [targetUserId, isOpen]);

  function handleThemeChange(newTheme: ThemeMode) {
    setTheme(newTheme);
    applyTheme(newTheme);
  }

  if (!isOpen) return null;

  const targetFirstName = targetUser?.userName?.split(" ")[0] || "your family member";

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="profile-settings-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          <div className="settings-title-row">
            <span className="settings-icon">⚙️</span>
            <div>
              <h2>Guardian Profile &amp; Settings</h2>
              <p className="settings-sub">
                Manage guardian account &amp; emergency alert preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            title="Close settings"
          >
            ✕
          </button>
        </div>

        <div className="profile-summary-box">
          <div className="profile-big-avatar">
            👨
            <span className="avatar-online-dot" />
          </div>
          <div className="profile-text-details">
            <div className="profile-name-tag">
              <h3>{activeGuardian?.name || "SafeHer Guardian"}</h3>
              <span className="role-chip guardian-chip">
                {targetUser?.isPrimary ? "Primary Guardian" : "Trusted Guardian"}
              </span>
            </div>
            <p className="profile-phone">
              📱 {activeGuardian?.phoneNumber || "Registered Mobile"}
            </p>
            {(activeGuardian?.age || activeGuardian?.occupation) && (
              <p className="profile-meta-line">
                {[
                  activeGuardian?.age ? `Age ${activeGuardian.age}` : null,
                  activeGuardian?.occupation || null,
                ]
                  .filter(Boolean)
                  .join(" • ")}
              </p>
            )}
            {activeGuardian?.address && (
              <p className="profile-meta-line">📍 {activeGuardian.address}</p>
            )}
            <p className="profile-status">
              {targetUser
                ? `🛡️ Linked to: ${targetUser.userName} (${targetUser.userPhone})`
                : "🛡️ Waiting to be added to a family network"}
            </p>
          </div>
        </div>

        <div className="settings-sections">
          <div className="settings-group">
            <label className="settings-group-label">PERSONAL DETAILS</label>
            <PersonalDetailsForm
              user={activeGuardian}
              isOpen={isOpen}
              onProfileUpdated={handleProfileSaved}
            />
          </div>

          <RoleProgramsSection
            currentRole="guardian"
            user={activeGuardian}
            isOpen={isOpen}
            onCloseModal={onClose}
          />

          <div className="settings-group">
            <label className="settings-group-label">APPEARANCE</label>
            <div className="theme-toggle-row">
              <div className="theme-info">
                <strong>Dashboard Theme</strong>
                <p>Switch between light and dark modes</p>
              </div>

              <div className="theme-switch-buttons">
                <button
                  type="button"
                  className={`theme-btn ${theme === "light" ? "active" : ""}`}
                  onClick={() => handleThemeChange("light")}
                >
                  ☀️ Light
                </button>
                <button
                  type="button"
                  className={`theme-btn ${theme === "dark" ? "active" : ""}`}
                  onClick={() => handleThemeChange("dark")}
                >
                  🌙 Dark
                </button>
              </div>
            </div>
          </div>

          {targetUser && (
            <div className="settings-group">
              <label className="settings-group-label">FAMILY SAFETY NETWORK</label>
              <div className="guardian-settings-card">
                <div className="guardian-settings-info">
                  <div className="guardian-info-icon">👥</div>
                  <div>
                    <strong>Co-Guardians &amp; Emergency Contacts</strong>
                    <p>
                      Co-guardians who also receive {targetFirstName}&apos;s emergency alerts
                    </p>
                    <small className="contacts-count-tag">
                      {contacts.length} of 5 contacts configured
                    </small>
                  </div>
                </div>

                <button
                  type="button"
                  className="manage-guardians-btn"
                  onClick={() => {
                    onClose();
                    onOpenNetworkModal();
                  }}
                >
                  👥 Manage Network (Pop-up) ➜
                </button>
              </div>
            </div>
          )}

          <div className="settings-group">
            <label className="settings-group-label">
              ALERT &amp; NOTIFICATION PREFERENCES
            </label>

            <div className="preference-item">
              <div>
                <strong>Emergency Siren Audio Alert</strong>
                <p>Play loud alarm chime when {targetFirstName} triggers SOS</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={emergencySiren}
                className={`ios-switch sm ${emergencySiren ? "checked" : ""}`}
                onClick={() => setEmergencySiren((prev) => !prev)}
              >
                <span className="switch-thumb sm" />
              </button>
            </div>

            <div className="preference-item">
              <div>
                <strong>SMS &amp; Automated Call Fallback</strong>
                <p>Send instant SMS if data/internet connection is weak</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={smsFallback}
                className={`ios-switch sm ${smsFallback ? "checked" : ""}`}
                onClick={() => setSmsFallback((prev) => !prev)}
              >
                <span className="switch-thumb sm" />
              </button>
            </div>

            <div className="preference-item">
              <div>
                <strong>Auto-Refresh Live Location Stream</strong>
                <p>Continuously poll and stream real-time GPS breadcrumbs</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoRefreshStream}
                className={`ios-switch sm ${autoRefreshStream ? "checked" : ""}`}
                onClick={() => setAutoRefreshStream((prev) => !prev)}
              >
                <span className="switch-thumb sm" />
              </button>
            </div>
          </div>
        </div>

        <div className="settings-footer">
          <button
            type="button"
            className="settings-logout-btn"
            onClick={onLogout}
          >
            🚪 Logout from Guardian Portal
          </button>
          <button
            type="button"
            className="primary-button sm"
            onClick={onClose}
          >
            Close Settings
          </button>
        </div>
      </div>
    </div>
  );
}
