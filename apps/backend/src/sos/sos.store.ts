
import {
  SosLiveSession,
  SosLiveStatus,
} from "./sos.types";

// Temporary in-memory storage for live SOS sessions.
const sosSessions = new Map<string, SosLiveSession>();

// Create a safe copy so callers cannot directly mutate stored data.
function cloneSession(session: SosLiveSession): SosLiveSession {
  return {
    ...session,
    guardianUserIds: [...session.guardianUserIds],
    location: session.location
      ? { ...session.location }
      : undefined,
  };
}

// Store a new SOS session.
export function createSosLiveSession(
  session: SosLiveSession
): SosLiveSession {
  if (sosSessions.has(session.id)) {
    throw new Error("SOS session already exists");
  }

  const savedSession = cloneSession(session);
  sosSessions.set(savedSession.id, savedSession);

  return cloneSession(savedSession);
}

// Find an SOS session using its ID.
export function getSosLiveSession(
  sosId: string
): SosLiveSession | undefined {
  const session = sosSessions.get(sosId);

  return session ? cloneSession(session) : undefined;
}

// Update an existing SOS session.
export function updateSosLiveSession(
  sosId: string,
  updates: Partial<
    Omit<SosLiveSession, "id" | "ownerUserId" | "startedAt">
  >
): SosLiveSession | undefined {
  const existingSession = sosSessions.get(sosId);

  if (!existingSession) {
    return undefined;
  }

  const updatedSession: SosLiveSession = {
    ...existingSession,
    ...updates,
    id: existingSession.id,
    ownerUserId: existingSession.ownerUserId,
    startedAt: existingSession.startedAt,
    guardianUserIds: updates.guardianUserIds
      ? [...updates.guardianUserIds]
      : [...existingSession.guardianUserIds],
    location: updates.location
      ? { ...updates.location }
      : updates.location === undefined
        ? existingSession.location
          ? { ...existingSession.location }
          : undefined
        : undefined,
  };

  sosSessions.set(sosId, updatedSession);

  return cloneSession(updatedSession);
}

// Find the active SOS session belonging to a user.
export function getActiveSosLiveSessionForUser(
  userId: string
): SosLiveSession | undefined {
  for (const session of sosSessions.values()) {
    if (
      session.ownerUserId === userId &&
      session.status !== "resolved"
    ) {
      return cloneSession(session);
    }
  }

  return undefined;
}

// Find active SOS sessions shared with a guardian.
export function getSosLiveSessionsForGuardian(
  guardianUserId: string
): SosLiveSession[] {
  const sessions: SosLiveSession[] = [];

  for (const session of sosSessions.values()) {
    if (
      session.guardianUserIds.includes(guardianUserId) &&
      session.status !== "resolved"
    ) {
      sessions.push(cloneSession(session));
    }
  }

  return sessions;
}

// Remove a session from temporary storage.
export function deleteSosLiveSession(
  sosId: string
): boolean {
  return sosSessions.delete(sosId);
}

// Return the number of sessions currently stored.
export function getSosLiveSessionCount(): number {
  return sosSessions.size;
}
