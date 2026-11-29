import type { AddressInfo } from "node:net";
import { encode, currentMinute } from "@safeher/sms-protocol";
import app from "../app";
import { config } from "../config";
import { prisma } from "../lib/prisma";

const TEST_PHONE = "+910000000001";
const GUARDIAN_PHONE = "+910000000002";
const SENDER = "+910000000099";

async function main(): Promise<void> {
  if (config.nodeEnv === "production") throw new Error("refusing to run in production");

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const startedAt = new Date();
  let failures = 0;

  const check = (name: string, ok: boolean, detail = ""): void => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " - " + detail : ""}`);
    if (!ok) failures++;
  };

  const post = (path: string, body: unknown, token: string | null = config.sms.gatewayToken) =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-gateway-token": token } : {}) },
      body: JSON.stringify(body)
    });

  const reg = (await (await post("/api/dev/register", { phone: TEST_PHONE, name: "Test User" })).json()) as {
    userId: string;
    smsId: string;
    smsSecret: string;
  };
  await post("/api/dev/link", { userPhone: TEST_PHONE, guardianPhone: GUARDIAN_PHONE, guardianName: "Test Guardian" });
  await prisma.alert.updateMany({
    where: { userId: reg.userId, status: { in: ["ACTIVE", "ACKNOWLEDGED"] } },
    data: { status: "CANCELLED" }
  });

  const send = (text: string) => post("/webhooks/sms-inbound", { from: SENDER, message: text });
  const now = currentMinute();
  const P = { shortId: reg.smsId, lat: 23.2599, lng: 77.4126, minute: now, counter: 1 };

  await send(encode(P, reg.smsSecret));
  await send(encode(P, reg.smsSecret));
  await send(encode({ ...P, counter: 2 }, reg.smsSecret).replace("23.25990", "23.26990"));
  await send(encode({ ...P, minute: now - (config.sms.maxAgeMin + 60), counter: 2 }, reg.smsSecret));
  await send("hello");
  await send(encode({ ...P, shortId: "zzzz9999" }, reg.smsSecret));
  await send(encode({ ...P, counter: 2, lat: 23.2601, lng: 77.413 }, reg.smsSecret));
  const noToken = await post("/webhooks/sms-inbound", { from: SENDER, message: "x" }, null);

  const rows = await prisma.smsInbound.findMany({
    where: { fromNumber: SENDER, receivedAt: { gte: startedAt } },
    orderBy: { receivedAt: "asc" }
  });
  const got = rows.map((r) => r.result);
  const expected = ["ACCEPTED", "REPLAY", "BAD_MAC", "STALE", "MALFORMED", "UNKNOWN_USER", "ACCEPTED"];
  check("inbound results, in order", JSON.stringify(got) === JSON.stringify(expected), `got ${got.join(",")}`);
  check("missing gateway token returns 401", noToken.status === 401);

  const alerts = await prisma.alert.findMany({
    where: { userId: reg.userId, source: "SMS", status: { in: ["ACTIVE", "ACKNOWLEDGED"] } },
    include: { locations: true, notifications: true }
  });
  check("exactly one SMS alert is active", alerts.length === 1, `found ${alerts.length}`);
  check("second valid SMS appended a location", alerts[0]?.locations.length === 2, `found ${alerts[0]?.locations.length}`);
  check("guardian notification row created once", alerts[0]?.notifications.length === 1, `found ${alerts[0]?.notifications.length}`);

  server.close();
  await prisma.$disconnect();
  console.log(failures === 0 ? "\nALL SMS CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
