import { Router } from "express";
import { sosController } from "../controllers/sos.controller";
import { bindSelf, requireAuth, requireRole, requireUserAccess } from "../middleware/auth";

const router = Router();

// The person in danger (userId is taken from the login token, not from the request body)
router.post("/trigger", requireAuth(), bindSelf, sosController.triggerSos);
router.post("/dispatch-helpline", requireAuth(), bindSelf, sosController.dispatchHelpline);
router.post("/cancel", requireAuth(), bindSelf, sosController.cancelSos);
router.post("/resolve", requireAuth(), bindSelf, sosController.resolveSos);

// Guardians and volunteers
router.post("/ack", requireAuth(), sosController.ackSos);
router.get("/delivery/:alertId", requireAuth(), sosController.getDeliveryStatus);

// Volunteer dashboard
router.get(
  "/nearby/stream",
  requireAuth({ allowQueryToken: true }),
  requireRole("volunteer", "admin"),
  sosController.streamNearbySos
);
router.get("/nearby", requireAuth(), requireRole("volunteer", "admin"), sosController.getNearbyActiveSos);
router.get("/active", requireAuth(), requireRole("volunteer", "admin"), sosController.getNearbyActiveSos);

// Per-user reads: self, linked guardian, or volunteer during an active SOS
router.get("/active/:userId", requireAuth(), requireUserAccess, sosController.getActiveSos);
router.get("/history/:userId", requireAuth(), requireUserAccess, sosController.getSosHistory);

export default router;
