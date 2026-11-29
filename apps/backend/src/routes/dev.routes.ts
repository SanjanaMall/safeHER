import { Router } from "express";
import { register, link } from "../controllers/dev.controller";

const router = Router();

router.post("/register", register);
router.post("/link", link);

export default router;
