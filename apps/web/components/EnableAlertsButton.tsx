"use client";

import { useEffect, useState } from "react";
import { PushSetupState, enablePush, getPushState, sendTestPush } from "../lib/pushClient";

export default function EnableAlertsButton() {
  const [state, setState] = useState<PushSetupState | "loading">("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPushState().then((s) => {
      if (!cancelled) setState(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state === "loading" || state === "unsupported") return null;

  async function handleEnable() {
    setBusy(true);
    setMessage("");
    const result = await enablePush();
    setState(result.state);
    if (!result.ok && result.error) setMessage(result.error);
    setBusy(false);
  }

  async function handleTest() {
    setBusy(true);
    const result = await sendTestPush();
    setMessage(result.ok ? "Test notification sent." : result.error || "Could not send a test.");
    setBusy(false);
  }

  if (state === "on") {
    return (
      <button
        className="profile-icon-btn" type="button"
        onClick={handleTest}
        disabled={busy}
        title={message || "Alerts are on for this device. Click to send a test notification."}
      >
        <span className="profile-btn-avatar">🔔</span>
        <span className="profile-btn-name">{message || "Alerts on"}</span>
      </button>
    );
  }

  return (
    <button
      className="profile-icon-btn" type="button"
      onClick={handleEnable}
      disabled={busy || state === "denied"}
      title={
        state === "denied"
          ? "Notifications are blocked in your browser settings for this site."
          : message || "Get a notification when someone you protect needs help"
      }
    >
      <span className="profile-btn-avatar">🔕</span>
      <span className="profile-btn-name">
        {state === "denied" ? "Alerts blocked" : state === "not-configured" ? "Alerts unavailable" : "Enable alerts"}
      </span>
    </button>
  );
}
