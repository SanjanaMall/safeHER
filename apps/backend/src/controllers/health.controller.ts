import type { Request, Response } from "express";
import mongoose from "mongoose";
import { config } from "../config";
import { isDbConnected } from "../db/connection";

export function getHealth(_req: Request, res: Response): void {
  const dbConnected = isDbConnected();
  res.status(200).json({
    success: true,
    message: "SafeHer backend is running",
    database: {
      connected: dbConnected,
      mode: dbConnected ? "mongodb" : "in-memory-fallback",
      configured: config.hasConfiguredMongoUri,
      dbName: dbConnected ? mongoose.connection.name || config.mongoDbName : null,
    },
    timestamp: new Date().toISOString(),
  });
}
