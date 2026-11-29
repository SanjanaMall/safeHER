import type { Request, Response } from "express";
import { decode, verify, currentMinute } from "@safeher/sms-protocol";
import type { SmsInboundResult } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { decryptSecret } from "../lib/crypto";
import { allow } from "../lib/rateLimit";
import { fanOut } from "../lib/fanout";
import { config } from "../config";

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
    body: pick(b?.Body, b?.message, b?.text, p.message, p.text, p.body)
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
    prisma.smsInbound.create({
      data: { fromNumber: from || "unknown", rawBody: storedBody, receivedAt, result, ...extra }
    });

  const msg = decode(body);
  if (!msg) {
    await log("MALFORMED");
    return done();
  }

  if (!allow(msg.shortId)) {
    console.warn(`[sms] rate limited shortId=${msg.shortId}`);
    return done();
  }

  const user = await prisma.user.findUnique({ where: { smsId: msg.shortId } });
  if (!user || !user.smsSecretEnc) {
    await log("UNKNOWN_USER");
    return done();
  }

  let secret: string;
  try {
    secret = decryptSecret(user.smsSecretEnc);
  } catch {
    console.error(`[sms] cannot decrypt secret for user ${user.id}`);
    await log("BAD_MAC", { userId: user.id });
    return done();
  }

  if (!verify(msg.signedPart, msg.mac, secret)) {
    await log("BAD_MAC", { userId: user.id });
    return done();
  }

  const age = currentMinute(receivedAt.getTime()) - msg.minute;
  if (age > config.sms.maxAgeMin || age < -config.sms.futureSkewMin) {
    await log("STALE", { userId: user.id });
    return done();
  }

  const bumped = await prisma.user.updateMany({
    where: { id: user.id, smsCounter: { lt: msg.counter } },
    data: { smsCounter: msg.counter }
  });
  if (bumped.count === 0) {
    await log("REPLAY", { userId: user.id });
    return done();
  }

  const location = { lat: msg.lat, lng: msg.lng, recordedAt: new Date(msg.minute * 60000) };
  const active = await prisma.alert.findFirst({
    where: { userId: user.id, status: { in: ["ACTIVE", "ACKNOWLEDGED"] } },
    orderBy: { createdAt: "desc" }
  });

  let alertId: string;
  let created = false;
  if (active) {
    await prisma.alertLocation.create({ data: { alertId: active.id, ...location } });
    alertId = active.id;
  } else {
    const alert = await prisma.alert.create({
      data: { userId: user.id, source: "SMS", locations: { create: location } }
    });
    alertId = alert.id;
    created = true;
  }

  await log("ACCEPTED", { userId: user.id, alertId });
  await prisma.auditLog.create({
    data: { actor: user.id, action: created ? "SOS_SMS_CREATED" : "SOS_SMS_LOCATION", target: alertId }
  });
  if (created) await fanOut(alertId);
  done();
}
