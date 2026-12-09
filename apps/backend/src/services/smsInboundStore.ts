import { SmsInboundModel } from "../models";
import type { SmsInboundResult } from "../models";
import { isDbConnected } from "../db/connection";

export interface SmsInboundRecord {
  fromNumber: string;
  rawBody: string;
  receivedAt: Date;
  result: SmsInboundResult;
  userId?: string;
  alertId?: string;
}

const memoryInbound: SmsInboundRecord[] = [];

export async function logInbound(record: SmsInboundRecord): Promise<void> {
  memoryInbound.push(record);
  if (memoryInbound.length > 2000) memoryInbound.shift();
  if (isDbConnected()) {
    try {
      await SmsInboundModel.create(record);
    } catch {
      // memory copy remains
    }
  }
}

export async function listInbound(limit = 20): Promise<SmsInboundRecord[]> {
  if (isDbConnected()) {
    try {
      const docs = await SmsInboundModel.find({}).sort({ receivedAt: -1 }).limit(limit).lean();
      return docs.map((d: any) => ({
        fromNumber: d.fromNumber,
        rawBody: d.rawBody,
        receivedAt: new Date(d.receivedAt),
        result: d.result,
        userId: d.userId,
        alertId: d.alertId,
      }));
    } catch {
      // fall through
    }
  }
  return memoryInbound.slice(-limit).reverse();
}
