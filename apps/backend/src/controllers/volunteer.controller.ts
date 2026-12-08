import type { Request, Response } from "express";
import { findUserById } from "../services/userGuardianStore";
import { saveVolunteerLocation } from "../services/volunteerLocationStore";

export const volunteerController = {
  // Volunteers report their position so nearby SOS alerts can reach them by push/SMS.
  updateLocation: async (req: Request, res: Response) => {
    const userId = req.auth?.userId;
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });

    const { latitude, longitude } = req.body || {};
    if (
      typeof latitude !== "number" ||
      typeof longitude !== "number" ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return res.status(400).json({ success: false, error: "Valid latitude and longitude are required" });
    }

    const user = await findUserById(userId);
    await saveVolunteerLocation({
      userId,
      name: user?.name || "Volunteer",
      phone: user?.phoneNumber || "",
      latitude,
      longitude,
    });
    return res.json({ success: true });
  },
};
