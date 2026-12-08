import { PushSubscriptionModel } from "../models";
import { isDbConnected } from "../db/connection";

export interface PushSub {
  key: string;
  userId: string;
  kind: "webpush" | "expo";
  endpoint?: string;
  token?: string;
  keys?: { p256dh: string; auth: string };
  userAgent?: string;
  createdAt: Date;
  lastSeenAt: Date;
}

const memorySubs = new Map<string, PushSub>();

export async function savePushSub(
  input: Omit<PushSub, "createdAt" | "lastSeenAt">
): Promise<PushSub> {
  const now = new Date();
  const existing = memorySubs.get(input.key);
  const record: PushSub = {
    ...input,
    createdAt: existing?.createdAt || now,
    lastSeenAt: now,
  };
  memorySubs.set(record.key, record);

  if (isDbConnected()) {
    try {
      await PushSubscriptionModel.findOneAndUpdate(
        { key: record.key },
        { $set: { ...input, lastSeenAt: now } },
        { upsert: true, new: true }
      );
    } catch {
      // memory copy remains
    }
  }
  return record;
}

export async function removePushSub(key: string): Promise<void> {
  memorySubs.delete(key);
  if (isDbConnected()) {
    try {
      await PushSubscriptionModel.deleteOne({ key });
    } catch {
      // ignore
    }
  }
}

export async function getPushSubsForUsers(userIds: string[]): Promise<PushSub[]> {
  const wanted = new Set(userIds.filter(Boolean));
  if (wanted.size === 0) return [];

  const byKey = new Map<string, PushSub>();
  if (isDbConnected()) {
    try {
      const docs = await PushSubscriptionModel.find({ userId: { $in: Array.from(wanted) } }).lean();
      for (const d of docs as any[]) {
        byKey.set(d.key, {
          key: d.key,
          userId: d.userId,
          kind: d.kind,
          endpoint: d.endpoint,
          token: d.token,
          keys: d.keys,
          userAgent: d.userAgent,
          createdAt: new Date(d.createdAt),
          lastSeenAt: new Date(d.lastSeenAt),
        });
      }
    } catch {
      // fall through to memory
    }
  }
  for (const sub of memorySubs.values()) {
    if (wanted.has(sub.userId) && !byKey.has(sub.key)) byKey.set(sub.key, sub);
  }
  return Array.from(byKey.values());
}
