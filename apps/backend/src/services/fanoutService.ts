import { config } from "../config";
import { formatE164 } from "../utils/phone";
import {
  findUserByPhoneAndRole,
  getUserGuardians,
  getVolunteerByPhone,
} from "./userGuardianStore";
import { getActiveSosAlertForUser, getLatestUserLocation } from "./sosLocationStore";
import { createDelivery, updateDelivery } from "./deliveryStore";
import { getPushSubsForUsers, removePushSub, PushSub } from "./pushStore";
import { sendWebPush } from "./webPushService";
import { sendExpoPush } from "./expoPushService";
import { getSmsProvider } from "./smsService";
import { findVolunteersNear } from "./volunteerLocationStore";
import { recordAlertEvent } from "./alertEvents";
import { makeReceiptToken } from "./secretCrypto";

export interface FanoutContext {
  alertId: string;
  userId: string;
  userName: string;
  userPhone: string;
  latitude?: number;
  longitude?: number;
  address?: string;
  triggeredAt: Date;
  source: "APP" | "SMS" | "SHAKE";
}

interface Recipient {
  userId?: string;
  name?: string;
  phone?: string;
  role: "guardian" | "volunteer";
}

const timers = new Map<string, NodeJS.Timeout[]>();
const notifiedVolunteers = new Map<string, Set<string>>();

export function stopEscalation(alertId: string): void {
  for (const t of timers.get(alertId) || []) clearTimeout(t);
  timers.delete(alertId);
  notifiedVolunteers.delete(alertId);
}

async function isStillUnacknowledged(ctx: FanoutContext): Promise<boolean> {
  const active = await getActiveSosAlertForUser(ctx.userId);
  return Boolean(active && active.alertId === ctx.alertId && !active.acknowledgedAt);
}

function mapsLink(ctx: FanoutContext): string {
  return typeof ctx.latitude === "number" && typeof ctx.longitude === "number"
    ? `https://www.google.com/maps?q=${ctx.latitude},${ctx.longitude}`
    : "";
}

function buildPushPayload(ctx: FanoutContext, role: Recipient["role"], deliveryId: string) {
  return {
    type: "SOS",
    title: `SOS: ${ctx.userName} needs help`,
    body: ctx.address ? `Last known location: ${ctx.address}` : "Tap to open the live location.",
    alertId: ctx.alertId,
    userId: ctx.userId,
    role,
    url: role === "guardian" ? "/guardian" : "/volunteer",
    deliveryId,
    receiptToken: makeReceiptToken(deliveryId),
    triggeredAt: ctx.triggeredAt.toISOString(),
    tag: `sos-${ctx.alertId}`,
  };
}

async function sendToSubscription(
  ctx: FanoutContext,
  recipient: Recipient,
  sub: PushSub
): Promise<void> {
  const channel = sub.kind === "webpush" ? "WEBPUSH" : "EXPO";
  const delivery = createDelivery({
    alertId: ctx.alertId,
    recipientUserId: sub.userId,
    recipientPhone: recipient.phone,
    recipientName: recipient.name,
    recipientRole: recipient.role,
    channel,
  });
  const payload = buildPushPayload(ctx, recipient.role, delivery.deliveryId);

  const result =
    sub.kind === "webpush"
      ? await sendWebPush(sub, payload)
      : await sendExpoPush(sub, { title: payload.title, body: payload.body, data: payload });

  if (result.ok) {
    await updateDelivery(delivery.deliveryId, {
      status: "SENT",
      sentAt: new Date(),
      providerId: (result as { ticketId?: string }).ticketId,
    });
    void recordAlertEvent(ctx.alertId, "CHANNEL_SENT", {
      channel,
      role: recipient.role,
      deliveryId: delivery.deliveryId,
    });
  } else {
    await updateDelivery(delivery.deliveryId, { status: "FAILED", error: result.error });
    if (result.gone) await removePushSub(sub.key);
    void recordAlertEvent(ctx.alertId, "CHANNEL_FAILED", {
      channel,
      role: recipient.role,
      error: result.error,
    });
  }
}

async function sendSms(ctx: FanoutContext, recipient: Recipient, text: string): Promise<void> {
  if (!recipient.phone) return;
  const delivery = createDelivery({
    alertId: ctx.alertId,
    recipientUserId: recipient.userId,
    recipientPhone: recipient.phone,
    recipientName: recipient.name,
    recipientRole: recipient.role,
    channel: "SMS",
  });

  let result;
  try {
    result = await getSmsProvider().send(recipient.phone, text);
  } catch (err: any) {
    result = { ok: false, error: String(err?.message || err), providerId: undefined };
  }

  if (result.ok) {
    await updateDelivery(delivery.deliveryId, {
      status: "SENT",
      sentAt: new Date(),
      providerId: result.providerId,
    });
    void recordAlertEvent(ctx.alertId, "CHANNEL_SENT", {
      channel: "SMS",
      role: recipient.role,
      deliveryId: delivery.deliveryId,
    });
  } else {
    await updateDelivery(delivery.deliveryId, { status: "FAILED", error: result.error });
    void recordAlertEvent(ctx.alertId, "CHANNEL_FAILED", {
      channel: "SMS",
      role: recipient.role,
      error: result.error,
    });
  }
}

