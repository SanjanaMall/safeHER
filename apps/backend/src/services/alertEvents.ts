import { AlertEventModel } from "../models";
import { isDbConnected } from "../db/connection";

export type AlertEventType =
  | "TRIGGER_RECEIVED"
  | "SSE_BROADCAST"
  | "FANOUT_STARTED"
  | "CHANNEL_SENT"
  | "CHANNEL_FAILED"
  | "PUSH_RECEIPT"
  | "ACKED"
  | "ESCALATED_VOLUNTEERS"
  | "SMS_RECEIVED"
  | "CANCELLED"
  | "RESOLVED";

export interface AlertEventRecord {
  alertId: string;
  type: AlertEventType;
  at: Date;
  meta?: Record<string, unknown>;
}

const memoryEvents: AlertEventRecord[] = [];
const MAX_MEMORY_EVENTS = 5000;

export async function recordAlertEvent(
  alertId: string,
  type: AlertEventType,
  meta?: Record<string, unknown>,
  at: Date = new Date()
): Promise<void> {
  const record: AlertEventRecord = { alertId, type, at, meta };
  memoryEvents.push(record);
  if (memoryEvents.length > MAX_MEMORY_EVENTS) memoryEvents.shift();

  if (isDbConnected()) {
    try {
      await AlertEventModel.create(record);
    } catch {
      // memory copy remains
    }
  }
}

export async function listAlertEvents(alertId?: string): Promise<AlertEventRecord[]> {
  if (isDbConnected()) {
    try {
      const query = alertId ? { alertId } : {};
      const docs = await AlertEventModel.find(query).sort({ at: 1 }).limit(20000).lean();
      return docs.map((d: any) => ({
        alertId: d.alertId,
        type: d.type,
        at: new Date(d.at),
        meta: d.meta,
      }));
    } catch {
      // fall through
    }
  }
  return memoryEvents
    .filter((e) => !alertId || e.alertId === alertId)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}
