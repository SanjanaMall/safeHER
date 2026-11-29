import crypto from "crypto";
import { LiveLocationUpdate } from "@safeher/types";
import { UserModel, GuardianModel, VolunteerModel, IGuardianContact } from "../models";
import { isDbConnected } from "../db/connection";
import { DEFAULT_SARAH_USER } from "../db/seed";
import { cleanDisplayPhone, normalizePhoneKey, phonesMatch } from "../utils/phone";
import { getActiveSosAlertForUser, getLatestUserLocation } from "./sosLocationStore";

export type AppRole = "user" | "guardian" | "volunteer" | "admin";

export interface StoredUser {
  userId: string;
  name: string;
  phoneNumber: string;
  phoneNormalized: string;
  address?: string;
  age?: number | null;
  occupation?: string;
  profileCompleted: boolean;
  role: AppRole;
  isVerified: boolean;
  guardians: IGuardianContact[];
}

export interface StoredVolunteer {
  userId: string;
  name: string;
  phoneNumber: string;
  phoneNormalized: string;
  address: string;
  age: number | null;
  occupation: string;
  isAvailable: boolean;
  sourceRole: AppRole;
  profileCompleted: boolean;
}

export interface LinkedProtectedUser {
  userId: string;
  userName: string;
  userPhone: string;
  relationship: string;
  isPrimary: boolean;
  isSharing?: boolean;
  isEmergency?: boolean;
  lastAddress?: string;
  lastUpdatedAt?: string;
  lastLocation?: LiveLocationUpdate | null;
}

const memoryUsersById = new Map<string, StoredUser>();
const memoryUsersByPhoneRole = new Map<string, StoredUser>();
const memoryVolunteersByPhone = new Map<string, StoredVolunteer>();

export function computeProfileCompleted(data: {
  name?: string;
  address?: string;
  age?: number | null;
  occupation?: string;
}): boolean {
  return Boolean(
    typeof data.name === "string" &&
      data.name.trim().length > 0 &&
      typeof data.address === "string" &&
      data.address.trim().length > 0 &&
      typeof data.occupation === "string" &&
      data.occupation.trim().length > 0 &&
      typeof data.age === "number" &&
      Number.isFinite(data.age) &&
      data.age >= 10 &&
      data.age <= 120
  );
}

function seedMemorySarah() {
  const sarah: StoredUser = {
    userId: DEFAULT_SARAH_USER.userId,
    name: DEFAULT_SARAH_USER.name,
    phoneNumber: DEFAULT_SARAH_USER.phoneNumber,
    phoneNormalized: DEFAULT_SARAH_USER.phoneNormalized,
    address: DEFAULT_SARAH_USER.address || "",
    age: DEFAULT_SARAH_USER.age ?? null,
    occupation: DEFAULT_SARAH_USER.occupation || "",
    profileCompleted: computeProfileCompleted(DEFAULT_SARAH_USER),
    role: "user",
    isVerified: true,
    guardians: DEFAULT_SARAH_USER.guardians.map((g) => ({ ...g })),
  };
  memoryUsersById.set(sarah.userId, sarah);
  memoryUsersByPhoneRole.set(`${sarah.phoneNormalized}:user`, sarah);
}
seedMemorySarah();

function toPlainUser(doc: any): StoredUser {
  const plain: StoredUser = {
    userId: doc.userId,
    name: doc.name,
    phoneNumber: doc.phoneNumber,
    phoneNormalized: doc.phoneNormalized || normalizePhoneKey(doc.phoneNumber),
    address: doc.address || "",
    age: typeof doc.age === "number" ? doc.age : null,
    occupation: doc.occupation || "",
    profileCompleted: false,
    role: doc.role,
    isVerified: Boolean(doc.isVerified),
    guardians: Array.isArray(doc.guardians)
      ? doc.guardians.map((g: any) => ({
          id: g.id,
          name: g.name,
          phone: g.phone,
          phoneNormalized: g.phoneNormalized || normalizePhoneKey(g.phone),
          relationship: g.relationship || "Guardian",
          isPrimary: Boolean(g.isPrimary),
        }))
      : [],
  };
  plain.profileCompleted =
    typeof doc.profileCompleted === "boolean"
      ? doc.profileCompleted && computeProfileCompleted(plain)
      : computeProfileCompleted(plain);
  return plain;
}

