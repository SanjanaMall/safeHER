"use client";

import { useState, useEffect } from "react";
import { AuthUser, getAuth } from "../lib/auth";
import PersonalDetailsForm from "./PersonalDetailsForm";
import RoleProgramsSection from "./RoleProgramsSection";
import {
  ThemeMode,
  getSavedTheme,
  applyTheme,
  getTrustedContacts,
  getPrimaryContact,
  subscribeToContacts,
  TrustedContact,
} from "../lib/contactsService";

interface ProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenGuardianModal: () => void;
  onLogout: () => void;
  onProfileUpdated?: (updatedUser: AuthUser) => void;
  user?: AuthUser | null;
}

export default function ProfileSettingsModal({
  isOpen,
  onClose,
  onOpenGuardianModal,
  onLogout,
  onProfileUpdated,
  user: propUser,
}: ProfileSettingsModalProps) {
  const [localUser, setLocalUser] = useState<AuthUser | null>(
    propUser || getAuth()?.user || null
  );
  const activeUser = localUser || propUser || getAuth()?.user || null;
  const userId = activeUser?.id;

  useEffect(() => {
    setLocalUser(propUser || getAuth()?.user || null);
  }, [propUser, isOpen]);

  function handleProfileSaved(updated: AuthUser) {
    setLocalUser(updated);
    onProfileUpdated?.(updated);
  }

  const [theme, setTheme] = useState<ThemeMode>("light");
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [primaryContact, setPrimaryContactState] =
    useState<TrustedContact | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [autoShareSos, setAutoShareSos] = useState(true);

  useEffect(() => {
    const saved = getSavedTheme();
    setTheme(saved);
    applyTheme(saved);

    setContacts(getTrustedContacts(userId));
    setPrimaryContactState(getPrimaryContact(userId));

    const unsub = subscribeToContacts((updated) => {
      setContacts(updated);
      setPrimaryContactState(
        updated.find((c) => c.isPrimary) || updated[0] || null
      );
    }, userId);

    return () => unsub();
  }, [userId, isOpen]);

  function handleThemeChange(newTheme: ThemeMode) {
    setTheme(newTheme);
    applyTheme(newTheme);
  }

  if (!isOpen) return null;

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
              <h2>Profile &amp; Settings</h2>
              <p className="settings-sub">
                Manage your account and safety preferences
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
            👩
            <span className="avatar-online-dot" />
          </div>
          <div className="profile-text-details">
            <div className="profile-name-tag">
              <h3>{activeUser?.name || "SafeHer User"}</h3>
              <span className="role-chip">Protected User</span>
            </div>
            <p className="profile-phone">
              📱 {activeUser?.phoneNumber || "Registered Mobile"}
            </p>
            {(activeUser?.age || activeUser?.occupation) && (
              <p className="profile-meta-line">
                {[
                  activeUser?.age ? `Age ${activeUser.age}` : null,
                  activeUser?.occupation || null,
                ]
                  .filter(Boolean)
                  .join(" • ")}
              </p>
            )}
            {activeUser?.address && (
              <p className="profile-meta-line">📍 {activeUser.address}</p>
            )}
            <p className="profile-status">🛡️ Safety network link active</p>
          </div>
        </div>

        <div className="settings-sections">
          <div className="settings-group">
            <label className="settings-group-label">PERSONAL DETAILS</label>
            <PersonalDetailsForm
              user={activeUser}
              isOpen={isOpen}
              onProfileUpdated={handleProfileSaved}
            />
          </div>

          <RoleProgramsSection
            currentRole="user"
            user={activeUser}
            isOpen={isOpen}
            onCloseModal={onClose}
          />

          <div className="settings-group">
            <label className="settings-group-label">APPEARANCE</label>
            <div className="theme-toggle-row">
              <div className="theme-info">
                <strong>App Theme</strong>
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

          <div className="settings-group">
            <label className="settings-group-label">GUARDIAN NETWORK</label>
            <div className="guardian-settings-card">
              <div className="guardian-settings-info">
                <div className="guardian-info-icon">👨‍👧</div>
                <div>
                  <strong>
                    {primaryContact
                      ? `Primary Guardian: ${primaryContact.name}`
                      : "No Primary Guardian Set"}
                  </strong>
                  <p>
                    {primaryContact
                      ? `${primaryContact.relationship} • ${primaryContact.phone}`
                      : "Add trusted family contacts to enable SOS alerts"}
                  </p>
                  <small className="contacts-count-tag">
                    {contacts.length} of 5 trusted contacts active
                  </small>
                </div>
              </div>

              <button
                type="button"
                className="manage-guardians-btn"
                onClick={() => {
                  onClose();
                  onOpenGuardianModal();
                }}
              >
                👥 Manage Contacts (Pop-up) ➜
              </button>
            </div>
          </div>

          <div className="settings-group">
            <label className="settings-group-label">SAFETY PREFERENCES</label>

            <div className="preference-item">
              <div>
                <strong>Auto-Share Location on SOS</strong>
                <p>
                  Instantly broadcast high-precision GPS when SOS is triggered
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoShareSos}
                className={`ios-switch sm ${autoShareSos ? "checked" : ""}`}
                onClick={() => setAutoShareSos((prev) => !prev)}
              >
                <span className="switch-thumb sm" />
              </button>
            </div>

            <div className="preference-item">
              <div>
                <strong>Sound &amp; Haptic Feedback</strong>
                <p>Play emergency chime and vibration on guardian request</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={soundEnabled}
                className={`ios-switch sm ${soundEnabled ? "checked" : ""}`}
                onClick={() => setSoundEnabled((prev) => !prev)}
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
            🚪 Logout from SafeHer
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
