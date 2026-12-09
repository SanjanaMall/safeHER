import { NextFunction, Request, Response, Router } from "express";
import { authController } from "../controllers/auth.controller";

const router = Router();

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<any> | any) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

router.post("/register", asyncRoute(authController.register));
router.post("/login", asyncRoute(authController.login));
router.get("/profile/:userId", asyncRoute(authController.getProfile));
router.put("/profile", asyncRoute(authController.updateProfile));
router.put("/profile/:userId", asyncRoute(authController.updateProfile));
router.post("/roles/enable", asyncRoute(authController.enableRole));
router.post("/roles/switch", asyncRoute(authController.switchRole));
router.put("/volunteer/availability", asyncRoute(authController.updateVolunteerAvailability));
router.post("/guardians", asyncRoute(authController.updateGuardians));
router.get("/guardians/:userId", asyncRoute(authController.getGuardians));
router.get("/guardian-network/:phoneNumber", asyncRoute(authController.getGuardianNetwork));

export default router;