function toPlainVolunteer(doc: any): StoredVolunteer {
  return {
    userId: doc.userId,
    name: doc.name,
    phoneNumber: doc.phoneNumber,
    phoneNormalized: doc.phoneNormalized || normalizePhoneKey(doc.phoneNumber),
    address: doc.address || "",
    age: typeof doc.age === "number" ? doc.age : null,
    occupation: doc.occupation || "",
    isAvailable: doc.isAvailable !== false,
    sourceRole: doc.sourceRole || "volunteer",
    profileCompleted:
      typeof doc.profileCompleted === "boolean"
        ? doc.profileCompleted
        : computeProfileCompleted(doc),
  };
}

export async function findUserByPhoneAndRole(
  phoneNumber: string,
  role: AppRole
): Promise<StoredUser | null> {
  const phoneNormalized = normalizePhoneKey(phoneNumber);
  if (!phoneNormalized) return null;
  const key = `${phoneNormalized}:${role}`;

  if (isDbConnected()) {
    try {
      const dbUser = await UserModel.findOne({ phoneNormalized, role }).lean();
      if (dbUser) {
        const plain = toPlainUser(dbUser);
        memoryUsersById.set(plain.userId, plain);
        memoryUsersByPhoneRole.set(key, plain);
        return plain;
      }
    } catch {
      // fall through to memory
    }
  }

  return memoryUsersByPhoneRole.get(key) || null;
}

export async function getRolesForPhone(phoneNumber: string): Promise<AppRole[]> {
  const phoneNormalized = normalizePhoneKey(phoneNumber);
  if (!phoneNormalized) return [];

  const roles = new Set<AppRole>();
  if (isDbConnected()) {
    try {
      const docs = await UserModel.find({ phoneNormalized }).select("role").lean();
      for (const d of docs) {
        if (d.role) roles.add(d.role as AppRole);
      }
      const vol = await VolunteerModel.findOne({ phoneNormalized }).select("_id").lean();
      if (vol) roles.add("volunteer");
    } catch {
      // fall through
    }
  }

  for (const u of memoryUsersById.values()) {
    if (u.phoneNormalized === phoneNormalized) {
      roles.add(u.role);
    }
  }
  if (memoryVolunteersByPhone.has(phoneNormalized)) {
    roles.add("volunteer");
  }

  return Array.from(roles);
}

export async function upsertVolunteerFromUser(
  user: StoredUser,
  options?: { isAvailable?: boolean; sourceRole?: AppRole }
): Promise<StoredVolunteer> {
  const phoneNormalized = user.phoneNormalized || normalizePhoneKey(user.phoneNumber);
  const existingMem = memoryVolunteersByPhone.get(phoneNormalized);
  const isAvailable =
    options?.isAvailable !== undefined
      ? options.isAvailable
      : existingMem?.isAvailable ?? true;
  const sourceRole = options?.sourceRole || existingMem?.sourceRole || user.role;

  const volunteerData: StoredVolunteer = {
    userId: user.userId,
    name: user.name,
    phoneNumber: user.phoneNumber,
    phoneNormalized,
    address: user.address || "",
    age: user.age ?? null,
    occupation: user.occupation || "",
    isAvailable,
    sourceRole,
    profileCompleted: computeProfileCompleted(user),
  };

  if (isDbConnected()) {
    try {
      const updated = await VolunteerModel.findOneAndUpdate(
        { phoneNormalized },
        {
          $set: {
            userId: volunteerData.userId,
            name: volunteerData.name,
            phoneNumber: volunteerData.phoneNumber,
            address: volunteerData.address,
            age: volunteerData.age,
            occupation: volunteerData.occupation,
            profileCompleted: volunteerData.profileCompleted,
            ...(options?.isAvailable !== undefined ? { isAvailable } : {}),
            ...(options?.sourceRole ? { sourceRole } : {}),
          },
          $setOnInsert: {
            phoneNormalized,
            ...(options?.isAvailable === undefined ? { isAvailable: true } : {}),
            ...(options?.sourceRole ? {} : { sourceRole }),
          },
        },
        { upsert: true, new: true }
      ).lean();

      if (updated) {
        const plain = toPlainVolunteer(updated);
        memoryVolunteersByPhone.set(phoneNormalized, plain);
        return plain;
      }
    } catch {
      // fall through to memory
    }
  }

  memoryVolunteersByPhone.set(phoneNormalized, volunteerData);
  return volunteerData;
}

