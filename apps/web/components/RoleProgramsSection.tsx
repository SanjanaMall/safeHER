"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AuthUser,
  enableRole,
  getAuth,
  isProfileComplete,
  Role,
  switchRole,
} from "../lib/auth";

interface RoleProgramsSectionProps {
  currentRole: Role;
  user: AuthUser | null;
  isOpen: boolean;
  onCloseModal?: () => void;
}

const ROLE_LABELS: Record<Role, { label: string; icon: string }> = {
  user: { label: "Protected User", icon: "👤" },
  guardian: { label: "Guardian", icon: "🛡️" },
  volunteer: { label: "Volunteer", icon: "🤝" },
};

/**
 * Lets an existing user/guardian opt in to become a Volunteer (saving their
 * details to the volunteers database), lets guardians/volunteers also enable
 * the Protected User role, and switches cleanly between enabled roles.
 */
export default function RoleProgramsSection({
  currentRole,
  user,
  isOpen,
  onCloseModal,
}: RoleProgramsSectionProps) {
  const router = useRouter();
  const [availableRoles, setAvailableRoles] = useState<Role[]>([currentRole]);
  const [busyRole, setBusyRole] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSuccess(null);
    const session = getAuth();
    const roles = session?.availableRoles;
    if (Array.isArray(roles) && roles.length > 0) {
      setAvailableRoles(roles);
    } else {
      setAvailableRoles([currentRole]);
    }
  }, [isOpen, currentRole, user?.id]);

  const profileReady = isProfileComplete(user);
  const isVolunteerEnabled = availableRoles.includes("volunteer");
  const isUserEnabled = availableRoles.includes("user");
  const isGuardianEnabled = availableRoles.includes("guardian");

  async function handleEnable(targetRole: Role) {
    setError(null);
    setSuccess(null);

    if (!profileReady) {
      setError(
        "Please complete and save your profile details (Full Name, Age, Occupation, Address) above before enabling a new role."
      );
      return;
    }

    setBusyRole(targetRole);
    const res = await enableRole(targetRole);
    setBusyRole(null);

    if (res.success) {
      if (res.availableRoles) {
        setAvailableRoles(res.availableRoles);
      } else if (!availableRoles.includes(targetRole)) {
        setAvailableRoles((prev) => [...prev, targetRole]);
      }
      setSuccess(
        targetRole === "volunteer"
          ? "Volunteer profile activated! Your details have been added to the Volunteers database."
          : `${ROLE_LABELS[targetRole].label} role enabled for your mobile number.`
      );
    } else {
      setError(res.error || `Unable to enable ${targetRole} role.`);
    }
  }

  async function handleSwitch(targetRole: Role) {
    setError(null);
    setSuccess(null);
    setBusyRole(targetRole);
    const res = await switchRole(targetRole);
    setBusyRole(null);

    if (res.success) {
      onCloseModal?.();
      router.replace(`/${targetRole}`);
    } else {
      setError(res.error || `Unable to switch to ${targetRole} dashboard.`);
    }
  }

  return (
    <div className="settings-group">
      <label className="settings-group-label">ROLES &amp; VOLUNTEER PROGRAM</label>

      <div className="role-programs-card">
        <div className="role-badges-row">
          {availableRoles.map((r) => (
            <span
              key={r}
              className={`role-status-pill ${r === currentRole ? "current" : ""}`}
            >
              {ROLE_LABELS[r].icon} {ROLE_LABELS[r].label}
              {r === currentRole ? " (Active)" : ""}
            </span>
          ))}
        </div>

        {error && (
          <div className="auth-alert error profile-form-alert">
            <span>⚠️</span> {error}
          </div>
        )}

        {success && (
          <div className="auth-alert success profile-form-alert">
            <span>✓</span> {success}
          </div>
        )}

        {/* Option for existing User or Guardian to become a Volunteer */}
        {currentRole !== "volunteer" && (
          <div className="role-option-row">
            <div>
              <strong>
                {isVolunteerEnabled
                  ? "Volunteer Mode Active"
                  : "Become a SafeHer Volunteer"}
              </strong>
              <p>
                {isVolunteerEnabled
                  ? "Your profile is registered in the Volunteers database."
                  : "Opt in to help nearby users during emergencies. Your profile details will be saved to the Volunteers database."}
              </p>
            </div>
            {isVolunteerEnabled ? (
              <button
                type="button"
                className="primary-button sm"
                disabled={busyRole !== null}
                onClick={() => handleSwitch("volunteer")}
              >
                {busyRole === "volunteer" ? "Switching..." : "Open Volunteer Portal ➜"}
              </button>
            ) : (
              <button
                type="button"
                className="primary-button sm"
                disabled={busyRole !== null}
                onClick={() => handleEnable("volunteer")}
              >
                {busyRole === "volunteer" ? "Activating..." : "🤝 Become a Volunteer"}
              </button>
            )}
          </div>
        )}

        {/* Option for Guardians (and Volunteers) to also be Protected Users */}
        {currentRole !== "user" && (
          <div className="role-option-row">
            <div>
              <strong>
                {isUserEnabled
                  ? "Protected User Account Active"
                  : "Also Use SafeHer as a Protected User"}
              </strong>
              <p>
                {isUserEnabled
                  ? "Switch to your personal safety dashboard, SOS button, and trusted guardians."
                  : "Guardians and volunteers can be protected users too, using the same mobile number and profile."}
              </p>
            </div>
            {isUserEnabled ? (
              <button
                type="button"
                className="dark-button sm"
                disabled={busyRole !== null}
                onClick={() => handleSwitch("user")}
              >
                {busyRole === "user" ? "Switching..." : "Switch to User Portal ➜"}
              </button>
            ) : (
              <button
                type="button"
                className="dark-button sm"
                disabled={busyRole !== null}
                onClick={() => handleEnable("user")}
              >
                {busyRole === "user" ? "Enabling..." : "👤 Enable User Role"}
              </button>
            )}
          </div>
        )}

        {/* Option to enable or switch to Guardian Portal */}
        {currentRole !== "guardian" && (
          <div className="role-option-row">
            <div>
              <strong>
                {isGuardianEnabled
                  ? "Guardian Portal Active"
                  : "Also Act as a SafeHer Guardian"}
              </strong>
              <p>
                {isGuardianEnabled
                  ? "Monitor family members who added your mobile number as a guardian."
                  : "Enable Guardian mode with your same mobile number to monitor wards who listed you in their contacts."}
              </p>
            </div>
            {isGuardianEnabled ? (
              <button
                type="button"
                className="dark-button sm"
                disabled={busyRole !== null}
                onClick={() => handleSwitch("guardian")}
              >
                {busyRole === "guardian" ? "Switching..." : "Switch to Guardian Portal ➜"}
              </button>
            ) : (
              <button
                type="button"
                className="dark-button sm"
                disabled={busyRole !== null}
                onClick={() => handleEnable("guardian")}
              >
                {busyRole === "guardian" ? "Enabling..." : "🛡️ Enable Guardian Role"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
