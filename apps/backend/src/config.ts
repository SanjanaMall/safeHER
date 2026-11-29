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

export const config = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: envMongoUri || DEFAULT_LOCAL_MONGO_URI,
  mongoDbName: process.env.MONGODB_DB_NAME?.trim() || DEFAULT_MONGO_DB_NAME,
  hasConfiguredMongoUri: Boolean(envMongoUri),
  authSecret: process.env.AUTH_SECRET || "safeher-dev-secret-key",
  corsOrigin: process.env.CORS_ORIGIN?.trim() || "*",
};
