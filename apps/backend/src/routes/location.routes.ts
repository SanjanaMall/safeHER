import { Router } from "express";
import { locationController } from "../controllers/location.controller";

const router = Router();

// Location endpoints (order matters: static routes before /:userId)
router.post("/update", locationController.updateLocation);
router.post("/toggle", locationController.toggleSharing);
router.post("/request-ping", locationController.requestPing);
router.post("/respond-ping", locationController.respondPing);
router.get("/request-ping/:userId", locationController.getPendingPing);
router.get("/stream", locationController.streamLocation);
router.get("/stream/:userId", locationController.streamLocation);
router.get("/history/:userId", locationController.getHistory);
router.get("/latest", locationController.getLocation);
router.get("/:userId", locationController.getLocation);

export default router;
