import { prisma } from "./prisma";

// STUB: writes one Notification row per guardian and logs. Real push/SMS sending comes later.
export async function fanOut(alertId: string): Promise<void> {
  const alert = await prisma.alert.findUnique({ where: { id: alertId } });
  if (!alert) return;

  const links = await prisma.guardianLink.findMany({
    where: { userId: alert.userId },
    include: { guardian: true }
  });

  for (const l of links) {
    await prisma.notification.create({
      data: {
        alertId,
        recipientId: l.guardianId,
        recipientPhone: l.guardian.phone,
        channel: "SMS",
        status: "QUEUED"
      }
    });
    console.log(`[fanOut:stub] would notify guardian ${l.guardian.phone} for alert ${alertId}`);
  }
}
