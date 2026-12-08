import type { Request, Response } from "express";
import { listAlertEvents } from "../services/alertEvents";
import { listDeliveries } from "../services/deliveryStore";

function stats(values: number[]) {
  if (values.length === 0) return { n: 0, min: null, p50: null, p95: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return { n: sorted.length, min: sorted[0], p50: pick(0.5), p95: pick(0.95), max: sorted[sorted.length - 1] };
}

// All values are milliseconds measured on the server clock, from "trigger received".
export async function getSosMetrics(_req: Request, res: Response) {
  const [events, deliveries] = await Promise.all([listAlertEvents(), listDeliveries()]);

  const byAlert = new Map<string, typeof events>();
  for (const e of events) {
    const list = byAlert.get(e.alertId) || [];
    list.push(e);
    byAlert.set(e.alertId, list);
  }

  const sseMs: number[] = [];
  const pushSentMs: number[] = [];
  const smsSentMs: number[] = [];
  const pushDeliveredMs: number[] = [];
  const ackMs: number[] = [];
  const smsInboundDelayMs: number[] = [];

  for (const [alertId, list] of byAlert) {
    const trigger = list.find((e) => e.type === "TRIGGER_RECEIVED");
    if (!trigger) continue;
    const t0 = trigger.at.getTime();

    const sse = list.find((e) => e.type === "SSE_BROADCAST");
    if (sse) sseMs.push(sse.at.getTime() - t0);

    const ack = list.find((e) => e.type === "ACKED");
    if (ack) ackMs.push(ack.at.getTime() - t0);

    const rows = deliveries.filter((d) => d.alertId === alertId && d.recipientRole === "guardian");
    const firstOf = (pred: (d: (typeof rows)[number]) => boolean, field: "sentAt" | "deliveredAt") => {
      const times = rows
        .filter(pred)
        .map((d) => d[field]?.getTime())
        .filter((t): t is number => typeof t === "number");
      return times.length ? Math.min(...times) - t0 : null;
    };
    const push = firstOf((d) => d.channel === "WEBPUSH" || d.channel === "EXPO", "sentAt");
    if (push !== null) pushSentMs.push(push);
    const sms = firstOf((d) => d.channel === "SMS", "sentAt");
    if (sms !== null) smsSentMs.push(sms);
    const delivered = firstOf((d) => d.channel === "WEBPUSH" || d.channel === "EXPO", "deliveredAt");
    if (delivered !== null) pushDeliveredMs.push(delivered);

    // Offline path: time between the phone composing the SMS (minute precision) and the server receiving it.
    const smsEvent = list.find((e) => e.type === "SMS_RECEIVED");
    const composedAt = smsEvent?.meta?.composedAt;
    if (smsEvent && typeof composedAt === "string") {
      smsInboundDelayMs.push(smsEvent.at.getTime() - new Date(composedAt).getTime());
    }
  }

  const statusCounts: Record<string, Record<string, number>> = {};
  for (const d of deliveries) {
    const ch = (statusCounts[d.channel] ||= {});
    ch[d.status] = (ch[d.status] || 0) + 1;
  }

  return res.json({
    success: true,
    alertsAnalysed: byAlert.size,
    note: "Milliseconds on the server clock. smsInboundDelayMs has minute precision (the phone only sends the minute).",
    metrics: {
      triggerToSseBroadcastMs: stats(sseMs),
      triggerToFirstGuardianPushSentMs: stats(pushSentMs),
      triggerToFirstGuardianSmsSentMs: stats(smsSentMs),
      triggerToFirstGuardianPushDeliveredMs: stats(pushDeliveredMs),
      triggerToFirstAckMs: stats(ackMs),
      smsComposedToServerReceivedMs: stats(smsInboundDelayMs),
    },
    deliveryStatusByChannel: statusCounts,
  });
}