async function pushToUser(ctx: FanoutContext, recipient: Recipient): Promise<void> {
  if (!recipient.userId) return;
  const subs = await getPushSubsForUsers([recipient.userId]);
  await Promise.allSettled(subs.map((sub) => sendToSubscription(ctx, recipient, sub)));
}

async function notifyGuardians(ctx: FanoutContext): Promise<void> {
  const contacts = await getUserGuardians(ctx.userId);
  const link = mapsLink(ctx);
  const smsText =
    `SafeHer SOS: ${ctx.userName} (${ctx.userPhone || "no number"}) needs help.` +
    (link ? ` Location: ${link}` : "") +
    ` Live tracking: ${config.sos.publicWebUrl}/guardian`;

  await Promise.allSettled(
    contacts.map(async (contact) => {
      const tasks: Promise<unknown>[] = [];

      // SMS does not depend on the guardian having an account, so start it right away.
      if (config.sos.smsGuardians) {
        tasks.push(
          sendSms(
            ctx,
            { name: contact.name, phone: contact.phone, role: "guardian" },
            smsText
          )
        );
      }

      tasks.push(
        (async () => {
          const guardianUser = await findUserByPhoneAndRole(contact.phone, "guardian");
          if (!guardianUser) return;
          await pushToUser(ctx, {
            userId: guardianUser.userId,
            name: contact.name,
            phone: contact.phone,
            role: "guardian",
          });
        })()
      );

      await Promise.allSettled(tasks);
    })
  );
}

async function notifyVolunteers(
  ctx: FanoutContext,
  radiusKm: number,
  wave: number
): Promise<void> {
  if (!(await isStillUnacknowledged(ctx))) return;

  let latitude = ctx.latitude;
  let longitude = ctx.longitude;
  if (typeof latitude !== "number" || typeof longitude !== "number") {
    const latest = await getLatestUserLocation(ctx.userId);
    latitude = latest?.latitude;
    longitude = latest?.longitude;
  }
  if (typeof latitude !== "number" || typeof longitude !== "number") {
    void recordAlertEvent(ctx.alertId, "ESCALATED_VOLUNTEERS", { wave, skipped: "no coordinates" });
    return;
  }

  const nearby = await findVolunteersNear(latitude, longitude, radiusKm, {
    maxAgeMin: config.sos.volunteerLocationMaxAgeMin,
    limit: config.sos.volunteerMaxPerWave,
  });
  const already = notifiedVolunteers.get(ctx.alertId) || new Set<string>();
  notifiedVolunteers.set(ctx.alertId, already);

  const candidates = nearby.filter((v) => v.userId !== ctx.userId && !already.has(v.userId));
  const available: typeof candidates = [];
  for (const v of candidates) {
    const record = await getVolunteerByPhone(v.phone);
    if (!record || record.isAvailable) available.push(v);
  }

  void recordAlertEvent(ctx.alertId, "ESCALATED_VOLUNTEERS", {
    wave,
    radiusKm,
    candidates: available.length,
  });

  const smsText = `SafeHer SOS: someone needs help near you. Open ${config.sos.publicWebUrl}/volunteer`;

  await Promise.allSettled(
    available.map(async (v) => {
      already.add(v.userId);
      const recipient: Recipient = {
        userId: v.userId,
        name: v.name,
        phone: v.phone,
        role: "volunteer",
      };
      const tasks: Promise<unknown>[] = [pushToUser(ctx, recipient)];
      if (config.sos.smsVolunteers && v.phone && formatE164(v.phone)) {
        tasks.push(sendSms(ctx, recipient, smsText));
      }
      await Promise.allSettled(tasks);
    })
  );
}

/**
 * Sends the alert to every channel in parallel.
 * Guardians: push + SMS immediately. Volunteers: escalation ladder if nobody acknowledges.
 */
export async function fanOut(ctx: FanoutContext): Promise<void> {
  void recordAlertEvent(ctx.alertId, "FANOUT_STARTED", { source: ctx.source });

  const guardiansDone = notifyGuardians(ctx);

  const delayMs = Math.max(0, config.sos.volunteerDelaySec) * 1000;
  const radius = config.sos.volunteerRadiusKm;
  const wideRadius = radius * config.sos.volunteerWidenFactor;
  const alertTimers: NodeJS.Timeout[] = [];
  timers.set(ctx.alertId, alertTimers);

  const schedule = (afterMs: number, r: number, wave: number) => {
    const t = setTimeout(() => {
      notifyVolunteers(ctx, r, wave).catch((err) =>
        console.warn(`[fanout] volunteer wave ${wave} failed:`, err?.message || err)
      );
    }, afterMs);
    t.unref?.();
    alertTimers.push(t);
  };

  schedule(delayMs, radius, 1);
  schedule(delayMs > 0 ? delayMs * 2 : 30_000, wideRadius, 2);

  await guardiansDone;
}
