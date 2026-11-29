import "dotenv/config";

export const config = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv: process.env.NODE_ENV || "development",
  corsOrigins: (process.env.CORS_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  sms: {
    encKey: process.env.SMS_ENC_KEY || "",
    gatewayToken: process.env.SMS_GATEWAY_TOKEN || "",
    maxAgeMin: Number(process.env.SMS_MAX_AGE_MIN) || 30,
    futureSkewMin: 2
  }
};
