import { Router } from "express";
import { gatewayAuth, ipLimit } from "../middleware/gatewayAuth";
import { inboundSms } from "../controllers/smsWebhook.controller";

const router = Router();

router.post("/sms-inbound", ipLimit(120), gatewayAuth, inboundSms);

export default router;
