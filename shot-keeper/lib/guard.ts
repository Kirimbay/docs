import { localPicks } from "./local-rank";

export type Eyes = "open" | "closed" | "uncertain" | "no_face";

export type FrameNote = {
  index: number;
  eyes: Eyes;
  reason: string;
  keep: boolean;
};

export type Selection = {
  summary: string;
  frames: FrameNote[];
  picks: number[];
  adjusted: boolean;
};

const EYES = new Set<Eyes>(["open", "closed", "uncertain", "no_face"]);

export function preferOpenEyes(
  notes: { index: number; eyes: Eyes }[],
  sharpness: number[],
  picks: number[],
): { picks: number[]; adjusted: boolean } {
  const wanted = Math.min(2, Math.max(1, picks.length || 1));
  const eyes = new Map(notes.map((note) => [note.index, note.eyes]));
  const open = notes
    .filter((note) => note.eyes === "open")
    .map((note) => note.index)
    .sort((a, b) => (sharpness[b] ?? 0) - (sharpness[a] ?? 0) || a - b);

  if (open.length === 0) {
    const kept = picks.filter((index) => eyes.has(index)).slice(0, 2);
    if (kept.length > 0) return { picks: kept, adjusted: false };
    const fallback = localPicks(sharpness).slice(0, wanted);
    return { picks: fallback, adjusted: picks.join(",") !== fallback.join(",") };
  }

  const kept = picks.filter((index) => eyes.get(index) !== "closed");
  for (const index of open) {
    if (kept.length >= wanted) break;
    if (!kept.includes(index)) kept.push(index);
  }
  const next = kept.slice(0, wanted);
  const adjusted = next.join(",") !== picks.slice(0, wanted).join(",");
  return { picks: next, adjusted };
}

export function normalizeSelection(
  raw: unknown,
  count: number,
  sharpness: number[],
): Selection {
  const notes: FrameNote[] = [];
  const seen = new Set<number>();
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const incoming = Array.isArray(record.frames) ? record.frames : [];

  for (const item of incoming) {
    if (!item || typeof item !== "object") continue;
    const frame = item as Record<string, unknown>;
    const index = frame.index;
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= count ||
      seen.has(index)
    ) {
      continue;
    }
    seen.add(index);
    const eyesRaw = typeof frame.eyes === "string" ? frame.eyes.toLowerCase() : "";
    const eyes = EYES.has(eyesRaw as Eyes) ? (eyesRaw as Eyes) : "uncertain";
    const reason =
      typeof frame.reason === "string" && frame.reason.trim()
        ? frame.reason.trim().slice(0, 180)
        : "Без комментария";
    notes.push({ index, eyes, reason, keep: false });
  }

  for (let index = 0; index < count; index += 1) {
    if (!seen.has(index)) {
      notes.push({
        index,
        eyes: "uncertain",
        reason: "Этот кадр модель не подписала",
        keep: false,
      });
    }
  }
  notes.sort((a, b) => a.index - b.index);

  const requested: number[] = [];
  if (Array.isArray(record.picks)) {
    for (const pick of record.picks) {
      if (
        typeof pick === "number" &&
        Number.isInteger(pick) &&
        pick >= 0 &&
        pick < count &&
        !requested.includes(pick)
      ) {
        requested.push(pick);
      }
    }
  }

  const preferred = preferOpenEyes(notes, sharpness, requested);
  const picks = preferred.picks.length > 0 ? preferred.picks : localPicks(sharpness).slice(0, 2);
  const chosen = new Set(picks);
  for (const note of notes) note.keep = chosen.has(note.index);

  const summary =
    typeof record.summary === "string" && record.summary.trim()
      ? record.summary.trim().slice(0, 240)
      : "Оставлены кадры, где лицо резче и глаза открыты.";

  return { summary, frames: notes, picks, adjusted: preferred.adjusted };
}
