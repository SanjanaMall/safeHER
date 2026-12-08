import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import { gatewayAuth } from "../middleware/gatewayAuth";
import { smsCredentialController } from "../controllers/smsCredential.controller";

const router = Router();

// Called by the mobile app after login to get its offline-SMS signing secret
router.post("/provision", requireAuth(), requireRole("user"), smsCredentialController.provision);
// Operator view of recent inbound SMS results
router.get("/inbound", gatewayAuth, smsCredentialController.recentInbound);

export default router;
