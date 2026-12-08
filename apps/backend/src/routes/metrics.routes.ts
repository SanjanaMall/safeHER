import { Router } from "express";
import { gatewayAuth } from "../middleware/gatewayAuth";
import { getSosMetrics } from "../controllers/metrics.controller";

const router = Router();

router.get("/sos", gatewayAuth, getSosMetrics);

export default router;