export async function getVolunteerByPhone(
  phoneNumber: string
): Promise<StoredVolunteer | null> {
  const phoneNormalized = normalizePhoneKey(phoneNumber);
  if (!phoneNormalized) return null;

  if (isDbConnected()) {
    try {
      const doc = await VolunteerModel.findOne({ phoneNormalized }).lean();
      if (doc) {
        const plain = toPlainVolunteer(doc);
        memoryVolunteersByPhone.set(phoneNormalized, plain);
        return plain;
      }
    } catch {
      // fall through
    }
  }
  return memoryVolunteersByPhone.get(phoneNormalized) || null;
}

export async function setVolunteerAvailability(
  userId: string,
  isAvailable: boolean
): Promise<StoredVolunteer | null> {
  const user = await findUserById(userId);
  if (!user) return null;
  return upsertVolunteerFromUser(user, { isAvailable });
}

export async function findUserById(userId: string): Promise<StoredUser | null> {
  if (!userId) return null;
  if (isDbConnected()) {
    try {
      const dbUser = await UserModel.findOne({ userId }).lean();
      if (dbUser) {
        const plain = toPlainUser(dbUser);
        memoryUsersById.set(plain.userId, plain);
        memoryUsersByPhoneRole.set(`${plain.phoneNormalized}:${plain.role}`, plain);
        return plain;
      }
    } catch {
      // fall through to memory
    }
  }
  return memoryUsersById.get(userId) || null;
}

