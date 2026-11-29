import { Request, Response } from "express";
import { cleanDisplayPhone, isValidPhone } from "../utils/phone";
import { createAuthToken, getTokenPayloadFromRequest } from "../utils/authToken";
import {
  AppRole,
  enableRoleForUser,
  findOrCreateUserByPhone,
  findUserById,
  findUserByPhoneAndRole,
  getLinkedUsersForGuardian,
  getRolesForPhone,
  getUserGuardians,
  getVolunteerByPhone,
  setVolunteerAvailability,
  StoredUser,
  StoredVolunteer,
  updateUserGuardians,
  updateUserProfile,
} from "../services/userGuardianStore";

const VALID_ROLES = new Set(["user", "guardian", "volunteer", "admin"]);
const SELF_SERVICE_ROLES = new Set(["user", "guardian", "volunteer"]);

function formatUserResponse(user: StoredUser, volunteer?: StoredVolunteer | null) {
  return {
    id: user.userId,
    name: user.name,
    phoneNumber: user.phoneNumber,
    address: user.address || "",
    age: user.age ?? null,
    occupation: user.occupation || "",
    profileCompleted: Boolean(user.profileCompleted),
    role: user.role,
    guardians: user.guardians,
    ...(volunteer ? { isAvailable: volunteer.isAvailable } : {}),
  };
}

function parseProfileFields(body: any): {
  error?: string;
  name?: string;
  address?: string;
  age?: number | null;
  occupation?: string;
} {
  const { name, address, age, occupation } = body;
  const trimmedName = typeof name === "string" ? name.trim() : undefined;
  const trimmedAddress = typeof address === "string" ? address.trim() : undefined;
  const trimmedOccupation =
    typeof occupation === "string" ? occupation.trim() : undefined;

  let parsedAge: number | null | undefined = undefined;
  if (age === "" || age === null) {
    parsedAge = null;
  } else if (age !== undefined) {
    const numericAge = Number(age);
    if (!Number.isFinite(numericAge) || numericAge < 10 || numericAge > 120) {
      return { error: "Please enter a valid age between 10 and 120" };
    }
    parsedAge = Math.round(numericAge);
  }

  return {
    name: trimmedName,
    address: trimmedAddress,
    age: parsedAge,
    occupation: trimmedOccupation,
  };
}

