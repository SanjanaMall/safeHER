/**
 * The checks behind `pnpm --filter backend test:flow`.
 * They only talk to the API (api / openStream), so the same checks can run over real HTTP.
 */
import { encode, currentMinute } from "@safeher/sms-protocol";
import { ConsoleSmsProvider, getSmsProvider } from "../services/smsService";
import { listDeliveries } from "../services/deliveryStore";
import { makeReceiptToken } from "../services/secretCrypto";

export interface ApiResult {
  status: number;
  json: any;
}

export interface StreamHandle {
  status: number;
  text: () => string;
  close: () => void;
}

export interface FlowContext {
  api: (
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers?: Record<string, string>
  ) => Promise<ApiResult>;
  openStream: (path: string) => Promise<StreamHandle>;
  check: (name: string, ok: boolean, detail?: string) => void;
  sleep: (ms: number) => Promise<void>;
  gatewayToken: string;
}

export async function runFlowChecks(ctx: FlowContext): Promise<void> {
  const { api, openStream, check, sleep } = ctx;
  const GATEWAY = ctx.gatewayToken;

  const profile = (name: string, phoneNumber: string, role: string) => ({
    name,
    phoneNumber,
    role,
    address: "12 Test Road, Bhopal",
    age: 26,
    occupation: "Engineer",
  });
  const userIdOf = (token: string): string =>
    JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).userId;

  // ---- accounts ----
  const reg = async (name: string, phone: string, role: string) => {
    const r = await api("POST", "/api/auth/register", undefined, profile(name, phone, role));
    if (r.status !== 201) throw new Error(`register ${role} failed: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json.token as string;
  };
  const userToken = await reg("Test User", "+91 90000 11111", "user");
  const guardianToken = await reg("Test Guardian", "+91 91111 22222", "guardian");
  const volunteerToken = await reg("Test Volunteer", "+91 92222 33333", "volunteer");
  const strangerToken = await reg("Stranger", "+91 93333 44444", "user");
  const userId = userIdOf(userToken);

  // ---- guardians, subscriptions, volunteer position ----
  const g = await api("POST", "/api/auth/guardians", userToken, {
    guardians: [{ name: "Test Guardian", phone: "+91 91111 22222", relationship: "Friend", isPrimary: true }],
  });
  check("user can save a guardian", g.status === 200, `status ${g.status}`);

  const sub = (n: string) => ({ subscription: { endpoint: `https://push.example.test/${n}`, keys: { p256dh: "test-p256dh", auth: "test-auth" } } });
  check("guardian can enable push", (await api("POST", "/api/push/web-subscribe", guardianToken, sub("guardian"))).status === 201);
  check("volunteer can enable push", (await api("POST", "/api/push/web-subscribe", volunteerToken, sub("volunteer"))).status === 201);
  check(
    "volunteer can report location",
    (await api("PUT", "/api/volunteer/location", volunteerToken, { latitude: 23.2605, longitude: 77.4131 })).status === 200
  );
  check("a user cannot report volunteer location", (await api("PUT", "/api/volunteer/location", userToken, { latitude: 1, longitude: 1 })).status === 403);

  // ---- security ----
  check("SOS trigger without login is rejected", (await api("POST", "/api/sos/trigger", undefined, { userId })).status === 401);
  const denied = await openStream(`/api/location/stream/${userId}?token=${strangerToken}`);
  check("a stranger cannot open the live stream", denied.status === 403, `status ${denied.status}`);
  denied.close();

  // ---- live stream for the guardian ----
  const guardianStream = await openStream(`/api/location/stream/${userId}?token=${guardianToken}`);
  check("linked guardian can open the live stream", guardianStream.status === 200, `status ${guardianStream.status}`);
  const sseText = { get value() { return guardianStream.text(); } };

  // ---- trigger ----
  const t0 = Date.now();
  const trig = await api("POST", "/api/sos/trigger", userToken, {
    latitude: 23.2599,
    longitude: 77.4126,
    address: "Test Road",
    clientAlertId: "client-test-0001",
    triggeredAtClient: new Date().toISOString(),
  });
  const trigMs = Date.now() - t0;
  const alertId: string = trig.json?.alertId;
  check("SOS trigger succeeds", trig.status === 200 && trig.json?.created === true && Boolean(alertId), `status ${trig.status}, ${trigMs} ms`);

  const retry = await api("POST", "/api/sos/trigger", userToken, { latitude: 23.2599, longitude: 77.4126, clientAlertId: "client-test-0001" });
  check("retrying the same clientAlertId does not duplicate", retry.json?.created === false && retry.json?.alertId === alertId);

  await sleep(400);
  check("open guardian stream received SOS_TRIGGERED", sseText.value.includes("SOS_TRIGGERED"));

  // ---- access rules ----
  check("stranger cannot read the active SOS", (await api("GET", `/api/sos/active/${userId}`, strangerToken)).status === 403);
  const gActive = await api("GET", `/api/sos/active/${userId}`, guardianToken);
  check("linked guardian can read the active SOS", gActive.status === 200 && gActive.json?.hasActiveSos === true);

  // ---- delivery: guardian push + SMS ----
  const sms = getSmsProvider() as InstanceType<typeof ConsoleSmsProvider>;
  const d1 = await api("GET", `/api/sos/delivery/${alertId}`, userToken);
  const sum1 = d1.json?.summary?.guardian || {};
  check("guardian received a push", sum1.WEBPUSH?.SENT === 1, JSON.stringify(sum1.WEBPUSH));
  check("guardian received an SMS", sum1.SMS?.SENT === 1, JSON.stringify(sum1.SMS));
  check("SMS text names the person and a map link", sms.sent.some((m) => m.to === "+919111122222" && m.text.includes("Test User") && m.text.includes("maps?q=23.2599")));

  // ---- push receipt (proves real delivery) ----
  const rows = await listDeliveries(alertId);
  const gPush = rows.find((r) => r.recipientRole === "guardian" && r.channel === "WEBPUSH");
  const badReceipt = await api("POST", "/api/push/receipt", undefined, { deliveryId: gPush?.deliveryId, receiptToken: "wrong" });
  check("a forged push receipt is rejected", badReceipt.status === 403);
  const goodReceipt = await api("POST", "/api/push/receipt", undefined, { deliveryId: gPush?.deliveryId, receiptToken: makeReceiptToken(gPush!.deliveryId) });
  check("a valid push receipt is accepted", goodReceipt.status === 200);

  // ---- volunteer escalation (delay is 1 s in this test) ----
  await sleep(1600);
  const d2 = await api("GET", `/api/sos/delivery/${alertId}`, userToken);
  check("volunteer nearby was alerted after the delay", d2.json?.summary?.volunteer?.WEBPUSH?.SENT === 1, JSON.stringify(d2.json?.summary?.volunteer));

  // ---- acknowledge ----
  check("stranger cannot acknowledge", (await api("POST", "/api/sos/ack", strangerToken, { alertId })).status === 403);
  check("the person in danger cannot acknowledge", (await api("POST", "/api/sos/ack", userToken, { alertId })).status === 403);
  const ack = await api("POST", "/api/sos/ack", guardianToken, { alertId });
  check("guardian acknowledges", ack.status === 200 && ack.json?.firstAck === true);
  const ack2 = await api("POST", "/api/sos/ack", guardianToken, { alertId });
  check("second acknowledge is harmless", ack2.status === 200 && ack2.json?.firstAck === false);
  await sleep(100);
  check("stream received SOS_ACKED", sseText.value.includes("SOS_ACKED"));
  const d3 = await api("GET", `/api/sos/delivery/${alertId}`, userToken);
  check("alert shows who acknowledged", d3.json?.acknowledgedBy === "Test Guardian");

  // ---- end the first alert ----
  check("user can cancel", (await api("POST", "/api/sos/cancel", userToken, {})).status === 200);
  const afterCancel = await api("GET", `/api/sos/active/${userId}`, userToken);
  check("no active SOS after cancel", afterCancel.json?.hasActiveSos === false);

  // ---- offline SMS path ----
  check("only user accounts can provision SMS", (await api("POST", "/api/sms/provision", guardianToken, {})).status === 403);
  const prov = await api("POST", "/api/sms/provision", userToken, {});
  check("user provisions an SMS secret", prov.status === 201 && Boolean(prov.json?.secret) && Boolean(prov.json?.smsId));
  const { smsId, secret } = prov.json;

  const inbound = (message: string, token: string | null = GATEWAY) =>
    api("POST", "/webhooks/sms-inbound", undefined, { event: "sms:received", payload: { message, phoneNumber: "+910000000099" } }, token ? { "x-gateway-token": token } : {});

  const now = currentMinute();
  const P = { shortId: smsId, lat: 23.2599, lng: 77.4126, minute: now, counter: 1 };

  check("webhook rejects a missing token", (await inbound("x", null)).status === 401);
  await inbound(encode(P, secret)); // ACCEPTED: creates the alert
  await inbound(encode(P, secret)); // REPLAY
  await inbound(encode({ ...P, counter: 2 }, secret).replace("23.25990", "23.26990")); // BAD_MAC
  await inbound(encode({ ...P, minute: now - 90, counter: 2 }, secret)); // STALE
  await inbound("hello, call me later"); // MALFORMED (a normal text message)
  await inbound(encode({ ...P, shortId: "zzzz9999" }, secret)); // UNKNOWN_USER
  await sleep(300);

  const smsAlert = await api("GET", `/api/sos/active/${userId}`, userToken);
  check("SMS created an active alert", smsAlert.json?.hasActiveSos === true);
  check("the alert is marked as coming from SMS", smsAlert.json?.alert?.source === "SMS");
  const smsAlertId: string = smsAlert.json?.alert?.alertId;

  await inbound(encode({ ...P, counter: 2, lat: 23.2601, lng: 77.413 }, secret)); // ACCEPTED: location update
  await sleep(200);
  const smsAlert2 = await api("GET", `/api/sos/active/${userId}`, userToken);
  check("a second SMS updates the same alert", smsAlert2.json?.alert?.alertId === smsAlertId);

  const log = await api("GET", "/api/sms/inbound", undefined, undefined, { "x-gateway-token": GATEWAY });
  const results: string[] = (log.json?.inbound || []).map((r: any) => r.result).reverse();
  check(
    "inbound SMS results, in order",
    JSON.stringify(results) === JSON.stringify(["ACCEPTED", "REPLAY", "BAD_MAC", "STALE", "MALFORMED", "UNKNOWN_USER", "ACCEPTED"]),
    results.join(",")
  );
  const stored = (log.json?.inbound || []).find((r: any) => r.result === "MALFORMED");
  check("non-SOS texts are not stored", stored?.rawBody === "[non-SOS message, not stored]");

  const d4 = await api("GET", `/api/sos/delivery/${smsAlertId}`, userToken);
  check("SMS alert also notified the guardian", d4.json?.summary?.guardian?.SMS?.SENT === 1 && d4.json?.summary?.guardian?.WEBPUSH?.SENT === 1);

  // ---- metrics ----
  const metrics = await api("GET", "/api/metrics/sos", undefined, undefined, { "x-gateway-token": GATEWAY });
  const m = metrics.json?.metrics;
  check("metrics report both alerts", metrics.json?.alertsAnalysed >= 2, `alerts ${metrics.json?.alertsAnalysed}`);
  check("metrics include broadcast and push timings", m?.triggerToSseBroadcastMs?.n >= 2 && m?.triggerToFirstGuardianPushSentMs?.n >= 2);
  console.log("\nTiming from this run (ms, server clock):");
  console.log(`  trigger -> dashboards broadcast  p50=${m?.triggerToSseBroadcastMs?.p50}`);
  console.log(`  trigger -> guardian push sent    p50=${m?.triggerToFirstGuardianPushSentMs?.p50}`);
  console.log(`  trigger -> guardian SMS sent     p50=${m?.triggerToFirstGuardianSmsSentMs?.p50}`);

  await api("POST", "/api/sos/cancel", userToken, {});
  guardianStream.close();
}
