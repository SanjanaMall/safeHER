import { SmsCredentialModel } from "../models";
import { isDbConnected } from "../db/connection";
import { decryptSecret, encryptSecret, randomSecretHex, randomShortId } from "./secretCrypto";

export interface SmsCredential {
  userId: string;
  smsId: string;
  secretEnc: string;
  keyVersion: number;
  counter: number;
}

const memoryByUser = new Map<string, SmsCredential>();
const memoryBySmsId = new Map<string, SmsCredential>();

async function smsIdTaken(smsId: string): Promise<boolean> {
  if (memoryBySmsId.has(smsId)) return true;
  if (isDbConnected()) {
    try {
      return Boolean(await SmsCredentialModel.exists({ smsId }));
    } catch {
      return false;
    }
  }
  return false;
}

async function uniqueSmsId(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const id = randomShortId(8);
    if (!(await smsIdTaken(id))) return id;
  }
  throw new Error("could not generate a unique smsId");
}

export async function getCredentialByUser(userId: string): Promise<SmsCredential | null> {
  const fromMemory = memoryByUser.get(userId);
  if (fromMemory) return fromMemory;
  if (isDbConnected()) {
    try {
      const doc = await SmsCredentialModel.findOne({ userId }).lean();
      if (doc) return cache(toCredential(doc));
    } catch {
      // ignore
    }
  }
  return null;
}

export async function getCredentialBySmsId(smsId: string): Promise<SmsCredential | null> {
  if (isDbConnected()) {
    try {
      const doc = await SmsCredentialModel.findOne({ smsId }).lean();
      if (doc) return cache(toCredential(doc));
    } catch {
      // fall through
    }
  }
  return memoryBySmsId.get(smsId) || null;
}

/** Creates or rotates a user's signing secret. The raw secret is returned only here. */
export async function provisionCredential(
  userId: string
): Promise<{ smsId: string; secret: string; keyVersion: number }> {
  const existing = await getCredentialByUser(userId);
  const smsId = existing?.smsId || (await uniqueSmsId());
  const secret = randomSecretHex();
  const keyVersion = (existing?.keyVersion || 0) + 1;
  const record: SmsCredential = {
    userId,
    smsId,
    secretEnc: encryptSecret(secret),
    keyVersion,
    counter: 0,
  };
  cache(record);

  if (isDbConnected()) {
    try {
      await SmsCredentialModel.findOneAndUpdate(
        { userId },
        { $set: record },
        { upsert: true, new: true }
      );
    } catch {
      // memory copy remains
    }
  }
  return { smsId, secret, keyVersion };
}

export function readSecret(credential: SmsCredential): string {
  return decryptSecret(credential.secretEnc);
}

/** Atomically accepts a counter only if it is greater than the stored one (replay protection). */
export async function acceptCounter(userId: string, counter: number): Promise<boolean> {
  if (isDbConnected()) {
    try {
      const updated = await SmsCredentialModel.findOneAndUpdate(
        { userId, counter: { $lt: counter } },
        { $set: { counter } },
        { new: true }
      ).lean();
      if (updated) {
        cache(toCredential(updated));
        return true;
      }
      return false;
    } catch {
      // fall through to memory
    }
  }
  const current = memoryByUser.get(userId);
  if (!current || current.counter >= counter) return false;
  current.counter = counter;
  return true;
}

function cache(record: SmsCredential): SmsCredential {
  memoryByUser.set(record.userId, record);
  memoryBySmsId.set(record.smsId, record);
  return record;
}

function toCredential(doc: any): SmsCredential {
  return {
    userId: doc.userId,
    smsId: doc.smsId,
    secretEnc: doc.secretEnc,
    keyVersion: doc.keyVersion || 1,
    counter: doc.counter || 0,
  };
}
