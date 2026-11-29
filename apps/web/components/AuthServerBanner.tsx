"use client";

import React from "react";

interface AuthServerBannerProps {
  online: boolean | null;
  checking: boolean;
  onRetry: () => void;
}

export default function AuthServerBanner({
  online,
  checking,
  onRetry,
}: AuthServerBannerProps) {
  if (online !== false) {
    return null;
  }

  return (
    <div className="auth-alert warning auth-server-banner" role="status">
      <div className="auth-server-banner-text">
        <span>⚠️</span>
        <div>
          <strong>Backend server offline</strong>
          <p>
            SafeHer cannot verify accounts while the API server on port 4000 is
            unreachable. Run <code>pnpm dev:backend</code> (or{" "}
            <code>pnpm dev</code>) and retry.
          </p>
        </div>
      </div>
      <button
        type="button"
        className="auth-retry-btn"
        onClick={onRetry}
        disabled={checking}
      >
        {checking ? "Checking..." : "Retry"}
      </button>
    </div>
  );
}
