import mongoose from "mongoose";
import {
  config,
  hasDatabaseInMongoUri,
  hasPlaceholderMongoUri,
  isValidMongoUriScheme,
  maskMongoUri,
} from "../config";
import {
  UserModel,
  GuardianModel,
  VolunteerModel,
  SosAlertModel,
  LocationHistoryModel,
} from "../models";
import { seedDefaultUsers, purgeExpiredLocationHistory } from "./seed";

let isConnected = false;
let listenersAttached = false;
let cleanupTimer: NodeJS.Timeout | null = null;

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on("disconnected", () => {
    isConnected = false;
    console.warn("⚠️ MongoDB disconnected. Operations will use in-memory fallback until reconnected.");
  });

  mongoose.connection.on("reconnected", () => {
    isConnected = true;
    console.log("✅ MongoDB connection restored.");
  });

  mongoose.connection.on("error", (err) => {
    if (mongoose.connection.readyState !== 1) {
      isConnected = false;
    }
    console.warn(`⚠️ MongoDB connection error: ${err.message}`);
  });
}

export async function connectDB(): Promise<boolean> {
  if (isConnected && mongoose.connection.readyState === 1) return true;

  attachConnectionListeners();

  if (!isValidMongoUriScheme(config.mongoUri)) {
    console.warn(
      `⚠️ Invalid MONGODB_URI scheme in apps/backend/.env ("${maskMongoUri(config.mongoUri)}"). Expected mongodb:// or mongodb+srv://. Running with fallback in-memory data store.`
    );
    isConnected = false;
    return false;
  }

  if (hasPlaceholderMongoUri(config.mongoUri)) {
    console.warn(
      `⚠️ MONGODB_URI in apps/backend/.env still contains placeholder values (e.g. <username>, <password>, <cluster>). Replace them with your real MongoDB instance link. Running with fallback in-memory data store.`
    );
    isConnected = false;
    return false;
  }

  const isSrvUri = config.mongoUri.startsWith("mongodb+srv://");
  const connectOptions: mongoose.ConnectOptions = {
    serverSelectionTimeoutMS: isSrvUri ? 8000 : 3000,
    connectTimeoutMS: 10000,
  };

  if (!hasDatabaseInMongoUri(config.mongoUri)) {
    connectOptions.dbName = config.mongoDbName;
  }

  try {
    await mongoose.connect(config.mongoUri, connectOptions);
    isConnected = true;
    const dbName = mongoose.connection.name || config.mongoDbName;
    console.log(`✅ Connected to MongoDB (${dbName}) at ${maskMongoUri(config.mongoUri)}`);

    // Ensure indexes (including 30-day TTL on LocationHistory)
    await Promise.all([
      UserModel.syncIndexes().catch(() => {}),
      GuardianModel.syncIndexes().catch(() => {}),
      VolunteerModel.syncIndexes().catch(() => {}),
      SosAlertModel.syncIndexes().catch(() => {}),
      LocationHistoryModel.syncIndexes().catch(() => {}),
    ]);

    await seedDefaultUsers().catch((err) => {
      console.warn("Seed check warning:", err.message);
    });

    const purged = await purgeExpiredLocationHistory().catch(() => 0);
    if (purged > 0) {
      console.log(`🧹 Purged ${purged} expired (>30 days) location history records`);
    }

    if (!cleanupTimer) {
      cleanupTimer = setInterval(() => {
        if (isDbConnected()) {
          purgeExpiredLocationHistory().catch(() => {});
        }
      }, 60 * 60 * 1000);
      cleanupTimer.unref();
    }

    return true;
  } catch (err: any) {
    console.warn(
      `ℹ️ MongoDB connection not available (${err.message}). SafeHer is running with fallback in-memory data store.`
    );
    if (!config.hasConfiguredMongoUri) {
      console.warn(
        `ℹ️ Tip: Set MONGODB_URI in apps/backend/.env (e.g. a MongoDB Atlas URI) to persist data without installing MongoDB locally.`
      );
    }
    isConnected = false;
    return false;
  }
}

export function isDbConnected(): boolean {
  return isConnected && mongoose.connection.readyState === 1;
}
