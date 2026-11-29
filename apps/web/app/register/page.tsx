"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import AuthServerBanner from "../../components/AuthServerBanner";
import RoleSelector, { Role } from "../../components/RoleSelector";
import {
  checkAuthServerHealth,
  isValidMobileNumber,
  registerAccount,
} from "../../lib/auth";

export default function RegisterPage() {
  const router = useRouter();

  const [role, setRole] = useState<Role>("user");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [age, setAge] = useState("");
  const [occupation, setOccupation] = useState("");
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);

  const verifyServer = useCallback(async () => {
    setCheckingServer(true);
    const health = await checkAuthServerHealth();
    setServerOnline(health.online);
    setCheckingServer(false);
    if (health.online) {
      setError((prev) =>
        prev && prev.includes("backend server") ? null : prev
      );
    }
    return health.online;
  }, []);

  useEffect(() => {
    verifyServer();
  }, [verifyServer]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedOccupation = occupation.trim();
    const trimmedAddress = address.trim();

    if (!trimmedName) {
      setError("Please enter your full name.");
      return;
    }

    if (!isValidMobileNumber(phone)) {
      setError(
        "Please enter a valid mobile number (e.g. +91 98765 43210 or 10-digit Indian mobile)."
      );
      return;
    }

    const numericAge = Number(age.trim());
    if (!age.trim() || !Number.isFinite(numericAge) || numericAge < 10 || numericAge > 120) {
      setError("Please enter a valid age between 10 and 120.");
      return;
    }

    if (!trimmedOccupation) {
      setError("Please enter your occupation.");
      return;
    }

    if (!trimmedAddress) {
      setError("Please enter your home or current address.");
      return;
    }

    setLoading(true);
    const res = await registerAccount({
      phoneNumber: phone,
      role,
      name: trimmedName,
      age: Math.round(numericAge),
      occupation: trimmedOccupation,
      address: trimmedAddress,
    });
    setLoading(false);

    if (res.success) {
      setServerOnline(true);
      router.replace(`/${role}`);
    } else {
      if (res.serverUnavailable) {
        setServerOnline(false);
      }
      setError(
        res.error || res.message || "Unable to complete registration. Please try again."
      );
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card auth-card-wide">
        <Link href="/" className="back">
          ← Back
        </Link>

        <div className="auth-logo">SafeHer</div>

        <h1 className="auth-title">Create your profile.</h1>

        <p className="auth-description">
          Every new joinee must complete their profile before using SafeHer services.
          One mobile number can register once per role.
        </p>

        <AuthServerBanner
          online={serverOnline}
          checking={checkingServer}
          onRetry={verifyServer}
        />

        {error && (
          <div className="auth-alert error">
            <span>⚠️</span> {error}
          </div>
        )}

        <form onSubmit={handleRegister}>
          <label className="form-label">I am joining as *</label>
          <RoleSelector role={role} setRole={setRole} />

          <div className="register-form-grid">
            <div>
              <label className="form-label" htmlFor="reg-name">
                Full Name *
              </label>
              <input
                id="reg-name"
                className="input"
                placeholder="e.g. Ananya Roy"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="form-label" htmlFor="reg-age">
                Age *
              </label>
              <input
                id="reg-age"
                className="input"
                type="number"
                min={10}
                max={120}
                placeholder="e.g. 24"
                value={age}
                onChange={(e) => setAge(e.target.value)}
                required
              />
            </div>
          </div>

          <label className="form-label" htmlFor="reg-phone">
            Mobile Number *
          </label>
          <input
            id="reg-phone"
            className="input"
            type="tel"
            placeholder="+91 98765 43210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />

          <label className="form-label" htmlFor="reg-occupation">
            Occupation *
          </label>
          <input
            id="reg-occupation"
            className="input"
            placeholder="e.g. Software Engineer, Student"
            value={occupation}
            onChange={(e) => setOccupation(e.target.value)}
            required
          />

          <label className="form-label" htmlFor="reg-address">
            Home / Current Address *
          </label>
          <textarea
            id="reg-address"
            rows={2}
            className="input profile-textarea"
            placeholder="House/Flat No, Street, Area, City, PIN"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            required
          />

          <button
            type="submit"
            className="primary-button auth-button"
            disabled={loading}
          >
            {loading ? "Creating Profile..." : "Create Profile & Continue ➜"}
          </button>
        </form>

        <div className="auth-footer">
          Already have an account? <Link href="/login">Login</Link>
        </div>
      </div>
    </main>
  );
}
