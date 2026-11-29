import { encode, currentMinute } from "@safeher/sms-protocol";
import { config } from "../config";
import { prisma } from "../lib/prisma";
import { encryptSecret, randomSecretHex, randomShortId } from "../lib/crypto";

const TEST_PHONE = "+910000000001";
const GUARDIAN_PHONE = "+910000000002";
const OPEN = ["ACTIVE", "ACKNOWLEDGED"] as const;

async function provision() {
  const secret = randomSecretHex();
  const existing = await prisma.user.findUnique({ where: { phone: TEST_PHONE } });
  const smsId = existing?.smsId ?? randomShortId();
  const user = await prisma.user.upsert({
    where: { phone: TEST_PHONE },
    create: { phone: TEST_PHONE, name: "Test User", role: "WOMAN", smsId, smsSecretEnc: encryptSecret(secret), smsCounter: 0 },
    update: { smsId, smsSecretEnc: encryptSecret(secret), smsCounter: 0, smsKeyVersion: { increment: 1 } }
  });
  const guardian = await prisma.user.upsert({
    where: { phone: GUARDIAN_PHONE },
    create: { phone: GUARDIAN_PHONE, name: "Test Guardian", role: "GUARDIAN" },
    update: {}
  });
  await prisma.guardianLink.upsert({
    where: { userId_guardianId: { userId: user.id, guardianId: guardian.id } },
    create: { userId: user.id, guardianId: guardian.id, status: "ACTIVE" },
    update: { status: "ACTIVE" }
  });
  await prisma.alert.updateMany({
    where: { userId: user.id, status: { in: [...OPEN] } },
    data: { status: "CANCELLED" }
  });
  return { user, smsId, secret };
}

function cleanBase(raw: string | undefined): string {
  if (!raw || !/^https?:\/\//.test(raw)) throw new Error("Pass the base URL, e.g. https://xxxx.trycloudflare.com");
  return raw.replace(/\/+$/, "");
}

async function status(): Promise<void> {
  const rows = await prisma.smsInbound.findMany({ orderBy: { receivedAt: "desc" }, take: 5 });
  console.log("\nLast 5 inbound SMS:");
  console.table(
    rows.map((r) => ({ receivedAt: r.receivedAt.toISOString(), result: r.result, from: r.fromNumber, alertId: r.alertId ?? "" }))
  );
  const alerts = await prisma.alert.findMany({
    where: { status: { in: [...OPEN] } },
    include: { locations: true, notifications: true },
    orderBy: { createdAt: "desc" },
    take: 5
  });
  console.log("\nOpen alerts:");
  console.table(
    alerts.map((a) => ({ id: a.id, source: a.source, status: a.status, locations: a.locations.length, notifications: a.notifications.length }))
  );
}

async function main(): Promise<void> {
  const [mode, arg] = process.argv.slice(2);

  if (mode === "make") {
    const { smsId, secret } = await provision();
    const m = (counter: number, lat: number, lng: number) =>
      encode({ shortId: smsId, lat, lng, minute: currentMinute(), counter }, secret);
    console.log("\nSend these from another phone to the gateway SIM, in order.");
    console.log(`They stay valid for ${config.sms.maxAgeMin} minutes. Run this command again for fresh ones.\n`);
    console.log("Message 1 (creates the alert):");
    console.log(m(1, 23.2599, 77.4126));
    console.log("\nMessage 2 (adds a location update):");
    console.log(m(2, 23.2605, 77.4131));
    console.log("");
  } else if (mode === "send") {
    const base = cleanBase(arg);
    const { smsId, secret } = await provision();
    const message = encode({ shortId: smsId, lat: 23.2599, lng: 77.4126, minute: currentMinute(), counter: 1 }, secret);
    const res = await fetch(`${base}/webhooks/sms-inbound`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-token": config.sms.gatewayToken },
      body: JSON.stringify({ event: "sms:received", payload: { messageId: "tool-test", message, phoneNumber: "+910000000099" } })
    });
    console.log(`HTTP ${res.status}: ${await res.text()}`);
    await status();
  } else if (mode === "url") {
    const base = cleanBase(arg);
    console.log("\nWebhook URL to register in the gateway app:\n");
    console.log(`${base}/webhooks/sms-inbound?token=${encodeURIComponent(config.sms.gatewayToken)}\n`);
    console.log("Treat this URL like a password. Do not share or commit it.\n");
  } else if (mode === "status") {
    await status();
  } else {
    console.log("Usage: sms-tool make | send <baseUrl> | url <baseUrl> | status");
  }
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await prisma.$disconnect();
  process.exit(1);
});