export async function findOrCreateUserByPhone(params: {
  phoneNumber: string;
  role: AppRole;
  name?: string;
  address?: string;
  age?: number | null;
  occupation?: string;
  rejectIfExists?: boolean;
}): Promise<StoredUser> {
  const displayPhone = cleanDisplayPhone(params.phoneNumber);
  const phoneNormalized = normalizePhoneKey(displayPhone);
  const key = `${phoneNormalized}:${params.role}`;

  const existing = await findUserByPhoneAndRole(displayPhone, params.role);
  const existingVol =
    params.role === "volunteer" ? await getVolunteerByPhone(displayPhone) : null;
  if (params.rejectIfExists && existingVol) {
    const err = new Error(
      `This mobile number is already registered as a ${params.role}. Duplicate accounts in the same role are not allowed.`
    ) as Error & { code?: string };
    err.code = "DUPLICATE_PHONE_ROLE";
    throw err;
  }
  if (existing) {
    if (params.rejectIfExists) {
      const err = new Error(
        `This mobile number is already registered as a ${params.role}. Duplicate accounts in the same role are not allowed.`
      ) as Error & { code?: string };
      err.code = "DUPLICATE_PHONE_ROLE";
      throw err;
    }

    if (isDbConnected()) {
      try {
        const updates: Record<string, any> = { lastLoginAt: new Date(), isVerified: true };
        if (params.name && params.name.trim()) {
          updates.name = params.name.trim();
        }
        const dbUser = await UserModel.findOneAndUpdate(
          { userId: existing.userId },
          { $set: updates },
          { new: true }
        );
        if (dbUser) {
          const plain = toPlainUser(dbUser);
          memoryUsersById.set(plain.userId, plain);
          memoryUsersByPhoneRole.set(key, plain);
          if (plain.role === "volunteer") {
            await upsertVolunteerFromUser(plain);
          }
          return plain;
        }
      } catch {
        // fall through to memory update
      }
    }

    if (params.name && params.name.trim()) {
      existing.name = params.name.trim();
      existing.profileCompleted = computeProfileCompleted(existing);
    }
    if (existing.role === "volunteer") {
      await upsertVolunteerFromUser(existing);
    }
    return existing;
  }

  const isSarahPhone =
    phoneNormalized === DEFAULT_SARAH_USER.phoneNormalized &&
    params.role === "user";
  const newUserId = isSarahPhone
    ? DEFAULT_SARAH_USER.userId
    : `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const resolvedName =
    params.name?.trim() ||
    (isSarahPhone
      ? DEFAULT_SARAH_USER.name
      : params.role === "guardian"
      ? "SafeHer Guardian"
      : params.role === "volunteer"
      ? "SafeHer Volunteer"
      : "SafeHer User");
  const resolvedAddress =
    params.address?.trim() || (isSarahPhone ? DEFAULT_SARAH_USER.address : "");
  const resolvedAge =
    typeof params.age === "number"
      ? params.age
      : isSarahPhone
      ? DEFAULT_SARAH_USER.age
      : null;
  const resolvedOccupation =
    params.occupation?.trim() ||
    (isSarahPhone ? DEFAULT_SARAH_USER.occupation : "");
  const profileCompleted = computeProfileCompleted({
    name: resolvedName,
    address: resolvedAddress,
    age: resolvedAge,
    occupation: resolvedOccupation,
  });

  if (isDbConnected()) {
    try {
      const created = await UserModel.create({
        userId: newUserId,
        name: resolvedName,
        phoneNumber: displayPhone,
        phoneNormalized,
        address: resolvedAddress,
        age: resolvedAge,
        occupation: resolvedOccupation,
        profileCompleted,
        role: params.role,
        isVerified: true,
        guardians: isSarahPhone ? DEFAULT_SARAH_USER.guardians : [],
        lastLoginAt: new Date(),
      });

      if (isSarahPhone) {
        await syncGuardianCollection(
          newUserId,
          resolvedName,
          displayPhone,
          DEFAULT_SARAH_USER.guardians
        );
      }

      const plain = toPlainUser(created);
      memoryUsersById.set(plain.userId, plain);
      memoryUsersByPhoneRole.set(key, plain);
      if (plain.role === "volunteer") {
        await upsertVolunteerFromUser(plain, {
          isAvailable: true,
          sourceRole: "volunteer",
        });
      }
      return plain;
    } catch (err: any) {
      if (err?.code === 11000 && params.rejectIfExists) {
        const dupErr = new Error(
          `This mobile number is already registered as a ${params.role}. Duplicate accounts in the same role are not allowed.`
        ) as Error & { code?: string };
        dupErr.code = "DUPLICATE_PHONE_ROLE";
        throw dupErr;
      }
      // fall through to memory
    }
  }

  const newUser: StoredUser = {
    userId: newUserId,
    name: resolvedName,
    phoneNumber: displayPhone,
    phoneNormalized,
    address: resolvedAddress,
    age: resolvedAge,
    occupation: resolvedOccupation,
    profileCompleted,
    role: params.role,
    isVerified: true,
    guardians: isSarahPhone
      ? DEFAULT_SARAH_USER.guardians.map((g) => ({ ...g }))
      : [],
  };
  memoryUsersById.set(newUser.userId, newUser);
  memoryUsersByPhoneRole.set(key, newUser);
  if (newUser.role === "volunteer") {
    await upsertVolunteerFromUser(newUser, {
      isAvailable: true,
      sourceRole: "volunteer",
    });
  }
  return newUser;
}

export async function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    address?: string;
    age?: number | null;
    occupation?: string;
    fallbackPhoneNumber?: string;
    fallbackRole?: AppRole;
  }
): Promise<StoredUser | null> {
  const fields: Record<string, any> = {};
  if (typeof updates.name === "string" && updates.name.trim()) {
    fields.name = updates.name.trim();
  }
  if (typeof updates.address === "string") {
    fields.address = updates.address.trim();
  }
  if (updates.age === null || typeof updates.age === "number") {
    fields.age = updates.age;
  }
  if (typeof updates.occupation === "string") {
    fields.occupation = updates.occupation.trim();
  }

  if (isDbConnected()) {
    try {
      const existingDb = await UserModel.findOne({ userId }).lean();
      if (existingDb) {
        const merged = {
          name: fields.name ?? existingDb.name,
          address: fields.address ?? existingDb.address,
          age: fields.age !== undefined ? fields.age : existingDb.age,
          occupation: fields.occupation ?? existingDb.occupation,
        };
        fields.profileCompleted = computeProfileCompleted(merged);

        const updated = await UserModel.findOneAndUpdate(
          { userId },
          { $set: fields },
          { new: true }
        );
        if (updated) {
          if (fields.name) {
            await GuardianModel.updateMany(
              { userId },
              { $set: { userName: fields.name } }
            ).catch(() => {});
          }
          const plain = toPlainUser(updated);
          memoryUsersById.set(plain.userId, plain);
          memoryUsersByPhoneRole.set(`${plain.phoneNormalized}:${plain.role}`, plain);

          // Keep sibling role accounts & Volunteer database synchronized for this phone number
          const syncFields: Record<string, any> = {
            name: plain.name,
            address: plain.address || "",
            age: plain.age ?? null,
            occupation: plain.occupation || "",
            profileCompleted: plain.profileCompleted,
          };
          await UserModel.updateMany(
            { phoneNormalized: plain.phoneNormalized, userId: { $ne: plain.userId } },
            { $set: syncFields }
          ).catch(() => {});
          for (const memSibling of memoryUsersById.values()) {
            if (
              memSibling.phoneNormalized === plain.phoneNormalized &&
              memSibling.userId !== plain.userId
            ) {
              memSibling.name = plain.name;
              memSibling.address = plain.address || "";
              memSibling.age = plain.age ?? null;
              memSibling.occupation = plain.occupation || "";
              memSibling.profileCompleted = plain.profileCompleted;
              memoryUsersByPhoneRole.set(
                `${memSibling.phoneNormalized}:${memSibling.role}`,
                memSibling
              );
            }
          }

          const existingVol = await VolunteerModel.findOne({
            phoneNormalized: plain.phoneNormalized,
          }).lean();
          if (plain.role === "volunteer" || existingVol) {
            await upsertVolunteerFromUser(plain);
          }

          return plain;
        }
      }
    } catch {
      // fall through to memory
    }
  }

  let memUser = memoryUsersById.get(userId);
  if (!memUser && updates.fallbackPhoneNumber) {
    const displayPhone = cleanDisplayPhone(updates.fallbackPhoneNumber);
    const phoneNormalized = normalizePhoneKey(displayPhone);
    const role = updates.fallbackRole || "user";
    memUser = {
      userId,
      name: fields.name || (role === "guardian" ? "SafeHer Guardian" : role === "volunteer" ? "SafeHer Volunteer" : "SafeHer User"),
      phoneNumber: displayPhone,
      phoneNormalized,
      address: "",
      age: null,
      occupation: "",
      profileCompleted: false,
      role,
      isVerified: true,
      guardians: [],
    };
  }
  if (!memUser) return null;
  if (fields.name !== undefined) memUser.name = fields.name;
  if (fields.address !== undefined) memUser.address = fields.address;
  if (fields.age !== undefined) memUser.age = fields.age;
  if (fields.occupation !== undefined) memUser.occupation = fields.occupation;
  memUser.profileCompleted = computeProfileCompleted(memUser);
  memoryUsersById.set(userId, memUser);
  memoryUsersByPhoneRole.set(`${memUser.phoneNormalized}:${memUser.role}`, memUser);

  for (const memSibling of memoryUsersById.values()) {
    if (
      memSibling.phoneNormalized === memUser.phoneNormalized &&
      memSibling.userId !== memUser.userId
    ) {
      memSibling.name = memUser.name;
      memSibling.address = memUser.address || "";
      memSibling.age = memUser.age ?? null;
      memSibling.occupation = memUser.occupation || "";
      memSibling.profileCompleted = memUser.profileCompleted;
      memoryUsersByPhoneRole.set(
        `${memSibling.phoneNormalized}:${memSibling.role}`,
        memSibling
      );
    }
  }

  if (
    memUser.role === "volunteer" ||
    memoryVolunteersByPhone.has(memUser.phoneNormalized)
  ) {
    await upsertVolunteerFromUser(memUser);
  }

  return memUser;
}

export async function enableRoleForUser(params: {
  sourceUserId: string;
  targetRole: "volunteer" | "user" | "guardian";
}): Promise<{
  user?: StoredUser;
  volunteer?: StoredVolunteer;
  alreadyEnabled?: boolean;
  error?: string;
  statusCode?: number;
}> {
  const sourceUser = await findUserById(params.sourceUserId);
  if (!sourceUser) {
    return { error: "User profile not found", statusCode: 404 };
  }

  if (!sourceUser.profileCompleted && !computeProfileCompleted(sourceUser)) {
    return {
      error:
        "Please complete and save your profile details (name, address, age, occupation) before enabling another role.",
      statusCode: 400,
    };
  }

  let targetUser = await findUserByPhoneAndRole(
    sourceUser.phoneNumber,
    params.targetRole
  );
  const alreadyEnabled = Boolean(targetUser);

  if (!targetUser) {
    targetUser = await findOrCreateUserByPhone({
      phoneNumber: sourceUser.phoneNumber,
      role: params.targetRole,
      name: sourceUser.name,
      address: sourceUser.address,
      age: sourceUser.age,
      occupation: sourceUser.occupation,
    });
  } else if (!targetUser.profileCompleted) {
    targetUser =
      (await updateUserProfile(targetUser.userId, {
        name: sourceUser.name,
        address: sourceUser.address,
        age: sourceUser.age,
        occupation: sourceUser.occupation,
      })) || targetUser;
  }

  let volunteer: StoredVolunteer | undefined;
  if (params.targetRole === "volunteer") {
    volunteer = await upsertVolunteerFromUser(targetUser, {
      sourceRole: sourceUser.role,
    });
  }

  return {
    user: targetUser,
    volunteer,
    alreadyEnabled,
  };
}

async function syncGuardianCollection(
  userId: string,
  userName: string,
  userPhone: string,
  guardians: IGuardianContact[]
): Promise<void> {
  if (!isDbConnected()) return;
  await GuardianModel.deleteMany({ userId });
  if (guardians.length === 0) return;
  const docs = guardians.map((g) => ({
    guardianId: g.id,
    userId,
    userName,
    userPhone,
    name: g.name,
    phone: g.phone,
    phoneNormalized: g.phoneNormalized || normalizePhoneKey(g.phone),
    relationship: g.relationship || "Guardian",
    isPrimary: Boolean(g.isPrimary),
  }));
  await GuardianModel.insertMany(docs);
}

export async function updateUserGuardians(
  userId: string,
  rawGuardians: Array<{
    id?: string;
    name: string;
    phone: string;
    relationship?: string;
    isPrimary?: boolean;
  }>,
  ownerMeta?: {
    userName?: string;
    userPhone?: string;
    role?: AppRole;
  }
): Promise<IGuardianContact[]> {
  let hasPrimary = false;
  const normalized: IGuardianContact[] = rawGuardians.map((g, idx) => {
    const isPrim = Boolean(g.isPrimary) && !hasPrimary;
    if (isPrim) hasPrimary = true;
    const phoneDisplay = cleanDisplayPhone(g.phone);
    return {
      id: g.id || `contact_${Date.now()}_${idx}`,
      name: g.name.trim(),
      phone: phoneDisplay,
      phoneNormalized: normalizePhoneKey(phoneDisplay),
      relationship: (g.relationship || "Guardian").trim(),
      isPrimary: isPrim,
    };
  });

  if (normalized.length > 0 && !hasPrimary) {
    normalized[0].isPrimary = true;
  }

  let userName = ownerMeta?.userName?.trim() || "SafeHer User";
  let userPhone = ownerMeta?.userPhone?.trim() || "";

  if (isDbConnected()) {
    try {
      const updated = await UserModel.findOneAndUpdate(
        { userId },
        { $set: { guardians: normalized } },
        { new: true }
      );
      if (updated) {
        userName = updated.name;
        userPhone = updated.phoneNumber;
        await syncGuardianCollection(userId, userName, userPhone, normalized);
        const plain = toPlainUser(updated);
        memoryUsersById.set(plain.userId, plain);
        memoryUsersByPhoneRole.set(`${plain.phoneNormalized}:${plain.role}`, plain);
      }
    } catch {
      // fall through to memory
    }
  }

  let memUser = memoryUsersById.get(userId);
  if (!memUser && userPhone) {
    const displayPhone = cleanDisplayPhone(userPhone);
    memUser = {
      userId,
      name: userName,
      phoneNumber: displayPhone,
      phoneNormalized: normalizePhoneKey(displayPhone),
      role: ownerMeta?.role || "user",
      profileCompleted: true,
      isVerified: true,
      guardians: normalized,
    };
  }
  if (memUser) {
    memUser.guardians = normalized;
    memoryUsersById.set(userId, memUser);
    memoryUsersByPhoneRole.set(`${memUser.phoneNormalized}:${memUser.role}`, memUser);
  }

  return normalized;
}

export async function getUserGuardians(userId: string): Promise<IGuardianContact[]> {
  const user = await findUserById(userId);
  if (user) return user.guardians || [];

  if (isDbConnected()) {
    try {
      const docs = await GuardianModel.find({ userId }).lean();
      if (docs.length > 0) {
        return docs.map((d: any) => ({
          id: d.guardianId,
          name: d.name,
          phone: d.phone,
          phoneNormalized: d.phoneNormalized,
          relationship: d.relationship,
          isPrimary: Boolean(d.isPrimary),
        }));
      }
    } catch {
      // ignore
    }
  }

  return [];
}

export async function getLinkedUsersForGuardian(
  guardianPhone: string
): Promise<LinkedProtectedUser[]> {
  const phoneNormalized = normalizePhoneKey(guardianPhone);
  if (!phoneNormalized) return [];

  const tail10 = phoneNormalized.slice(-10);
  const tailRegex =
    tail10.length === 10 ? `${tail10.split("").join("\\D*")}$` : null;
  const byUserId = new Map<string, LinkedProtectedUser>();

  if (isDbConnected()) {
    try {
      const [guardianLinks, matchingUsers] = await Promise.all([
        GuardianModel.find({
          $or: [
            { phoneNormalized },
            ...(tailRegex ? [{ phone: { $regex: tailRegex } }] : []),
          ],
        }).lean(),
        UserModel.find({
          role: "user",
          $or: [
            { "guardians.phoneNormalized": phoneNormalized },
            ...(tailRegex ? [{ "guardians.phone": { $regex: tailRegex } }] : []),
          ],
        }).lean(),
      ]);

      for (const link of guardianLinks as any[]) {
        if (!phonesMatch(link.phoneNormalized || link.phone, guardianPhone)) {
          continue;
        }
        byUserId.set(link.userId, {
          userId: link.userId,
          userName: link.userName,
          userPhone: link.userPhone,
          relationship: link.relationship || "Guardian",
          isPrimary: Boolean(link.isPrimary),
        });
      }

      for (const u of matchingUsers as any[]) {
        const g = (u.guardians || []).find((item: any) =>
          phonesMatch(item.phoneNormalized || item.phone, guardianPhone)
        );
        if (!g) continue;
        byUserId.set(u.userId, {
          userId: u.userId,
          userName: u.name,
          userPhone: u.phoneNumber,
          relationship: g.relationship || "Guardian",
          isPrimary: Boolean(g.isPrimary),
        });
      }
    } catch {
      // fall through to memory
    }
  }

  for (const user of memoryUsersById.values()) {
    if (user.role !== "user") continue;
    const match = (user.guardians || []).find((g) =>
      phonesMatch(g.phoneNormalized || g.phone, guardianPhone)
    );
    if (match && !byUserId.has(user.userId)) {
      byUserId.set(user.userId, {
        userId: user.userId,
        userName: user.name,
        userPhone: user.phoneNumber,
        relationship: match.relationship || "Guardian",
        isPrimary: Boolean(match.isPrimary),
      });
    }
  }

  const results = Array.from(byUserId.values());
  await Promise.all(
    results.map(async (ward) => {
      const [latestLoc, activeSos] = await Promise.all([
        getLatestUserLocation(ward.userId),
        getActiveSosAlertForUser(ward.userId),
      ]);
      const isEmergency = Boolean(activeSos) || Boolean(latestLoc?.isEmergency);
      const isSharing = isEmergency || Boolean(latestLoc?.isSharing);
      ward.isEmergency = isEmergency;
      ward.isSharing = isSharing;
      ward.lastAddress = latestLoc?.address;
      ward.lastUpdatedAt = latestLoc?.timestamp;
      ward.lastLocation = latestLoc
        ? {
            ...latestLoc,
            isSharing: isEmergency ? true : Boolean(latestLoc.isSharing),
            isEmergency,
          }
        : null;
    })
  );

  results.sort((a, b) => {
    if (Boolean(a.isEmergency) !== Boolean(b.isEmergency)) {
      return a.isEmergency ? -1 : 1;
    }
    if (Boolean(a.isSharing) !== Boolean(b.isSharing)) {
      return a.isSharing ? -1 : 1;
    }
    if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) {
      return a.isPrimary ? -1 : 1;
    }
    return a.userName.localeCompare(b.userName);
  });

  return results;
}
