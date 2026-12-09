import webpush from "web-push";
import { config } from "../config";
import type { PushSub } from "./pushStore";

let configured = false;

export function isWebPushConfigured(): boolean {
  return Boolean(config.push.vapidPublicKey && config.push.vapidPrivateKey);
}

function ensureConfigured(): boolean {
  if (configured) return true;
  if (!isWebPushConfigured()) return false;
  webpush.setVapidDetails(
    config.push.vapidSubject,
    config.push.vapidPublicKey,
    config.push.vapidPrivateKey
  );
  configured = true;
  return true;
}

export interface PushSendResult {
  ok: boolean;
  gone?: boolean; // subscription expired - remove it
  error?: string;
}

export async function sendWebPush(sub: PushSub, payload: object): Promise<PushSendResult> {
  if (config.push.dryRun) return { ok: true };
  if (!sub.endpoint || !sub.keys) return { ok: false, error: "incomplete web push subscription" };
  if (!ensureConfigured()) return { ok: false, error: "VAPID keys are not configured" };

  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: sub.keys },
      JSON.stringify(payload),
      { TTL: 120, urgency: "high" }
    );
    return { ok: true };
  } catch (err: any) {
    const status = Number(err?.statusCode);
    if (status === 404 || status === 410) return { ok: false, gone: true, error: `HTTP ${status}` };
    return { ok: false, error: String(err?.body || err?.message || err).slice(0, 200) };
  }
}
