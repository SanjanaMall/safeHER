import { requestBackendApi } from "./auth";

export type PushSetupState =
  | "unsupported"
  | "not-configured"
  | "denied"
  | "off"
  | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/sw.js");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js");
}

export async function getPushState(): Promise<PushSetupState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub && Notification.permission === "granted") return "on";
  } catch {
    // ignore
  }
  return "off";
}

/** Asks permission, subscribes this browser and registers it with the backend. */
export async function enablePush(): Promise<{ ok: boolean; state: PushSetupState; error?: string }> {
  if (!pushSupported()) return { ok: false, state: "unsupported", error: "This browser does not support push notifications." };

  const keyRes = await requestBackendApi("/api/push/vapid-public-key");
  if (!keyRes.ok || !keyRes.data?.configured || !keyRes.data?.publicKey) {
    return { ok: false, state: "not-configured", error: "Push notifications are not configured on the server yet." };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, state: permission === "denied" ? "denied" : "off", error: "Notification permission was not granted." };
  }

  const registration = await getRegistration();
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey) as unknown as BufferSource,
    });
  }

  const saved = await requestBackendApi("/api/push/web-subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  if (!saved.ok) {
    return { ok: false, state: "off", error: saved.data?.error || "Could not save the subscription." };
  }
  return { ok: true, state: "on" };
}

export async function sendTestPush(): Promise<{ ok: boolean; error?: string }> {
  const res = await requestBackendApi("/api/push/test", { method: "POST" });
  return res.ok && res.data?.success
    ? { ok: true }
    : { ok: false, error: res.data?.error || "Test notification could not be sent." };
}
