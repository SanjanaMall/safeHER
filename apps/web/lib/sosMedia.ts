import { useCallback, useEffect, useRef, useState } from "react";
import { getAuth, resolveBackendBaseUrl } from "./auth";

export type RecordKind = "audio" | "video";

const TIMESLICE_MS = 4000;

function pickMimeType(kind: RecordKind): string {
  if (typeof MediaRecorder === "undefined") return "";
  const options =
    kind === "video"
      ? ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
      : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return options.find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

async function uploadChunk(
  userId: string,
  recordingId: string,
  blob: Blob,
  mime: string,
  token?: string
): Promise<number> {
  const base = resolveBackendBaseUrl();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(
        `${base}/api/media/upload/${encodeURIComponent(userId)}/${recordingId}`,
        {
          method: "POST",
          headers: {
            "Content-Type": mime,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: blob,
        }
      );
      if (res.ok) return blob.size;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  return 0;
}
export function useSosRecorder(userId?: string) {
  const [isRecording, setIsRecording] = useState(false);
  const [kind, setKind] = useState<RecordKind | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [uploadedKb, setUploadedKb] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startingRef = useRef(false);

  const start = useCallback(
    async (wanted: RecordKind = "video"): Promise<boolean> => {
      if (!userId || recorderRef.current || startingRef.current) return false;

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined"
      ) {
        setError("This browser cannot record. Use Chrome, on https or localhost.");
        return false;
      }

      startingRef.current = true;
      setError(null);

      let stream: MediaStream | null = null;
      let actual: RecordKind = wanted;
      try {
        stream = await navigator.mediaDevices.getUserMedia(
          wanted === "video"
            ? { audio: true, video: { facingMode: "user" } }
            : { audio: true }
        );
      } catch {
        if (wanted === "video") {
          // camera blocked: still record audio
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            actual = "audio";
          } catch {
            stream = null;
          }
        }
      }
      startingRef.current = false;

      if (!stream) {
        setError("Camera/microphone blocked. Allow it in the address bar and retry.");
        return false;
      }
      const activeStream = stream;
      const mimeType = pickMimeType(actual);
      const recorder = new MediaRecorder(
        activeStream,
        mimeType ? { mimeType } : undefined
      );
      const uploadMime =
        recorder.mimeType ||
        mimeType ||
        (actual === "video" ? "video/webm" : "audio/webm");
      const recordingId = `${actual}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)
        .padEnd(6, "0")}`;
      const token = getAuth()?.token;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (!event.data || event.data.size === 0) return;
        const blob = event.data;
        // one upload at a time so chunks reach the server in order
        queueRef.current = queueRef.current.then(async () => {
          const sent = await uploadChunk(userId, recordingId, blob, uploadMime, token);
          if (sent > 0) setUploadedKb((prev) => prev + Math.round(sent / 1024));
        });
      };

      recorder.onerror = () => setError("Recording error. Please try again.");

      recorder.onstop = () => {
        activeStream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        recorderRef.current = null;
        setIsRecording(false);
      };

      recorderRef.current = recorder;
      setKind(actual);
      setSeconds(0);
      setUploadedKb(0);
      setIsRecording(true);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      recorder.start(TIMESLICE_MS);
      return true;
    },
    [userId]
  );

  const stop = useCallback(() => {
    const r = recorderRef.current;
    if (r && r.state !== "inactive") r.stop();
  }, []);

  useEffect(() => () => stop(), [stop]);

  return { start, stop, isRecording, kind, seconds, uploadedKb, error };
}