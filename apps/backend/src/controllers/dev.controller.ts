import type { Request, Response } from "express";
import { UserRole } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { encryptSecret, randomSecretHex, randomShortId } from "../lib/crypto";

const PHONE_RE = /^\+?\d{8,15}$/;

async function uniqueShortId(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const id = randomShortId();
    const taken = await prisma.user.findUnique({ where: { smsId: id } });
    if (!taken) return id;
  }
  throw new Error("could not generate a unique smsId");
}

// DEV ONLY: creates or re-provisions a user and returns the raw SMS secret once.
export async function register(req: Request, res: Response): Promise<void> {
  const { phone, name, role } = req.body ?? {};
  if (typeof phone !== "string" || !PHONE_RE.test(phone) || typeof name !== "string" || !name.trim()) {
    res.status(400).json({ error: "phone and name are required" });
    return;
  }
  const userRole: UserRole = Object.values(UserRole).includes(role as UserRole)
    ? (role as UserRole)
    : "WOMAN";

  const secret = randomSecretHex();
  const existing = await prisma.user.findUnique({ where: { phone } });
  const smsId = existing?.smsId ?? (await uniqueShortId());

  const user = await prisma.user.upsert({
    where: { phone },
    create: { phone, name, role: userRole, smsId, smsSecretEnc: encryptSecret(secret), smsCounter: 0 },
    update: { name, smsId, smsSecretEnc: encryptSecret(secret), smsCounter: 0, smsKeyVersion: { increment: 1 } }
  });

  res.status(201).json({ userId: user.id, smsId, smsSecret: secret, keyVersion: user.smsKeyVersion });
}

// DEV ONLY: links a guardian (created if missing) to a user.
export async function link(req: Request, res: Response): Promise<void> {
  const { userPhone, guardianPhone, guardianName } = req.body ?? {};
  if (
    typeof userPhone !== "string" || !PHONE_RE.test(userPhone) ||
    typeof guardianPhone !== "string" || !PHONE_RE.test(guardianPhone)
  ) {
    res.status(400).json({ error: "userPhone and guardianPhone are required" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { phone: userPhone } });
  if (!user) {
    res.status(404).json({ error: "user not found" });
    return;
  }
  const guardian = await prisma.user.upsert({
    where: { phone: guardianPhone },
    create: { phone: guardianPhone, name: typeof guardianName === "string" && guardianName ? guardianName : "Guardian", role: "GUARDIAN" },
    update: {}
  });
  await prisma.guardianLink.upsert({
    where: { userId_guardianId: { userId: user.id, guardianId: guardian.id } },
    create: { userId: user.id, guardianId: guardian.id, status: "ACTIVE" },
    update: { status: "ACTIVE" }
  });
  res.status(201).json({ ok: true });
}
