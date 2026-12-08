import { DeliveryLogModel } from "../models";
import { isDbConnected } from "../db/connection";
import { randomId } from "./secretCrypto";

export type DeliveryChannel = "WEBPUSH" | "EXPO" | "SMS";
export type DeliveryStatus = "QUEUED" | "SENT" | "DELIVERED" | "FAILED" | "ACKED";

export interface DeliveryRecord {
  deliveryId: string;
  alertId: string;
  recipientUserId?: string;
  recipientPhone?: string;
  recipientName?: string;
  recipientRole: "guardian" | "volunteer";
  channel: DeliveryChannel;
  status: DeliveryStatus;
  providerId?: string;
  error?: string;
  queuedAt: Date;
  sentAt?: Date;
  deliveredAt?: Date;
  ackedAt?: Date;
}

const memoryDeliveries = new Map<string, DeliveryRecord>();
// Database writes run in the background so a push can be sent immediately;
// later updates wait for the matching create to finish first.
const pendingWrites = new Map<string, Promise<void>>();

export function createDelivery(
  input: Omit<DeliveryRecord, "deliveryId" | "status" | "queuedAt">
): DeliveryRecord {
  const record: DeliveryRecord = {
    ...input,
    deliveryId: randomId("dlv"),
    status: "QUEUED",
    queuedAt: new Date(),
  };
  memoryDeliveries.set(record.deliveryId, record);
  if (isDbConnected()) {
    const write = DeliveryLogModel.create(record)
      .then(() => undefined)
      .catch(() => undefined);
    pendingWrites.set(record.deliveryId, write);
    void write.then(() => pendingWrites.delete(record.deliveryId));
  }
  return record;
}

export async function updateDelivery(
  deliveryId: string,
  patch: Partial<DeliveryRecord>
): Promise<DeliveryRecord | null> {
  const current = memoryDeliveries.get(deliveryId);
  if (current) Object.assign(current, patch);

  if (isDbConnected()) {
    try {
      const pending = pendingWrites.get(deliveryId);
      if (pending) await pending;
      const doc = await DeliveryLogModel.findOneAndUpdate(
        { deliveryId },
        { $set: patch },
        { new: true }
      ).lean();
      if (doc) {
        const plain = toRecord(doc);
        memoryDeliveries.set(deliveryId, plain);
        return plain;
      }
    } catch {
      // fall through
    }
  }
  return current || null;
}

export async function getDelivery(deliveryId: string): Promise<DeliveryRecord | null> {
  const fromMemory = memoryDeliveries.get(deliveryId);
  if (fromMemory) return fromMemory;
  if (isDbConnected()) {
    try {
      const doc = await DeliveryLogModel.findOne({ deliveryId }).lean();
      if (doc) return toRecord(doc);
    } catch {
      // ignore
    }
  }
  return null;
}

export async function listDeliveries(alertId?: string): Promise<DeliveryRecord[]> {
  if (isDbConnected()) {
    try {
      const docs = await DeliveryLogModel.find(alertId ? { alertId } : {})
        .sort({ queuedAt: 1 })
        .limit(20000)
        .lean();
      return docs.map(toRecord);
    } catch {
      // fall through
    }
  }
  return Array.from(memoryDeliveries.values())
    .filter((d) => !alertId || d.alertId === alertId)
    .sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime());
}

function toRecord(doc: any): DeliveryRecord {
  return {
    deliveryId: doc.deliveryId,
    alertId: doc.alertId,
    recipientUserId: doc.recipientUserId,
    recipientPhone: doc.recipientPhone,
    recipientName: doc.recipientName,
    recipientRole: doc.recipientRole,
    channel: doc.channel,
    status: doc.status,
    providerId: doc.providerId,
    error: doc.error,
    queuedAt: new Date(doc.queuedAt),
    sentAt: doc.sentAt ? new Date(doc.sentAt) : undefined,
    deliveredAt: doc.deliveredAt ? new Date(doc.deliveredAt) : undefined,
    ackedAt: doc.ackedAt ? new Date(doc.ackedAt) : undefined,
  };
}

/** Marks a recipient's earlier deliveries for this alert as acknowledged. */
export async function markAckedForRecipient(alertId: string, recipientUserId: string): Promise<void> {
  const rows = await listDeliveries(alertId);
  const ackedAt = new Date();
  await Promise.allSettled(
    rows
      .filter(
        (r) =>
          r.recipientUserId === recipientUserId && (r.status === "SENT" || r.status === "DELIVERED")
      )
      .map((r) => updateDelivery(r.deliveryId, { status: "ACKED", ackedAt }))
  );
}
