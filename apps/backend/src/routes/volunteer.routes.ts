import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth";
import { volunteerController } from "../controllers/volunteer.controller";

const router = Router();

router.put("/location", requireAuth(), requireRole("volunteer"), volunteerController.updateLocation);
router.post("/location", requireAuth(), requireRole("volunteer"), volunteerController.updateLocation);

export default router;
