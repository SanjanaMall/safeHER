import { getAuth, requestBackendApi } from "./auth";

export interface TrustedContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary?: boolean;
}

export const MAX_CONTACTS = 5;

const THEME_STORAGE_KEY = "safeher_theme";
const CHANNEL_NAME = "safeher_contacts_channel";

export const DEFAULT_CONTACTS: TrustedContact[] = [
  {
    id: "contact_1",
    name: "Rajesh Sharma",
    phone: "+91 98765 43210",
    relationship: "Father",
    isPrimary: true,
  },
  {
    id: "contact_2",
    name: "Sunita Sharma",
    phone: "+91 98765 43211",
    relationship: "Mother",
    isPrimary: false,
  },
  {
    id: "contact_3",
    name: "Priya Sharma",
    phone: "+91 98765 43212",
    relationship: "Sister",
    isPrimary: false,
  },
];

function resolveUserId(explicitUserId?: string): string {
  if (explicitUserId) return explicitUserId;
  return getAuth()?.user?.id || "user-1";
}

function getContactsStorageKey(userId: string): string {
  return `safeher_trusted_contacts_${userId}`;
}

let contactsChannel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === "undefined") return null;
  if (!contactsChannel && "BroadcastChannel" in window) {
    try {
      contactsChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      contactsChannel = null;
    }
  }
  return contactsChannel;
}

// Get all trusted contacts for the specified (or currently logged-in) user
export function getTrustedContacts(explicitUserId?: string): TrustedContact[] {
  const userId = resolveUserId(explicitUserId);
  if (typeof window === "undefined") {
    return userId === "user-1" ? DEFAULT_CONTACTS : [];
  }
  try {
    const raw = localStorage.getItem(getContactsStorageKey(userId));
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
    const auth = getAuth();
    if (auth?.user?.id === userId && Array.isArray(auth.user.guardians)) {
      return auth.user.guardians;
    }
  } catch {
    // fallback
  }
  return userId === "user-1" ? DEFAULT_CONTACTS : [];
}

// Fetch user's family network from MongoDB via backend API
export async function fetchTrustedContacts(
  explicitUserId?: string
): Promise<TrustedContact[]> {
  const userId = resolveUserId(explicitUserId);
  const result = await requestBackendApi(
    `/api/auth/guardians/${encodeURIComponent(userId)}`
  );
  if (result.ok) {
    const data = result.data || {};
    if (data.success && Array.isArray(data.guardians)) {
      persistLocalContacts(data.guardians, userId);
      return data.guardians;
    }
  }
  return getTrustedContacts(userId);
}

// Sync user's family network to MongoDB
async function syncContactsToBackend(
  userId: string,
  contacts: TrustedContact[]
): Promise<{ success: boolean; error?: string; guardians?: TrustedContact[] }> {
  const auth = getAuth();
  const token = auth?.token;
  const owner = auth?.user?.id === userId ? auth.user : undefined;

  const result = await requestBackendApi("/api/auth/guardians", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      userId,
      userName: owner?.name,
      userPhone: owner?.phoneNumber,
      guardians: contacts,
    }),
  });

  if (result.networkError) {
    // Backend offline fallback
    return { success: true, guardians: contacts };
  }

  const data = result.data || {};
  if (!result.ok) {
    return { success: false, error: data.error || "Failed to save guardians" };
  }
  return { success: true, guardians: data.guardians || contacts };
}

function persistLocalContacts(contacts: TrustedContact[], userId: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getContactsStorageKey(userId), JSON.stringify(contacts));
    const channel = getChannel();
    channel?.postMessage({
      type: "CONTACTS_UPDATED",
      userId,
      payload: contacts,
    });
  } catch (err) {
    console.warn("Failed to save trusted contacts:", err);
  }
}

// Get primary contact (returns null if user hasn't added any guardians yet)
export function getPrimaryContact(
  explicitUserId?: string
): TrustedContact | null {
  const contacts = getTrustedContacts(explicitUserId);
  if (contacts.length === 0) return null;
  return contacts.find((c) => c.isPrimary) || contacts[0] || null;
}

