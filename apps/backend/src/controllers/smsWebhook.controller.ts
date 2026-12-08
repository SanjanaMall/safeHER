import type { Request, Response } from "express";
import { decode, verify, currentMinute } from "@safeher/sms-protocol";
import type { SmsInboundResult } from "../models";
import { config } from "../config";
import { allow } from "../services/rateLimiter";
import { acceptCounter, getCredentialBySmsId, readSecret } from "../services/smsCredentialStore";
import { logInbound } from "../services/smsInboundStore";
import { startSos } from "../services/sosService";
import { recordAlertEvent } from "../services/alertEvents";

function pick(...vals: unknown[]): string {
  for (const v of vals) if (typeof v === "string" && v) return v;
  return "";
}

// Accepts Twilio-style (Body/From) and the SMS Gateway for Android shape
// ({ event: "sms:received", payload: { message, phoneNumber } }).
function extractMessage(b: any): { event: string; from: string; body: string } {
  const p = b?.payload ?? {};
  return {
    event: pick(b?.event),
    from: pick(b?.From, b?.from, b?.phoneNumber, p.phoneNumber, p.from, p.sender),
    body: pick(b?.Body, b?.message, b?.text, p.message, p.text, p.body),
  };
}

export async function inboundSms(req: Request, res: Response): Promise<void> {
  const receivedAt = new Date();
  const { event, from, body } = extractMessage(req.body ?? {});
  const done = (): void => {
    res.status(200).json({ received: true });
  };

  // Ignore gateway events that are not incoming SMS (pings, sent/delivered receipts).
  if (event && event !== "sms:received") return done();

  // Privacy: a gateway SIM receives everyone's SMS. Only keep text that looks like an SOS message.
  const storedBody = body.startsWith("SH1|") ? body.slice(0, 500) : "[non-SOS message, not stored]";
  const log = (result: SmsInboundResult, extra: { userId?: string; alertId?: string } = {}) =>
    logInbound({ fromNumber: from || "unknown", rawBody: storedBody, receivedAt, result, ...extra });

  const msg = decode(body);
  if (!msg) {
    await log("MALFORMED");
    return done();
  }

  if (!allow(`sms:${msg.shortId}`, 10, 60_000)) {
    console.warn(`[sms] rate limited shortId=${msg.shortId}`);
    return done();
  }

  const credential = await getCredentialBySmsId(msg.shortId);
  if (!credential) {
    await log("UNKNOWN_USER");
    return done();
  }

  let secret: string;
  try {
    secret = readSecret(credential);
  } catch {
    console.error(`[sms] cannot decrypt secret for user ${credential.userId}`);
    await log("BAD_MAC", { userId: credential.userId });
    return done();
  }

  if (!verify(msg.signedPart, msg.mac, secret)) {
    await log("BAD_MAC", { userId: credential.userId });
    return done();
  }

  const age = currentMinute(receivedAt.getTime()) - msg.minute;
  if (age > config.sms.maxAgeMin || age < -config.sms.futureSkewMin) {
    await log("STALE", { userId: credential.userId });
    return done();
  }

  if (!(await acceptCounter(credential.userId, msg.counter))) {
    await log("REPLAY", { userId: credential.userId });
    return done();
  }

  const composedAt = new Date(msg.minute * 60_000);
  const result = await startSos({
    userId: credential.userId,
    source: "SMS",
    latitude: msg.lat,
    longitude: msg.lng,
    composedAt,
    triggeredAtClient: composedAt,
  });

  await recordAlertEvent(
    result.alert.alertId,
    "SMS_RECEIVED",
    { composedAt: composedAt.toISOString(), counter: msg.counter, created: result.created, from },
    receivedAt
  );
  await log("ACCEPTED", { userId: credential.userId, alertId: result.alert.alertId });
  done();
}