export const authController = {
  // Register a new joinee with mandatory profile creation (one mobile number per role)
  register: async (req: Request, res: Response) => {
    const { phoneNumber, role = "user" } = req.body;

    if (!phoneNumber || typeof phoneNumber !== "string" || !isValidPhone(phoneNumber)) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid 10-digit mobile number (e.g. +91 98765 43210)",
      });
    }

    if (typeof role !== "string" || !SELF_SERVICE_ROLES.has(role)) {
      return res.status(400).json({
        success: false,
        error: "Role must be user, guardian, or volunteer",
      });
    }

    const normalizedRole = role as AppRole;
    const displayPhone = cleanDisplayPhone(phoneNumber);
    const parsedProfile = parseProfileFields(req.body);
    if (parsedProfile.error) {
      return res.status(400).json({ success: false, error: parsedProfile.error });
    }

    if (
      !parsedProfile.name ||
      !parsedProfile.address ||
      !parsedProfile.occupation ||
      typeof parsedProfile.age !== "number"
    ) {
      return res.status(400).json({
        success: false,
        error:
          "Every new joinee must provide Full Name, Age, Occupation, and Address to create a profile.",
      });
    }

    const existingAccount = await findUserByPhoneAndRole(displayPhone, normalizedRole);
    const existingVolunteer =
      normalizedRole === "volunteer" ? await getVolunteerByPhone(displayPhone) : null;

    if (existingAccount || existingVolunteer) {
      return res.status(409).json({
        success: false,
        error: `This mobile number is already registered as a ${normalizedRole}. Duplicate entries in the same role are not allowed — please login instead.`,
      });
    }

    let user: StoredUser;
    try {
      user = await findOrCreateUserByPhone({
        phoneNumber: displayPhone,
        role: normalizedRole,
        name: parsedProfile.name,
        address: parsedProfile.address,
        age: parsedProfile.age,
        occupation: parsedProfile.occupation,
        rejectIfExists: true,
      });
    } catch (err: any) {
      if (err?.code === "DUPLICATE_PHONE_ROLE") {
        return res.status(409).json({
          success: false,
          error: err.message,
        });
      }
      throw err;
    }

    const linkedUsers =
      normalizedRole === "guardian"
        ? await getLinkedUsersForGuardian(user.phoneNumber)
        : [];
    const availableRoles = await getRolesForPhone(user.phoneNumber);
    const volunteer =
      normalizedRole === "volunteer"
        ? await getVolunteerByPhone(user.phoneNumber)
        : null;

    const token = createAuthToken({
      userId: user.userId,
      role: user.role,
      phoneNormalized: user.phoneNormalized,
    });

    return res.status(201).json({
      success: true,
      message: "Profile created successfully",
      token,
      user: formatUserResponse(user, volunteer),
      linkedUsers,
      availableRoles,
    });
  },

  // Direct login with mobile number and role (no OTP)
  login: async (req: Request, res: Response) => {
    const { phoneNumber, role = "user" } = req.body;

    if (!phoneNumber || typeof phoneNumber !== "string" || !isValidPhone(phoneNumber)) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid 10-digit mobile number (e.g. +91 98765 43210)",
      });
    }

    if (typeof role !== "string" || !SELF_SERVICE_ROLES.has(role)) {
      return res.status(400).json({
        success: false,
        error: "Role must be user, guardian, or volunteer",
      });
    }

    const normalizedRole = role as AppRole;
    const displayPhone = cleanDisplayPhone(phoneNumber);

    const existingAccount = await findUserByPhoneAndRole(displayPhone, normalizedRole);
    if (!existingAccount) {
      return res.status(404).json({
        success: false,
        error:
          normalizedRole === "volunteer"
            ? "No volunteer account found for this mobile number. Please register as a volunteer or enable Volunteer mode in your existing profile menu."
            : `No ${normalizedRole} account found for this mobile number. Please register and create your profile first.`,
      });
    }

    const user = await findOrCreateUserByPhone({
      phoneNumber: displayPhone,
      role: normalizedRole,
    });

    const linkedUsers =
      normalizedRole === "guardian"
        ? await getLinkedUsersForGuardian(user.phoneNumber)
        : [];
    const availableRoles = await getRolesForPhone(user.phoneNumber);
    const volunteer =
      normalizedRole === "volunteer"
        ? await getVolunteerByPhone(user.phoneNumber)
        : null;

    const token = createAuthToken({
      userId: user.userId,
      role: user.role,
      phoneNormalized: user.phoneNormalized,
    });

    return res.json({
      success: true,
      message: "Signed in successfully",
      token,
      user: formatUserResponse(user, volunteer),
      linkedUsers,
      availableRoles,
    });
  },

  // Get user profile & family links
  getProfile: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const userId = (req.params.userId as string) || tokenPayload?.userId;

    if (!userId) {
      return res.status(400).json({ success: false, error: "userId is required" });
    }

    const user = await findUserById(userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const linkedUsers =
      user.role === "guardian"
        ? await getLinkedUsersForGuardian(user.phoneNumber)
        : [];
    const availableRoles = await getRolesForPhone(user.phoneNumber);
    const volunteer =
      user.role === "volunteer" ? await getVolunteerByPhone(user.phoneNumber) : null;

    return res.json({
      success: true,
      user: formatUserResponse(user, volunteer),
      linkedUsers,
      availableRoles,
    });
  },

  // Update user's personal profile details (name, address, age, occupation)
  updateProfile: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const userId =
      (req.params.userId as string) || req.body.userId || tokenPayload?.userId;

    if (!userId) {
      return res.status(400).json({ success: false, error: "userId is required" });
    }

    if (tokenPayload && tokenPayload.userId !== userId) {
      return res.status(403).json({
        success: false,
        error: "You are not authorized to update another user's profile",
      });
    }

    const { name, address, age, occupation, phoneNumber, role } = req.body;

    if (name !== undefined && (typeof name !== "string" || !name.trim())) {
      return res.status(400).json({
        success: false,
        error: "Name cannot be empty",
      });
    }

    let parsedAge: number | undefined = undefined;
    if (age === "" || age === null) {
      return res.status(400).json({
        success: false,
        error: "Age is required (between 10 and 120)",
      });
    } else if (age !== undefined) {
      const numericAge = Number(age);
      if (!Number.isFinite(numericAge) || numericAge < 10 || numericAge > 120) {
        return res.status(400).json({
          success: false,
          error: "Please enter a valid age between 10 and 120",
        });
      }
      parsedAge = Math.round(numericAge);
    }

    if (address !== undefined && (typeof address !== "string" || !address.trim())) {
      return res.status(400).json({
        success: false,
        error: "Address cannot be empty",
      });
    }

    if (
      occupation !== undefined &&
      (typeof occupation !== "string" || !occupation.trim())
    ) {
      return res.status(400).json({
        success: false,
        error: "Occupation cannot be empty",
      });
    }

    const fallbackRole =
      typeof role === "string" && VALID_ROLES.has(role)
        ? (role as AppRole)
        : tokenPayload?.role && VALID_ROLES.has(tokenPayload.role)
        ? (tokenPayload.role as AppRole)
        : undefined;

    const updated = await updateUserProfile(userId, {
      name,
      address,
      age: parsedAge,
      occupation,
      fallbackPhoneNumber:
        typeof phoneNumber === "string" && phoneNumber.trim()
          ? phoneNumber.trim()
          : tokenPayload?.phoneNormalized
          ? `+${tokenPayload.phoneNormalized}`
          : undefined,
      fallbackRole,
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        error: "User profile not found",
      });
    }

    const availableRoles = await getRolesForPhone(updated.phoneNumber);
    const volunteer =
      updated.role === "volunteer"
        ? await getVolunteerByPhone(updated.phoneNumber)
        : null;

    return res.json({
      success: true,
      message: "Profile updated successfully",
      user: formatUserResponse(updated, volunteer),
      availableRoles,
    });
  },

  // Opt an existing user/guardian into Volunteer (adds to volunteers DB) or let a guardian also use User role
  enableRole: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const sourceUserId = req.body.userId || tokenPayload?.userId;
    const { targetRole } = req.body;

    if (!sourceUserId) {
      return res.status(400).json({ success: false, error: "userId is required" });
    }

    if (tokenPayload && tokenPayload.userId !== sourceUserId) {
      return res.status(403).json({
        success: false,
        error: "You are not authorized to modify another user's roles",
      });
    }

    if (targetRole !== "volunteer" && targetRole !== "user" && targetRole !== "guardian") {
      return res.status(400).json({
        success: false,
        error: "targetRole must be volunteer, user, or guardian",
      });
    }

    const result = await enableRoleForUser({ sourceUserId, targetRole });
    if (result.error || !result.user) {
      return res.status(result.statusCode || 400).json({
        success: false,
        error: result.error || "Unable to enable role",
      });
    }

    const targetUser = result.user;
    const availableRoles = await getRolesForPhone(targetUser.phoneNumber);
    const linkedUsers =
      targetUser.role === "guardian"
        ? await getLinkedUsersForGuardian(targetUser.phoneNumber)
        : [];

    const token = createAuthToken({
      userId: targetUser.userId,
      role: targetUser.role,
      phoneNormalized: targetUser.phoneNormalized,
    });

    return res.json({
      success: true,
      message:
        targetRole === "volunteer"
          ? "Volunteer profile activated and saved to volunteers database"
          : `Role ${targetRole} enabled successfully`,
      alreadyEnabled: Boolean(result.alreadyEnabled),
      token,
      user: formatUserResponse(targetUser, result.volunteer || null),
      volunteer: result.volunteer || null,
      linkedUsers,
      availableRoles,
    });
  },

  // Switch session to another already-enabled role for the same mobile number
  switchRole: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const sourceUserId = req.body.userId || tokenPayload?.userId;
    const { targetRole } = req.body;

    if (!sourceUserId || !targetRole || !VALID_ROLES.has(targetRole)) {
      return res.status(400).json({
        success: false,
        error: "Valid userId and targetRole are required",
      });
    }

    if (tokenPayload && tokenPayload.userId !== sourceUserId) {
      return res.status(403).json({ success: false, error: "Unauthorized" });
    }

    const sourceUser = await findUserById(sourceUserId);
    if (!sourceUser) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const targetUser = await findUserByPhoneAndRole(
      sourceUser.phoneNumber,
      targetRole as AppRole
    );
    if (!targetUser) {
      return res.status(404).json({
        success: false,
        error: `You have not enabled the ${targetRole} role for this mobile number yet.`,
      });
    }

    const availableRoles = await getRolesForPhone(targetUser.phoneNumber);
    const linkedUsers =
      targetUser.role === "guardian"
        ? await getLinkedUsersForGuardian(targetUser.phoneNumber)
        : [];
    const volunteer =
      targetUser.role === "volunteer"
        ? await getVolunteerByPhone(targetUser.phoneNumber)
        : null;

    const token = createAuthToken({
      userId: targetUser.userId,
      role: targetUser.role,
      phoneNormalized: targetUser.phoneNormalized,
    });

    return res.json({
      success: true,
      token,
      user: formatUserResponse(targetUser, volunteer),
      linkedUsers,
      availableRoles,
    });
  },

  // Update volunteer availability in volunteers collection
  updateVolunteerAvailability: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const userId = req.body.userId || tokenPayload?.userId;
    const { isAvailable } = req.body;

    if (!userId || typeof isAvailable !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "userId and isAvailable boolean are required",
      });
    }

    if (tokenPayload && tokenPayload.userId !== userId) {
      return res.status(403).json({ success: false, error: "Unauthorized" });
    }

    const userRecord = await findUserById(userId);
    if (userRecord && !userRecord.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before changing volunteer availability.",
      });
    }

    const updated = await setVolunteerAvailability(userId, isAvailable);
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: "Volunteer profile not found",
      });
    }

    return res.json({
      success: true,
      volunteer: updated,
      isAvailable: updated.isAvailable,
    });
  },

  // Save or update user's trusted contacts (Max 5)
  updateGuardians: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const userId = req.body.userId || tokenPayload?.userId || "user-1";
    const { guardians, userName, userPhone } = req.body;

    const owner = await findUserById(userId);
    if (owner && !owner.profileCompleted) {
      return res.status(403).json({
        success: false,
        error:
          "Please complete your profile (name, address, age, occupation) before using SafeHer services.",
      });
    }

    if (!Array.isArray(guardians)) {
      return res.status(400).json({
        success: false,
        error: "Guardians must be an array of contacts",
      });
    }

    if (guardians.length > 5) {
      return res.status(400).json({
        success: false,
        error: "Maximum 5 trusted contacts allowed",
      });
    }

    for (const g of guardians) {
      if (
        !g ||
        typeof g.name !== "string" ||
        !g.name.trim() ||
        typeof g.phone !== "string" ||
        !isValidPhone(g.phone)
      ) {
        return res.status(400).json({
          success: false,
          error: "Each guardian must include a valid name and 10-digit mobile number",
        });
      }
    }

    const fallbackPhone =
      typeof userPhone === "string" && userPhone.trim()
        ? userPhone.trim()
        : tokenPayload?.phoneNormalized
        ? `+${tokenPayload.phoneNormalized}`
        : undefined;
    const updated = await updateUserGuardians(userId, guardians, {
      userName: typeof userName === "string" ? userName : owner?.name,
      userPhone: fallbackPhone || owner?.phoneNumber,
      role: (owner?.role || tokenPayload?.role || "user") as AppRole,
    });

    return res.json({
      success: true,
      message: "Guardians updated successfully",
      guardians: updated,
    });
  },

  // Get current user's guardians
  getGuardians: async (req: Request, res: Response) => {
    const userId = (req.params.userId as string) || "user-1";
    const guardians = await getUserGuardians(userId);

    return res.json({
      success: true,
      guardians,
    });
  },

  // Get all protected users linked to a guardian's mobile number
  getGuardianNetwork: async (req: Request, res: Response) => {
    const tokenPayload = getTokenPayloadFromRequest(req);
    const phoneParam =
      (req.params.phoneNumber as string) ||
      (req.query.phone as string) ||
      tokenPayload?.phoneNormalized;

    if (!phoneParam) {
      return res.status(400).json({
        success: false,
        error: "Guardian phone number is required",
      });
    }

    const linkedUsers = await getLinkedUsersForGuardian(phoneParam);

    return res.json({
      success: true,
      linkedUsers,
    });
  },
};
