/**
 * Normalizes mobile phone numbers so different formatting styles
 * (e.g. "+91 91234 56789", "+919123456789", "9123456789") resolve consistently.
 */
export function cleanDisplayPhone(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function normalizePhoneKey(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length === 13 && digits.startsWith("910")) {
    digits = `91${digits.slice(3)}`;
  }
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

export function phonesMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const normA = normalizePhoneKey(a);
  const normB = normalizePhoneKey(b);
  if (!normA || !normB) return false;
  return normA === normB;
}

export function formatE164(raw: string): string {
  const key = normalizePhoneKey(raw);
  return key ? `+${key}` : "";
}

/**
 * Validates mobile numbers:
 * - 10-digit Indian mobile numbers (starting 6-9), optional leading 0, or +91 followed by [6-9]XXXXXXXXX
 * - International E.164 numbers (+ followed by 10 to 15 digits, non-zero country code, not all identical digits)
 */
export function isValidPhone(raw: string): boolean {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length < 10 || digits.length > 15) {
    return false;
  }
  // Reject repeated single-digit dummy numbers like 0000000000 or 9999999999
  if (/^(\d)\1+$/.test(digits.slice(-10))) {
    return false;
  }
  // If 10-digit local or +91 India number, enforce valid mobile start digit (6-9)
  if (digits.length === 10) {
    return /^[6-9]\d{9}$/.test(digits);
  }
  if (digits.startsWith("91") && digits.length === 12) {
    return /^91[6-9]\d{9}$/.test(digits);
  }
  // International E.164 format
  return /^[1-9]\d{9,14}$/.test(digits);
}
