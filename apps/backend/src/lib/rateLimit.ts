const hits = new Map<string, number[]>();

export function allow(key: string, limit = 10, windowMs = 60_000): boolean {
  if (hits.size > 10_000) hits.clear();
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}
