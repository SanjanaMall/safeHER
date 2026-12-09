import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import { config } from "./config";
import healthRoutes from "./routes/health.routes";
import locationRoutes from "./routes/location.routes";
import authRoutes from "./routes/auth.routes";
import sosRoutes from "./routes/sos.routes";
import pushRoutes from "./routes/push.routes";
import smsApiRoutes from "./routes/smsApi.routes";
import smsWebhookRoutes from "./routes/smsWebhook.routes";
import volunteerRoutes from "./routes/volunteer.routes";
import metricsRoutes from "./routes/metrics.routes";

const app = express();

// Needed behind a tunnel / proxy so req.ip is the real client
app.set("trust proxy", 1);

app.use(
  cors({
    origin: config.corsOrigin,
  })
);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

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
app.use("/api/push", pushRoutes);
app.use("/api/sms", smsApiRoutes);
app.use("/api/volunteer", volunteerRoutes);
app.use("/api/metrics", metricsRoutes);
app.use("/webhooks", smsWebhookRoutes);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled API error:", err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({
    success: false,
    error: err?.message || "Internal server error",
  });
});

export default app;
