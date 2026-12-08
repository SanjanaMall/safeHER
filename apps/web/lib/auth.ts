export type Role = "user" | "guardian" | "volunteer";

const CONFIGURED_API_URL = (process.env.NEXT_PUBLIC_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

// Default to same-origin relative `/api/*` (proxied by Next.js rewrites to backend:4000)
// when NEXT_PUBLIC_API_URL is not explicitly set, avoiding localhost/IP CORS mismatches.
export const API_BASE_URL = CONFIGURED_API_URL;

function getApiCandidateBaseUrls(): string[] {
  const candidates: string[] = [];
  if (CONFIGURED_API_URL) {
    candidates.push(CONFIGURED_API_URL);
  }
  // Same-origin Next.js rewrite proxy
  candidates.push("");

  if (typeof window !== "undefined") {
    const { protocol, hostname } = window.location;
    if (hostname) {
      candidates.push(`${protocol}//${hostname}:4000`);
    }
  }
  candidates.push("http://localhost:4000", "http://127.0.0.1:4000");

  return Array.from(new Set(candidates));
}

export interface ApiCallResult {
  ok: boolean;
  status: number;
  data: any;
  networkError: boolean;
}

let cachedWorkingBaseUrl: string | null = null;

function getOrderedCandidateBaseUrls(): string[] {
  const candidates = getApiCandidateBaseUrls();
  if (cachedWorkingBaseUrl !== null && candidates.includes(cachedWorkingBaseUrl)) {
    return [
      cachedWorkingBaseUrl,
      ...candidates.filter((c) => c !== cachedWorkingBaseUrl),
    ];
  }
  return candidates;
}

export function resolveBackendBaseUrl(preferDirectForStream = false): string {
  if (CONFIGURED_API_URL) return CONFIGURED_API_URL;
  if (preferDirectForStream) {
    if (cachedWorkingBaseUrl) return cachedWorkingBaseUrl;
    if (typeof window !== "undefined" && window.location.hostname) {
      return `${window.location.protocol}//${window.location.hostname}:4000`;
    }
    return "http://localhost:4000";
  }
  return cachedWorkingBaseUrl ?? CONFIGURED_API_URL;
}

/** Adds the login token to a URL (EventSource cannot send headers). */
export function withAuthToken(url: string): string {
  const token = getAuth()?.token;
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

export async function requestBackendApi(
  path: string,
  init: RequestInit = {},
  timeoutMs = 6000
): Promise<ApiCallResult> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const candidates = getOrderedCandidateBaseUrls();
  let lastHttpError: ApiCallResult | null = null;

  for (const base of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers(init.headers);
      if (!headers.has("Authorization")) {
        const sessionToken = getAuth()?.token;
        if (sessionToken) headers.set("Authorization", `Bearer ${sessionToken}`);
      }
      const res = await fetch(`${base}${normalizedPath}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const rawText = await res.text();
      let parsed: any = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }

      // If a proxy returned 502/503/504 or HTML instead of backend JSON, try next candidate
      if (parsed === null && (res.status >= 502 || res.status === 404)) {
        lastHttpError = {
          ok: false,
          status: res.status,
          data: null,
          networkError: true,
        };
        continue;
      }

      cachedWorkingBaseUrl = base;
      return {
        ok: res.ok,
        status: res.status,
        data: parsed ?? {},
        networkError: false,
      };
    } catch {
      clearTimeout(timer);
      // Try next candidate URL
    }
  }

  return (
    lastHttpError || {
      ok: false,
      status: 0,
      data: null,
      networkError: true,
    }
  );
}

const requestAuthApi = requestBackendApi;

const SERVER_UNAVAILABLE_MESSAGE =
  'Unable to reach the SafeHer backend server (port 4000). Start it with "pnpm dev:backend" (or "pnpm dev") and click Retry.';

export async function checkAuthServerHealth(): Promise<{
  online: boolean;
  mode?: string;
  message?: string;
}> {
  const result = await requestAuthApi("/api/health", { method: "GET" }, 3500);
  if (result.ok && result.data?.success) {
    return {
      online: true,
      mode: result.data?.database?.mode,
    };
  }
  return {
    online: false,
    message: SERVER_UNAVAILABLE_MESSAGE,
  };
}

export interface AuthGuardianContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary?: boolean;
}

export interface LinkedProtectedUser {
  userId: string;
  userName: string;
  userPhone: string;
  relationship: string;
  isPrimary: boolean;
  isSharing?: boolean;
  isEmergency?: boolean;
  lastAddress?: string;
  lastUpdatedAt?: string;
  lastLocation?: {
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
    address?: string;
  } | null;
}

export interface AuthUser {
  id: string;
  name: string;
  phoneNumber: string;
  address?: string;
  age?: number | null;
  occupation?: string;
  profileCompleted?: boolean;
  isAvailable?: boolean;
  role: Role;
  guardians?: AuthGuardianContact[];
}

export interface AuthSession {
  loggedIn: boolean;
  role: Role;
  user: AuthUser;
  token?: string;
  linkedUsers?: LinkedProtectedUser[];
  availableRoles?: Role[];
}

const AUTH_KEY = "safeher_auth";

export function isValidMobileNumber(raw: string): boolean {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length < 10 || digits.length > 15) {
    return false;
  }
  if (/^(\d)\1+$/.test(digits.slice(-10))) {
    return false;
  }
  if (digits.length === 10) {
    return /^[6-9]\d{9}$/.test(digits);
  }
  if (digits.startsWith("91") && digits.length === 12) {
    return /^91[6-9]\d{9}$/.test(digits);
  }
  return /^[1-9]\d{9,14}$/.test(digits);
}

export function isProfileComplete(user?: AuthUser | null): boolean {
  if (!user) return false;
  return Boolean(
    typeof user.name === "string" &&
      user.name.trim().length > 0 &&
      typeof user.address === "string" &&
      user.address.trim().length > 0 &&
      typeof user.occupation === "string" &&
      user.occupation.trim().length > 0 &&
      typeof user.age === "number" &&
      Number.isFinite(user.age) &&
      user.age >= 10 &&
      user.age <= 120
  );
}

function getContactsStorageKey(userId: string): string {
  return `safeher_trusted_contacts_${userId}`;
}

function defaultRoleName(role: Role): string {
  if (role === "guardian") return "SafeHer Guardian";
  if (role === "volunteer") return "SafeHer Volunteer";
  return "SafeHer User";
}

function filterSelfServiceRoles(roles: unknown, fallbackRole: Role): Role[] {
  if (!Array.isArray(roles)) return [fallbackRole];
  const valid = roles.filter(
    (r): r is Role => r === "user" || r === "guardian" || r === "volunteer"
  );
  return valid.length > 0 ? Array.from(new Set(valid)) : [fallbackRole];
}

function persistSessionFromApi(data: any, role: Role): AuthSession {
  const guardians: AuthGuardianContact[] = Array.isArray(data.user?.guardians)
    ? data.user.guardians
    : [];
  const linkedUsers: LinkedProtectedUser[] = Array.isArray(data.linkedUsers)
    ? data.linkedUsers
    : [];
  const availableRoles = filterSelfServiceRoles(data.availableRoles, role);

  const session: AuthSession = {
    loggedIn: true,
    role,
    user: {
      id: data.user.id,
      name: data.user.name || defaultRoleName(role),
      phoneNumber: data.user.phoneNumber,
      address: data.user.address || "",
      age: data.user.age ?? null,
      occupation: data.user.occupation || "",
      profileCompleted: Boolean(data.user.profileCompleted),
      ...(typeof data.user.isAvailable === "boolean"
        ? { isAvailable: data.user.isAvailable }
        : {}),
      role,
      guardians,
    },
    token: data.token,
    linkedUsers,
    availableRoles,
  };

  if (typeof window !== "undefined") {
    localStorage.setItem(AUTH_KEY, JSON.stringify(session));
    if (role === "user") {
      localStorage.setItem(
        getContactsStorageKey(session.user.id),
        JSON.stringify(guardians)
      );
    }
  }

  return session;
}

export async function registerAccount(params: {
  phoneNumber: string;
  role: Role;
  name: string;
  age: number;
  occupation: string;
  address: string;
}): Promise<{
  success: boolean;
  message: string;
  session?: AuthSession;
  error?: string;
  serverUnavailable?: boolean;
}> {
  const result = await requestAuthApi("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });

  if (result.networkError) {
    return {
      success: false,
      message: SERVER_UNAVAILABLE_MESSAGE,
      error: SERVER_UNAVAILABLE_MESSAGE,
      serverUnavailable: true,
    };
  }

  const data = result.data || {};
  if (result.ok && data.success && data.user) {
    const session = persistSessionFromApi(data, params.role);
    return {
      success: true,
      message: data.message || "Profile created successfully",
      session,
    };
  }

  const errorMessage =
    data.error ||
    data.message ||
    (result.status >= 500
      ? "SafeHer server encountered an error while creating your profile."
      : "Failed to create profile");
  return {
    success: false,
    message: errorMessage,
    error: errorMessage,
  };
}

export async function loginAccount(
  phoneNumber: string,
  role: Role
): Promise<{
  success: boolean;
  message: string;
  session?: AuthSession;
  error?: string;
  serverUnavailable?: boolean;
}> {
  const result = await requestAuthApi("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneNumber, role }),
  });

  if (result.networkError) {
    return {
      success: false,
      message: SERVER_UNAVAILABLE_MESSAGE,
      error: SERVER_UNAVAILABLE_MESSAGE,
      serverUnavailable: true,
    };
  }

  const data = result.data || {};
  if (result.ok && data.success && data.user) {
    const session = persistSessionFromApi(data, role);
    return {
      success: true,
      message: data.message || "Signed in successfully",
      session,
    };
  }

  const errorMessage =
    data.error ||
    data.message ||
    (result.status >= 500
      ? "SafeHer server encountered an error while signing you in."
      : "Unable to sign in");
  return {
    success: false,
    message: errorMessage,
    error: errorMessage,
  };
}

export async function fetchUserProfile(userId?: string): Promise<AuthUser | null> {
  const current = getAuth();
  const targetId = userId || current?.user?.id;
  if (!targetId) return null;

  const result = await requestAuthApi(
    `/api/auth/profile/${encodeURIComponent(targetId)}`,
    {
      headers: current?.token
        ? { Authorization: `Bearer ${current.token}` }
        : undefined,
    }
  );
  if (result.ok) {
    const data = result.data || {};
    if (data.success && data.user && current && typeof window !== "undefined") {
      const updatedUser: AuthUser = {
        ...current.user,
        ...data.user,
      };
      const updatedSession: AuthSession = {
        ...current,
        user: updatedUser,
        ...(Array.isArray(data.linkedUsers)
          ? { linkedUsers: data.linkedUsers }
          : {}),
        ...(Array.isArray(data.availableRoles)
          ? {
              availableRoles: filterSelfServiceRoles(
                data.availableRoles,
                current.role
              ),
            }
          : {}),
      };
      localStorage.setItem(AUTH_KEY, JSON.stringify(updatedSession));
      return updatedUser;
    }
  }
  return current?.user || null;
}

export async function updateUserProfile(updates: {
  name?: string;
  address?: string;
  age?: number | null;
  occupation?: string;
}): Promise<{ success: boolean; user?: AuthUser; error?: string }> {
  const current = getAuth();
  if (!current?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const result = await requestAuthApi("/api/auth/profile", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
    },
    body: JSON.stringify({
      userId: current.user.id,
      phoneNumber: current.user.phoneNumber,
      role: current.role,
      ...updates,
    }),
  });

  if (result.networkError) {
    const updatedUser: AuthUser = {
      ...current.user,
      ...(updates.name?.trim() ? { name: updates.name.trim() } : {}),
      ...(updates.address !== undefined ? { address: updates.address.trim() } : {}),
      ...(updates.age !== undefined ? { age: updates.age } : {}),
      ...(updates.occupation !== undefined
        ? { occupation: updates.occupation.trim() }
        : {}),
    };
    updatedUser.profileCompleted = isProfileComplete(updatedUser);
    if (typeof window !== "undefined") {
      localStorage.setItem(
        AUTH_KEY,
        JSON.stringify({ ...current, user: updatedUser })
      );
    }
    return { success: true, user: updatedUser };
  }

  const data = result.data || {};
  if (result.ok && data.success && data.user) {
    const updatedUser: AuthUser = {
      ...current.user,
      ...data.user,
    };
    if (typeof window !== "undefined") {
      localStorage.setItem(
        AUTH_KEY,
        JSON.stringify({
          ...current,
          user: updatedUser,
          ...(Array.isArray(data.availableRoles)
            ? {
                availableRoles: filterSelfServiceRoles(
                  data.availableRoles,
                  current.role
                ),
              }
            : {}),
        })
      );
    }
    return { success: true, user: updatedUser };
  }

  return {
    success: false,
    error: data.error || "Failed to update profile",
  };
}

export async function enableRole(targetRole: Role): Promise<{
  success: boolean;
  alreadyEnabled?: boolean;
  message?: string;
  availableRoles?: Role[];
  error?: string;
}> {
  const current = getAuth();
  if (!current?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const result = await requestAuthApi("/api/auth/roles/enable", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
    },
    body: JSON.stringify({
      userId: current.user.id,
      targetRole,
    }),
  });

  if (result.networkError) {
    return {
      success: false,
      error: SERVER_UNAVAILABLE_MESSAGE,
    };
  }

  const data = result.data || {};
  if (result.ok && data.success) {
    const availableRoles = filterSelfServiceRoles(
      data.availableRoles,
      current.role
    );
    if (typeof window !== "undefined") {
      localStorage.setItem(
        AUTH_KEY,
        JSON.stringify({
          ...current,
          availableRoles,
        })
      );
    }
    return {
      success: true,
      alreadyEnabled: Boolean(data.alreadyEnabled),
      message: data.message,
      availableRoles,
    };
  }

  return {
    success: false,
    error: data.error || `Unable to enable ${targetRole} role`,
  };
}

export async function switchRole(targetRole: Role): Promise<{
  success: boolean;
  session?: AuthSession;
  error?: string;
}> {
  const current = getAuth();
  if (!current?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const result = await requestAuthApi("/api/auth/roles/switch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
    },
    body: JSON.stringify({
      userId: current.user.id,
      targetRole,
    }),
  });

  if (result.networkError) {
    return {
      success: false,
      error: SERVER_UNAVAILABLE_MESSAGE,
    };
  }

  const data = result.data || {};
  if (result.ok && data.success && data.user) {
    const session = persistSessionFromApi(data, targetRole);
    return { success: true, session };
  }

  return {
    success: false,
    error: data.error || `Unable to switch to ${targetRole} role`,
  };
}

export async function updateVolunteerAvailability(
  isAvailable: boolean
): Promise<{ success: boolean; isAvailable?: boolean; error?: string }> {
  const current = getAuth();
  if (!current?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const result = await requestAuthApi("/api/auth/volunteer/availability", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
    },
    body: JSON.stringify({
      userId: current.user.id,
      isAvailable,
    }),
  });

  if (result.networkError) {
    return {
      success: false,
      error: SERVER_UNAVAILABLE_MESSAGE,
    };
  }

  const data = result.data || {};
  if (result.ok && data.success) {
    const updatedUser: AuthUser = {
      ...current.user,
      isAvailable: Boolean(data.isAvailable),
    };
    if (typeof window !== "undefined") {
      localStorage.setItem(
        AUTH_KEY,
        JSON.stringify({ ...current, user: updatedUser })
      );
    }
    return { success: true, isAvailable: Boolean(data.isAvailable) };
  }

  return {
    success: false,
    error: data.error || "Failed to update availability",
  };
}

export async function fetchGuardianNetwork(
  phoneNumber: string
): Promise<LinkedProtectedUser[]> {
  const current = getAuth();
  const result = await requestAuthApi(
    `/api/auth/guardian-network/${encodeURIComponent(phoneNumber)}`,
    {
      headers: current?.token
        ? { Authorization: `Bearer ${current.token}` }
        : undefined,
    }
  );
  if (result.ok) {
    const data = result.data || {};
    if (data.success && Array.isArray(data.linkedUsers)) {
      const latestAuth = getAuth();
      if (latestAuth && typeof window !== "undefined") {
        latestAuth.linkedUsers = data.linkedUsers;
        localStorage.setItem(AUTH_KEY, JSON.stringify(latestAuth));
      }
      return data.linkedUsers;
    }
  }
  return getAuth()?.linkedUsers || [];
}

export function logout() {
  if (typeof window !== "undefined") {
    localStorage.removeItem(AUTH_KEY);
  }
}

export function getAuth(): AuthSession | null {
  if (typeof window === "undefined") {
    return null;
  }

  const data = localStorage.getItem(AUTH_KEY);

  if (!data) {
    return null;
  }

  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}
