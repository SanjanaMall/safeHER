import { config } from "../config";
import type { PushSub } from "./pushStore";
import type { PushSendResult } from "./webPushService";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** Sends one notification through Expo's push API (no SDK needed). */
export async function sendExpoPush(
  sub: PushSub,
  message: { title: string; body: string; data?: Record<string, unknown> }
): Promise<PushSendResult & { ticketId?: string }> {
  if (config.push.dryRun) return { ok: true };
  if (!sub.token) return { ok: false, error: "missing Expo token" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (config.push.expoAccessToken) headers.Authorization = `Bearer ${config.push.expoAccessToken}`;

    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        to: sub.token,
        title: message.title,
        body: message.body,
        data: message.data || {},
        sound: "default",
        priority: "high",
        channelId: "sos",
        ttl: 120,
      }),
      signal: controller.signal,
    });
    const json: any = await res.json().catch(() => null);
    const ticket = json?.data;
    if (!res.ok || !ticket) return { ok: false, error: `Expo HTTP ${res.status}` };
    if (ticket.status === "ok") return { ok: true, ticketId: ticket.id };
    const gone = ticket.details?.error === "DeviceNotRegistered";
    return { ok: false, gone, error: String(ticket.message || "Expo push error").slice(0, 200) };
  } catch (err: any) {
    return { ok: false, error: err?.name === "AbortError" ? "Expo timeout" : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
