import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import { config } from "./config";
import healthRoutes from "./routes/health.routes";
import locationRoutes from "./routes/location.routes";
import authRoutes from "./routes/auth.routes";
import sosRoutes from "./routes/sos.routes";
import mediaRoutes from "./routes/media.routes";

const app = express();

app.use(
  cors({
    origin: config.corsOrigin,
  })
);

app.use(express.json());

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Welcome to SafeHer API with MongoDB & Multi-User Support",
  });
});

app.use("/api/health", healthRoutes);
app.use("/api/location", locationRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/sos", sosRoutes);
app.use("/api/media", mediaRoutes);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled API error:", err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({
    success: false,
    error: err?.message || "Internal server error",
  });
});

export default app;