// Save trusted contacts locally and sync to MongoDB
export async function saveTrustedContacts(
  contacts: TrustedContact[],
  explicitUserId?: string
): Promise<{ success: boolean; error?: string; contacts: TrustedContact[] }> {
  const userId = resolveUserId(explicitUserId);
  const res = await syncContactsToBackend(userId, contacts);
  if (!res.success) {
    return {
      success: false,
      error: res.error,
      contacts: getTrustedContacts(userId),
    };
  }
  const saved = res.guardians || contacts;
  persistLocalContacts(saved, userId);
  return { success: true, contacts: saved };
}

// Add a trusted contact (max 5)
export async function addTrustedContact(
  contact: Omit<TrustedContact, "id">,
  explicitUserId?: string
): Promise<{ success: boolean; error?: string; contacts: TrustedContact[] }> {
  const userId = resolveUserId(explicitUserId);
  const current = getTrustedContacts(userId);

  if (current.length >= MAX_CONTACTS) {
    return {
      success: false,
      error: `Maximum limit of ${MAX_CONTACTS} trusted contacts reached.`,
      contacts: current,
    };
  }

  const newContact: TrustedContact = {
    ...contact,
    id: "contact_" + Date.now(),
    isPrimary: current.length === 0 ? true : Boolean(contact.isPrimary),
  };

  let updated = [...current];
  if (newContact.isPrimary) {
    updated = updated.map((c) => ({ ...c, isPrimary: false }));
  }

  updated.push(newContact);
  return saveTrustedContacts(updated, userId);
}

// Remove a trusted contact
export async function removeTrustedContact(
  id: string,
  explicitUserId?: string
): Promise<TrustedContact[]> {
  const userId = resolveUserId(explicitUserId);
  const current = getTrustedContacts(userId);
  let updated = current.filter((c) => c.id !== id);

  if (updated.length > 0 && !updated.some((c) => c.isPrimary)) {
    updated[0] = { ...updated[0], isPrimary: true };
  }

  const res = await saveTrustedContacts(updated, userId);
  return res.contacts;
}

// Set a contact as primary
export async function setPrimaryContact(
  id: string,
  explicitUserId?: string
): Promise<TrustedContact[]> {
  const userId = resolveUserId(explicitUserId);
  const current = getTrustedContacts(userId);
  const updated = current.map((c) => ({
    ...c,
    isPrimary: c.id === id,
  }));
  const res = await saveTrustedContacts(updated, userId);
  return res.contacts;
}

// Theme management (Light / Dark)
export type ThemeMode = "light" | "dark";

export function getSavedTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeMode;
    if (saved === "dark" || saved === "light") return saved;
    if (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      return "dark";
    }
  } catch {
    // fallback
  }
  return "light";
}

export function applyTheme(theme: ThemeMode) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    document.documentElement.setAttribute("data-theme", theme);
  } catch {
    // ignore
  }
}

// Subscribe to contacts updates for a specific (or current) user
export function subscribeToContacts(
  callback: (contacts: TrustedContact[]) => void,
  explicitUserId?: string
): () => void {
  if (typeof window === "undefined") return () => {};
  const targetUserId = resolveUserId(explicitUserId);
  const storageKey = getContactsStorageKey(targetUserId);
  const channel = getChannel();

  const handleMessage = (event: MessageEvent) => {
    if (
      event.data?.type === "CONTACTS_UPDATED" &&
      event.data?.userId === targetUserId
    ) {
      callback(event.data.payload);
    }
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === storageKey && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue);
        callback(parsed);
      } catch {
        // ignore
      }
    }
  };

  channel?.addEventListener("message", handleMessage);
  window.addEventListener("storage", handleStorage);

  return () => {
    channel?.removeEventListener("message", handleMessage);
    window.removeEventListener("storage", handleStorage);
  };
}
