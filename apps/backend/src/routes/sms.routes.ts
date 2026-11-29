import { Router } from "express";
import rateLimit from "express-rate-limit";
import { gatewayAuth } from "../middleware/gatewayAuth";
import { inboundSms } from "../controllers/sms.controller";

const router = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false
});

router.post("/sms-inbound", limiter, gatewayAuth, inboundSms);

export default router;
