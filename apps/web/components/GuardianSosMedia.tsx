"use client";

import { useEffect, useState } from "react";
import {
  LinkedProtectedUser,
  getAuth,
  requestBackendApi,
  resolveBackendBaseUrl,
} from "../lib/auth";

interface MediaItem {
  id: string;
  file: string;
  kind: "audio" | "video";
  startedAt: string;
  updatedAt: string;
  sizeBytes: number;
  url: string;
}

export default function GuardianSosMedia({
  targetUser,
}: {
  targetUser?: LinkedProtectedUser | null;
}) {
  const userId = targetUser?.userId;
  const token = getAuth()?.token || "";
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setItems([]);
    setLoaded(false);
    if (!userId) return;
    let cancelled = false;

    const load = async () => {
      const res = await requestBackendApi(
        `/api/media/list/${encodeURIComponent(userId)}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : undefined }
      );
      if (!cancelled && res.ok && res.data?.success) {
        setItems(res.data.items || []);
        setLoaded(true);
      }
    };

    load();
    const timer = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [userId, token]);

  if (!targetUser) return null;
  const base = resolveBackendBaseUrl();
  const name = targetUser.userName.split(" ")[0];
  return (
    <div className="panel" style={{ marginTop: 15 }}>
      <h2>SOS Audio &amp; Video</h2>
      <p>
        Recordings from {name}&apos;s device, newest first. They are deleted after 30 days.
      </p>

      {items.length === 0 ? (
        <p>{loaded ? "No recordings yet." : "Checking for recordings..."}</p>
      ) : (
        items.map((item) => {
          const src = `${base}${item.url}?token=${encodeURIComponent(token)}`;
          const isLive = Date.now() - new Date(item.updatedAt).getTime() < 12000;
          return (
            <div key={item.id} style={{ marginTop: 16 }}>
              <strong>
                {item.kind === "video" ? "Video" : "Audio"} recording,{" "}
                {new Date(item.startedAt).toLocaleString()}
                {isLive ? " (LIVE, still recording)" : ""}
              </strong>
              <div style={{ marginTop: 8 }}>
                {item.kind === "video" ? (
                  <video controls preload="metadata" src={src} style={{ width: "100%", maxHeight: 340 }} />
                ) : (
                  <audio controls preload="metadata" src={src} style={{ width: "100%" }} />
                )}
              </div>
              <small>{Math.round(item.sizeBytes / 1024)} KB</small>
            </div>
          );
        })
      )}
    </div>
  );
}