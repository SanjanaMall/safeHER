import { Router } from "express";
import { pushController } from "../controllers/push.controller";
import { requireAuth } from "../middleware/auth";
import { ipLimit } from "../middleware/gatewayAuth";

const router = Router();

router.get("/vapid-public-key", pushController.vapidPublicKey);
router.post("/web-subscribe", requireAuth(), pushController.webSubscribe);
router.post("/expo-register", requireAuth(), pushController.expoRegister);
router.post("/unsubscribe", requireAuth(), pushController.unsubscribe);
router.post("/test", requireAuth(), pushController.sendTest);
// Called by the service worker without a login; protected by a per-delivery signed token
router.post("/receipt", ipLimit(300), pushController.receipt);

export default router;
