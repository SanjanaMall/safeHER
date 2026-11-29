"use client";

import { useEffect, useState } from "react";
import { AuthUser, fetchUserProfile, updateUserProfile } from "../lib/auth";

interface PersonalDetailsFormProps {
  user: AuthUser | null;
  isOpen: boolean;
  onProfileUpdated?: (updatedUser: AuthUser) => void;
}

/**
 * Editable personal details form rendered inside profile settings modals.
 * Enforces mandatory profile fields (name, age, occupation, address) for every role.
 */
export default function PersonalDetailsForm({
  user,
  isOpen,
  onProfileUpdated,
}: PersonalDetailsFormProps) {
  const [name, setName] = useState(user?.name || "");
  const [age, setAge] = useState(
    user?.age !== null && user?.age !== undefined ? String(user.age) : ""
  );
  const [occupation, setOccupation] = useState(user?.occupation || "");
  const [address, setAddress] = useState(user?.address || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSuccess(null);
    setName(user?.name || "");
    setAge(
      user?.age !== null && user?.age !== undefined ? String(user.age) : ""
    );
    setOccupation(user?.occupation || "");
    setAddress(user?.address || "");

    if (user?.id) {
      fetchUserProfile(user.id)
        .then((fresh) => {
          if (!fresh) return;
          setName(fresh.name || "");
          setAge(
            fresh.age !== null && fresh.age !== undefined
              ? String(fresh.age)
              : ""
          );
          setOccupation(fresh.occupation || "");
          setAddress(fresh.address || "");
          onProfileUpdated?.(fresh);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, user?.id]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmedName = name.trim();
    const trimmedOccupation = occupation.trim();
    const trimmedAddress = address.trim();

    if (!trimmedName) {
      setError("Full name is required.");
      return;
    }

    const numAge = Number(age.trim());
    if (!age.trim() || !Number.isFinite(numAge) || numAge < 10 || numAge > 120) {
      setError("Please enter a valid age between 10 and 120.");
      return;
    }

    if (!trimmedOccupation) {
      setError("Occupation is required.");
      return;
    }

    if (!trimmedAddress) {
      setError("Home / Current address is required.");
      return;
    }

    setSaving(true);
    const res = await updateUserProfile({
      name: trimmedName,
      age: Math.round(numAge),
      occupation: trimmedOccupation,
      address: trimmedAddress,
    });
    setSaving(false);

    if (res.success && res.user) {
      setSuccess("Profile details saved.");
      onProfileUpdated?.(res.user);
    } else {
      setError(res.error || "Unable to save profile details.");
    }
  }

  return (
    <form className="profile-details-form" onSubmit={handleSubmit}>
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

      <div className="profile-form-grid">
        <div className="profile-field">
          <label htmlFor="profile-name">Full Name *</label>
          <input
            id="profile-name"
            type="text"
            className="input sm"
            placeholder="e.g. Ananya Roy"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="profile-field">
          <label htmlFor="profile-age">Age *</label>
          <input
            id="profile-age"
            type="number"
            min={10}
            max={120}
            className="input sm"
            placeholder="e.g. 24"
            value={age}
            onChange={(e) => setAge(e.target.value)}
            required
          />
        </div>

        <div className="profile-field profile-field-full">
          <label htmlFor="profile-occupation">Occupation *</label>
          <input
            id="profile-occupation"
            type="text"
            className="input sm"
            placeholder="e.g. Software Engineer, Student"
            value={occupation}
            onChange={(e) => setOccupation(e.target.value)}
            required
          />
        </div>

        <div className="profile-field profile-field-full">
          <label htmlFor="profile-address">Home / Current Address *</label>
          <textarea
            id="profile-address"
            rows={2}
            className="input profile-textarea"
            placeholder="House/Flat No, Street, Area, City, PIN"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            required
          />
        </div>
      </div>

      <div className="profile-form-actions">
        <button
          type="submit"
          className="primary-button sm"
          disabled={saving}
        >
          {saving ? "Saving..." : "Save Profile Details"}
        </button>
      </div>
    </form>
  );
}
