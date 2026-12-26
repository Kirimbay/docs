// Best-effort ceiling for one server process. A restart clears it.
const hits = new Map<string, number[]>();
const WINDOW_MS = 24 * 60 * 60 * 1000;
const LIMIT = 8000;

export function allowRequest(viewer: string, now = Date.now()): boolean {
  const recent = (hits.get(viewer) ?? []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= LIMIT) {
    hits.set(viewer, recent);
    return false;
  }
  recent.push(now);
  hits.set(viewer, recent);
  return true;
}

export function resetRate(): void {
  hits.clear();
}
