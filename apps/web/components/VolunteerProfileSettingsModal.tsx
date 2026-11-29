"use client";

import { useState, useEffect } from "react";
import { AuthUser, getAuth } from "../lib/auth";
import PersonalDetailsForm from "./PersonalDetailsForm";
import RoleProgramsSection from "./RoleProgramsSection";
import { ThemeMode, getSavedTheme, applyTheme } from "../lib/contactsService";

interface VolunteerProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
  onProfileUpdated?: (updatedUser: AuthUser) => void;
  onToggleAvailability?: () => void;
  isAvailable: boolean;
  volunteerUser?: AuthUser | null;
}

export default function VolunteerProfileSettingsModal({
  isOpen,
  onClose,
  onLogout,
  onProfileUpdated,
  onToggleAvailability,
  isAvailable,
  volunteerUser,
}: VolunteerProfileSettingsModalProps) {
  const [localVolunteer, setLocalVolunteer] = useState<AuthUser | null>(
    volunteerUser || getAuth()?.user || null
  );
  const activeVolunteer = localVolunteer || volunteerUser || getAuth()?.user || null;

  useEffect(() => {
    setLocalVolunteer(volunteerUser || getAuth()?.user || null);
  }, [volunteerUser, isOpen]);

  function handleProfileSaved(updated: AuthUser) {
    setLocalVolunteer(updated);
    onProfileUpdated?.(updated);
  }

  const [theme, setTheme] = useState<ThemeMode>("light");
  const [soundAlerts, setSoundAlerts] = useState(true);

  useEffect(() => {
    const saved = getSavedTheme();
    setTheme(saved);
    applyTheme(saved);
  }, [isOpen]);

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
              <h2>Volunteer Profile &amp; Settings</h2>
              <p className="settings-sub">
                Manage your volunteer details, availability &amp; roles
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
            🤝
            <span className="avatar-online-dot" />
          </div>
          <div className="profile-text-details">
            <div className="profile-name-tag">
              <h3>{activeVolunteer?.name || "SafeHer Volunteer"}</h3>
              <span className="role-chip volunteer-chip">Verified Volunteer</span>
            </div>
            <p className="profile-phone">
              📱 {activeVolunteer?.phoneNumber || "Registered Mobile"}
            </p>
            {(activeVolunteer?.age || activeVolunteer?.occupation) && (
              <p className="profile-meta-line">
                {[
                  activeVolunteer?.age ? `Age ${activeVolunteer.age}` : null,
                  activeVolunteer?.occupation || null,
                ]
                  .filter(Boolean)
                  .join(" • ")}
              </p>
            )}
            {activeVolunteer?.address && (
              <p className="profile-meta-line">📍 {activeVolunteer.address}</p>
            )}
            <p className="profile-status">
              {isAvailable
                ? "🟢 Available for nearby emergency alerts"
                : "⏸️ Currently unavailable for alerts"}
            </p>
          </div>
        </div>

        <div className="settings-sections">
          <div className="settings-group">
            <label className="settings-group-label">PERSONAL DETAILS</label>
            <PersonalDetailsForm
              user={activeVolunteer}
              isOpen={isOpen}
              onProfileUpdated={handleProfileSaved}
            />
          </div>

          <RoleProgramsSection
            currentRole="volunteer"
            user={activeVolunteer}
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

          <div className="settings-group">
            <label className="settings-group-label">VOLUNTEER PREFERENCES</label>

            <div className="preference-item">
              <div>
                <strong>Available for Nearby SOS</strong>
                <p>Receive nearby emergency alerts within your response radius</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isAvailable}
                className={`ios-switch sm ${isAvailable ? "checked" : ""}`}
                onClick={() => onToggleAvailability?.()}
              >
                <span className="switch-thumb sm" />
              </button>
            </div>

            <div className="preference-item">
              <div>
                <strong>Emergency Alert Chime</strong>
                <p>Play an audible notification when a nearby SOS triggers</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={soundAlerts}
                className={`ios-switch sm ${soundAlerts ? "checked" : ""}`}
                onClick={() => setSoundAlerts((prev) => !prev)}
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
            🚪 Logout from Volunteer Portal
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
