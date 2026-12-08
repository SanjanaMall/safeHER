import { Router } from "express";
import { locationController } from "../controllers/location.controller";
import {
  bindSelf,
  requireAuth,
  requireGuardianOfBodyUser,
  requireUserAccess,
} from "../middleware/auth";

const router = Router();

// Location endpoints (order matters: static routes before /:userId)
router.post("/update", requireAuth(), bindSelf, locationController.updateLocation);
router.post("/toggle", requireAuth(), bindSelf, locationController.toggleSharing);
router.post("/request-ping", requireAuth(), requireGuardianOfBodyUser, locationController.requestPing);
router.post("/respond-ping", requireAuth(), bindSelf, locationController.respondPing);
router.get("/request-ping/:userId", requireAuth(), requireUserAccess, locationController.getPendingPing);
router.get(
  "/stream",
  requireAuth({ allowQueryToken: true }),
  requireUserAccess,
  locationController.streamLocation
);
router.get(
  "/stream/:userId",
  requireAuth({ allowQueryToken: true }),
  requireUserAccess,
  locationController.streamLocation
);
router.get("/history/:userId", requireAuth(), requireUserAccess, locationController.getHistory);
router.get("/latest", requireAuth(), requireUserAccess, locationController.getLocation);
router.get("/:userId", requireAuth(), requireUserAccess, locationController.getLocation);

export default router;
