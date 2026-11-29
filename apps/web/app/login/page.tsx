"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import AuthServerBanner from "../../components/AuthServerBanner";
import RoleSelector, { Role } from "../../components/RoleSelector";
import {
  checkAuthServerHealth,
  isValidMobileNumber,
  loginAccount,
} from "../../lib/auth";

export default function LoginPage() {
  const router = useRouter();

  const [role, setRole] = useState<Role>("user");
  const [phone, setPhone] = useState("");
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

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!isValidMobileNumber(phone)) {
      setError(
        "Please enter a valid mobile number (e.g. +91 98765 43210 or 10-digit Indian mobile)."
      );
      return;
    }

    setLoading(true);
    const res = await loginAccount(phone, role);
    setLoading(false);

    if (res.success) {
      setServerOnline(true);
      router.replace(`/${role}`);
    } else {
      if (res.serverUnavailable) {
        setServerOnline(false);
      }
      setError(res.error || res.message || "Unable to sign in. Please check your details.");
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <Link href="/" className="back">
          ← Back
        </Link>

        <div className="auth-logo">SafeHer</div>

        <h1 className="auth-title">Welcome back.</h1>

        <p className="auth-description">
          Select your role and sign in with your registered mobile number.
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

        <form onSubmit={handleLogin}>
          <label className="form-label">Continue as</label>
          <RoleSelector role={role} setRole={setRole} />

          <label className="form-label">Mobile Number</label>
          <input
            className="input"
            type="tel"
            placeholder="+91 98765 43210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />

          <button
            type="submit"
            className="primary-button auth-button"
            disabled={loading}
          >
            {loading ? "Signing in..." : "Sign In ➜"}
          </button>
        </form>

        <div className="auth-footer">
          New to SafeHer? <Link href="/register">Create Profile &amp; Register</Link>
        </div>
      </div>
    </main>
  );
}
