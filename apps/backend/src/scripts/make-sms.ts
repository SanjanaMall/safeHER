import { encode, currentMinute } from "@safeher/sms-protocol";
import { config } from "../config";
import { connectDB } from "../db/connection";
import { findUserByPhoneAndRole } from "../services/userGuardianStore";
import { provisionCredential } from "../services/smsCredentialStore";

// Usage: pnpm --filter backend sms:make "+91 98765 43210"
// Needs a real MongoDB (in-memory mode is per-process). Rotates the user's SMS secret.
async function main() {
  const phone = process.argv[2];
  if (!phone) throw new Error('Usage: pnpm --filter backend sms:make "+91 98765 43210"');

  const connected = await connectDB();
  if (!connected) throw new Error("MongoDB is not connected, so this script cannot see your users.");

  const user = await findUserByPhoneAndRole(phone, "user");
  if (!user) throw new Error("No 'user' account found for that phone number.");

  const cred = await provisionCredential(user.userId);
  const make = (counter: number, lat: number, lng: number) =>
    encode({ shortId: cred.smsId, lat, lng, minute: currentMinute(), counter }, cred.secret);

  console.log(`\nMessages for ${user.name}. Valid for ${config.sms.maxAgeMin} minutes.`);
  console.log("Send them in order from any phone to the gateway SIM.\n");
  console.log("Message 1 (creates the alert):\n" + make(1, 23.2599, 77.4126));
  console.log("\nMessage 2 (adds a location update):\n" + make(2, 23.2605, 77.4131) + "\n");
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
