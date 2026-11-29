import { UserModel, GuardianModel, LocationHistoryModel, ONE_MONTH_MS } from "../models";
import { normalizePhoneKey } from "../utils/phone";

export const DEFAULT_SARAH_USER = {
  userId: "user-1",
  name: "Sarah Johnson",
  phoneNumber: "+91 91234 56789",
  phoneNormalized: normalizePhoneKey("+91 91234 56789"),
  address: "Indiranagar, Bengaluru",
  age: 26,
  occupation: "Software Engineer",
  profileCompleted: true,
  role: "user" as const,
  isVerified: true,
  guardians: [
    {
      id: "contact_1",
      name: "Rajesh Sharma",
      phone: "+91 98765 43210",
      phoneNormalized: normalizePhoneKey("+91 98765 43210"),
      relationship: "Father",
      isPrimary: true,
    },
    {
      id: "contact_2",
      name: "Sunita Sharma",
      phone: "+91 98765 43211",
      phoneNormalized: normalizePhoneKey("+91 98765 43211"),
      relationship: "Mother",
      isPrimary: false,
    },
    {
      id: "contact_3",
      name: "Priya Sharma",
      phone: "+91 98765 43212",
      phoneNormalized: normalizePhoneKey("+91 98765 43212"),
      relationship: "Sister",
      isPrimary: false,
    },
  ],
};

/**
 * Seeds the demo user Sarah and her family network in MongoDB if not already present.
 */
export async function seedDefaultUsers(): Promise<void> {
  const existing = await UserModel.findOne({ userId: DEFAULT_SARAH_USER.userId });
  if (!existing) {
    await UserModel.create(DEFAULT_SARAH_USER);
  }

  const guardianCount = await GuardianModel.countDocuments({
    userId: DEFAULT_SARAH_USER.userId,
  });
  if (guardianCount === 0) {
    const docs = DEFAULT_SARAH_USER.guardians.map((g) => ({
      guardianId: g.id,
      userId: DEFAULT_SARAH_USER.userId,
      userName: DEFAULT_SARAH_USER.name,
      userPhone: DEFAULT_SARAH_USER.phoneNumber,
      name: g.name,
      phone: g.phone,
      phoneNormalized: g.phoneNormalized || normalizePhoneKey(g.phone),
      relationship: g.relationship,
      isPrimary: g.isPrimary,
    }));
    await GuardianModel.insertMany(docs, { ordered: false }).catch(() => {});
  }
}

/**
 * Deletes any SOS location history older than 1 month (30 days)
 * as a backup safeguard alongside MongoDB's TTL index.
 */
export async function purgeExpiredLocationHistory(): Promise<number> {
  const cutoff = new Date(Date.now() - ONE_MONTH_MS);
  const result = await LocationHistoryModel.deleteMany({
    createdAt: { $lt: cutoff },
  });
  return result.deletedCount || 0;
}
