export interface Location {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp: string;
}

export interface LiveLocationUpdate {
  userId: string;
  userName: string;
  userPhone?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  timestamp: string;
  isSharing: boolean;
  isEmergency?: boolean;
  guardianId?: string;
  guardianName?: string;
  guardianPhone?: string;
  address?: string;
  batteryLevel?: number | null;
}

export interface LocationRequestEvent {
  requestId: string;
  guardianName: string;
  guardianPhone?: string;
  timestamp: string;
  status: "pending" | "accepted" | "declined";
}

export interface LocationState {
  currentLocation: LiveLocationUpdate | null;
  isSharing: boolean;
  isTracking: boolean;
  history: LiveLocationUpdate[];
  lastUpdated: string | null;
  error?: string | null;
}
