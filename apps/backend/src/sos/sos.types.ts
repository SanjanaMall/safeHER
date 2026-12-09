
export type SosLiveStatus =
  | "active"
  | "acknowledged"
  | "resolved";

export type SosLiveRole =
  | "user"
  | "guardian"
  | "volunteer"
  | "admin";

export interface SosLiveLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp: string;
}

export interface SosLiveUser {
  userId: string;
  role: SosLiveRole;
  phoneNormalized?: string;
}

export interface SosLiveSession {
  id: string;
  ownerUserId: string;
  status: SosLiveStatus;

  guardianUserIds: string[];

  startedAt: string;
  updatedAt: string;

  location?: SosLiveLocation;

  acknowledgedBy?: string;
  acknowledgedAt?: string;

  resolvedAt?: string;

  // Reference to an existing legacy SOS alert, if available.
  legacyAlertId?: string;
}

export interface SosLiveTriggerPayload {
  location?: SosLiveLocation;
}

export interface SosLiveLocationPayload {
  sosId: string;
  location: SosLiveLocation;
}

export interface SosLiveAcknowledgePayload {
  sosId: string;
}

export interface SosLiveResolvePayload {
  sosId: string;
}

export interface SosLiveError {
  code: string;
  message: string;
}
