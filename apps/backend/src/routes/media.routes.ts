import express, { NextFunction, Request, Response, Router } from "express";
import { mediaController } from "../controllers/media.controller";

const router = Router();

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<any> | any) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

router.post(
  "/upload/:userId/:recordingId",
  express.raw({ type: () => true, limit: "30mb" }),
  asyncRoute(mediaController.upload)
);
router.get("/list/:userId", asyncRoute(mediaController.list));
router.get("/file/:userId/:fileName", asyncRoute(mediaController.file));

export default router;