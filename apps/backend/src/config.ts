import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// Load backend .env.local / .env regardless of whether command runs from repo root or apps/backend
const backendDir = path.resolve(__dirname, "..");
for (const envFile of [".env.local", ".env"]) {
  const envPath = path.join(backendDir, envFile);
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}
dotenv.config();

const DEFAULT_LOCAL_MONGO_URI = "mongodb://127.0.0.1:27017/safeher";
const DEFAULT_MONGO_DB_NAME = "safeher";

const rawEnvMongoUri =
  process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim() || "";
const envMongoUri = rawEnvMongoUri.replace(/^["']|["']$/g, "").trim();

export function maskMongoUri(uri: string): string {
  return uri.replace(/(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/i, "$1***:***@");
}

export function isValidMongoUriScheme(uri: string): boolean {
  return /^mongodb(?:\+srv)?:\/\//i.test(uri);
}

export function hasPlaceholderMongoUri(uri: string): boolean {
  return /<(?:username|user|password|pass|cluster|dbname|db)>/i.test(uri);
}

export function hasDatabaseInMongoUri(uri: string): boolean {
  const withoutScheme = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const withoutQuery = withoutScheme.split("?")[0] || "";
  const slashIndex = withoutQuery.indexOf("/");
  if (slashIndex === -1) return false;
  const dbSegment = withoutQuery.slice(slashIndex + 1).trim();
  return dbSegment.length > 0;
}

function envBool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v.trim() === "") return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
}

function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && process.env[name] !== undefined && process.env[name] !== ""
    ? n
    : fallback;
}

const nodeEnv = process.env.NODE_ENV || "development";
if (nodeEnv === "production" && !process.env.AUTH_SECRET) {
  throw new Error("AUTH_SECRET must be set in production");
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv,
  mongoUri: envMongoUri || DEFAULT_LOCAL_MONGO_URI,
  mongoDbName: process.env.MONGODB_DB_NAME?.trim() || DEFAULT_MONGO_DB_NAME,
  hasConfiguredMongoUri: Boolean(envMongoUri),
  authSecret: process.env.AUTH_SECRET || "safeher-dev-secret-key",
  corsOrigin: process.env.CORS_ORIGIN?.trim() || "*",

  // When true, SOS / location / push routes require a valid Bearer token.
  // Set AUTH_ENFORCE=false only for local debugging.
  authEnforce: envBool("AUTH_ENFORCE", true),

  sms: {
    // 32 random bytes, base64. Encrypts each user's offline-SMS signing secret.
    encKey: process.env.SMS_ENC_KEY || "",
    // Shared secret the SMS gateway (phone app / provider) must present to the webhook.
    gatewayToken: process.env.SMS_GATEWAY_TOKEN || "",
    // An SMS composed offline can arrive late; accept it for this many minutes.
    maxAgeMin: envNum("SMS_MAX_AGE_MIN", 30),
    futureSkewMin: 2,
  },

  smsProvider: {
    // "console" (log only) or "gateway" (Android SMS Gateway phone/app API)
    kind: (process.env.SMS_PROVIDER || "console").toLowerCase(),
    gatewayUrl: (process.env.SMS_GATEWAY_URL || "").replace(/\/+$/, ""),
    gatewayUser: process.env.SMS_GATEWAY_USER || "",
    gatewayPass: process.env.SMS_GATEWAY_PASS || "",
    // Verify this path in the gateway app's API docs for your version.
    gatewaySendPath: process.env.SMS_GATEWAY_SEND_PATH || "/messages",
    // The public number users text when offline (shown in the app).
    gatewayNumber: process.env.SMS_GATEWAY_NUMBER || "",
  },

  push: {
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || "",
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || "",
    vapidSubject: process.env.VAPID_SUBJECT || "mailto:admin@safeher.local",
    expoAccessToken: process.env.EXPO_ACCESS_TOKEN || "",
    // true = do not call push services, just mark SENT (tests / demos)
    dryRun: envBool("PUSH_DRY_RUN", false),
  },

  sos: {
    // Volunteers (push/SMS) are alerted if nobody acknowledges within this many seconds.
    volunteerDelaySec: envNum("SOS_VOLUNTEER_DELAY_SEC", 20),
    volunteerRadiusKm: envNum("SOS_VOLUNTEER_RADIUS_KM", 3),
    volunteerWidenFactor: envNum("SOS_VOLUNTEER_WIDEN_FACTOR", 2),
    volunteerMaxPerWave: envNum("SOS_VOLUNTEER_MAX_PER_WAVE", 10),
    volunteerLocationMaxAgeMin: envNum("SOS_VOLUNTEER_LOCATION_MAX_AGE_MIN", 60),
    smsGuardians: envBool("SOS_SMS_GUARDIANS", true),
    smsVolunteers: envBool("SOS_SMS_VOLUNTEERS", false),
    publicWebUrl: (process.env.PUBLIC_WEB_URL || "http://localhost:3000").replace(/\/+$/, ""),
  },
};
