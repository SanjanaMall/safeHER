import { Router } from "express";
import { sosController } from "../controllers/sos.controller";

const router = Router();

router.post("/trigger", sosController.triggerSos);
router.post("/dispatch-helpline", sosController.dispatchHelpline);
router.post("/cancel", sosController.cancelSos);
router.post("/resolve", sosController.resolveSos);
router.get("/nearby/stream", sosController.streamNearbySos);
router.get("/nearby", sosController.getNearbyActiveSos);
router.get("/active", sosController.getNearbyActiveSos);
router.get("/active/:userId", sosController.getActiveSos);
router.get("/history/:userId", sosController.getSosHistory);

export default router;
