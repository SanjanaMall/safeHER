import express from "express";
import cors from "cors";
import healthRoutes from "./routes/health.routes";
import devRoutes from "./routes/dev.routes";
import smsRoutes from "./routes/sms.routes";
import { config } from "./config";

const app = express();

app.set("trust proxy", 1);

app.use(
  cors({
    origin: config.corsOrigins
  })
);

app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Welcome to SafeHer API"
  });
});

app.use("/api/health", healthRoutes);

if (config.nodeEnv !== "production") {
  app.use("/api/dev", devRoutes);
}

app.use("/webhooks", smsRoutes);

export default app;
