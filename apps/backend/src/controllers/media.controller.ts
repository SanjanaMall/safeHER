import fs from "fs";
import path from "path";
import { Request, Response } from "express";
import {
  AuthTokenPayload,
  getTokenPayloadFromRequest,
  verifyAuthToken,
} from "../utils/authToken";
import { getLinkedUsersForGuardian } from "../services/userGuardianStore";

const UPLOAD_ROOT = path.resolve(__dirname, "..", "..", "uploads");
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // same 30 days as location history
const RECORDING_ID_RE = /^(audio|video)_[0-9]{10,16}_[a-z0-9]{3,12}$/;
const FILE_NAME_RE = /^(audio|video)_[0-9]{10,16}_[a-z0-9]{3,12}\.(webm|mp4|ogg)$/;

function userDir(userId: string): string {
  return path.join(UPLOAD_ROOT, userId.replace(/[^a-zA-Z0-9_-]/g, "_"));
}

function extFromMime(mime: string): string {
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

async function canAccess(
  payload: AuthTokenPayload | null,
  userId: string
): Promise<boolean> {
  if (!payload) return false;
  if (payload.userId === userId) return true;
  if (payload.role !== "guardian") return false;
  const linked = await getLinkedUsersForGuardian(payload.phoneNormalized);
  return linked.some((u: any) => u.userId === userId);
}

async function pruneOld(dir: string) {
  const now = Date.now();
  for (const name of await fs.promises.readdir(dir)) {
    const full = path.join(dir, name);
    try {
      const st = await fs.promises.stat(full);
      if (now - st.mtimeMs > RETENTION_MS) await fs.promises.unlink(full);
    } catch {
      // ignore
    }
  }
}

export const mediaController = {
  // Browser sends one chunk at a time; chunks are appended to one file.
  upload: async (req: Request, res: Response) => {
    const userId = req.params.userId as string;
    const recordingId = req.params.recordingId as string;
    const payload = getTokenPayloadFromRequest(req);

    if (!payload || payload.userId !== userId) {
      return res.status(403).json({ success: false, error: "Not allowed" });
    }
    if (!RECORDING_ID_RE.test(recordingId)) {
      return res.status(400).json({ success: false, error: "Bad recording id" });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ success: false, error: "Empty chunk" });
    }

    const dir = userDir(userId);
    await fs.promises.mkdir(dir, { recursive: true });
    const ext = extFromMime(String(req.headers["content-type"] || ""));
    const file = path.join(dir, `${recordingId}.${ext}`);

    if (!fs.existsSync(file)) {
      pruneOld(dir).catch(() => {});
    }
    await fs.promises.appendFile(file, req.body);

    return res.json({ success: true, bytes: req.body.length });
  },

  list: async (req: Request, res: Response) => {
    const userId = req.params.userId as string;
    const payload = getTokenPayloadFromRequest(req);
    if (!(await canAccess(payload, userId))) {
      return res.status(403).json({ success: false, error: "Not allowed" });
    }

    const dir = userDir(userId);
    if (!fs.existsSync(dir)) return res.json({ success: true, items: [] });

    const items = [];
    for (const name of await fs.promises.readdir(dir)) {
      if (!FILE_NAME_RE.test(name)) continue;
      const st = await fs.promises.stat(path.join(dir, name));
      const [kind, ts] = name.split("_");
      items.push({
        id: name.replace(/\.[a-z0-9]+$/, ""),
        file: name,
        kind,
        startedAt: new Date(Number(ts)).toISOString(),
        updatedAt: st.mtime.toISOString(),
        sizeBytes: st.size,
        url: `/api/media/file/${encodeURIComponent(userId)}/${name}`,
      });
    }
    items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return res.json({ success: true, items: items.slice(0, 20) });
  },

  // <audio>/<video> tags cannot send headers, so the token also works as ?token=
  file: async (req: Request, res: Response) => {
    const userId = req.params.userId as string;
    const fileName = req.params.fileName as string;
    const queryToken = typeof req.query.token === "string" ? req.query.token : "";
    const payload =
      (queryToken ? verifyAuthToken(queryToken) : null) ||
      getTokenPayloadFromRequest(req);

    if (!FILE_NAME_RE.test(fileName)) {
      return res.status(400).json({ success: false, error: "Bad file name" });
    }
    if (!(await canAccess(payload, userId))) {
      return res.status(403).json({ success: false, error: "Not allowed" });
    }

    const full = path.join(userDir(userId), fileName);
    if (!fs.existsSync(full)) {
      return res.status(404).json({ success: false, error: "Not found" });
    }
    res.setHeader("Cache-Control", "private, no-store");
    return res.sendFile(full);
  },
};