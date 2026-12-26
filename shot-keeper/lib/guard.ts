export type Eyes = "open" | "closed" | "uncertain" | "no_face";
export type Subject = "sharp" | "soft" | "smeared" | "uncertain";

export type FrameNote = {
  index: number;
  eyes: Eyes;
  subject: Subject;
  sameAs: number | null;
  reason: string;
  keep: boolean;
};

export type Selection = {
  summary: string;
  frames: FrameNote[];
  picks: number[];
  adjusted: boolean;
  notice: string;
};

const EYES = new Set<Eyes>(["open", "closed", "uncertain", "no_face"]);
const SUBJECTS = new Set<Subject>(["sharp", "soft", "smeared", "uncertain"]);

const EYE_RANK: Record<Eyes, number> = { open: 0, uncertain: 1, closed: 2, no_face: 3 };
const SUBJECT_RANK: Record<Subject, number> = { sharp: 0, uncertain: 1, soft: 2, smeared: 3 };

/** Open eyes win first. Without an open pair, a sharp blink beats an unverified smear. */
function rankKey(note: FrameNote): [number, number, number] {
  if (note.eyes === "open") return [0, SUBJECT_RANK[note.subject], 0];
  return [1, SUBJECT_RANK[note.subject], EYE_RANK[note.eyes]];
}

function betterTier(a: FrameNote, b: FrameNote): number {
  const [a0, a1, a2] = rankKey(a);
  const [b0, b1, b2] = rankKey(b);
  return a0 - b0 || a1 - b1 || a2 - b2;
}

/** One frame per moment, then the best tier the model can actually support. Sharpness is not a tie-break. */
export function preferKeepers(
  notes: FrameNote[],
  requested: number[],
): { picks: number[]; adjusted: boolean; notice: string } {
  const byIndex = new Map(notes.map((note) => [note.index, note]));
  const parent = new Map<number, number>();
  const find = (index: number): number => {
    const current = parent.get(index) ?? index;
    if (current === index) return index;
    const root = find(current);
    parent.set(index, root);
    return root;
  };
  const unite = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent.set(a, b);
  };
  for (const note of notes) parent.set(note.index, note.index);
  for (const note of notes) {
    if (note.sameAs != null && parent.has(note.sameAs)) unite(note.index, note.sameAs);
  }

  const people = notes.filter((note) => note.eyes !== "no_face");
  const personFree = people.length === 0;
  const pool = personFree ? notes : people;
  if (pool.length === 0) return { picks: [], adjusted: requested.length > 0, notice: "" };

  const best = pool.reduce((winner, note) => (betterTier(note, winner) < 0 ? note : winner));
  const [bestOpen, bestSubject] = rankKey(best);
  const top = pool.filter((note) => {
    const [open, subject, eye] = rankKey(note);
    const [wantOpen, wantSubject, wantEye] = rankKey(best);
    return open === wantOpen && subject === wantSubject && eye === wantEye;
  });

  const seenMoment = new Set<number>();
  const representatives: FrameNote[] = [];
  const pickAt = new Map(requested.map((index, order) => [index, order]));
  const ordered = [...top].sort((a, b) => {
    const ao = pickAt.get(a.index) ?? 999;
    const bo = pickAt.get(b.index) ?? 999;
    return ao - bo || a.index - b.index;
  });
  for (const note of ordered) {
    const moment = find(note.index);
    if (seenMoment.has(moment)) continue;
    seenMoment.add(moment);
    representatives.push(note);
  }

  const tierCap = (bestOpen === 0 && bestSubject === 0) || (personFree && bestSubject === 0) ? 2 : 1;
  const asked = requested.length > 0 ? Math.min(requested.length, 2) : 1;
  const cap = Math.min(asked, tierCap);
  const origin = requested.find((index) => byIndex.has(index)) ?? representatives[0]?.index ?? 0;
  const named = new Set(requested);
  const picks = [...representatives]
    .sort((a, b) => {
      const ao = named.has(a.index) ? (pickAt.get(a.index) ?? 999) : 999;
      const bo = named.has(b.index) ? (pickAt.get(b.index) ?? 999) : 999;
      return ao - bo || Math.abs(a.index - origin) - Math.abs(b.index - origin) || a.index - b.index;
    })
    .slice(0, cap)
    .map((note) => note.index);

  const adjusted = picks.join(",") !== requested.slice(0, picks.length).join(",") || picks.length !== requested.length;
  const dropped = requested.filter((index) => !picks.includes(index)).map((index) => byIndex.get(index));
  const bits: string[] = [];
  if (dropped.some((note) => note?.eyes === "closed")) bits.push("Кадр с закрытыми глазами заменён.");
  if (dropped.some((note) => note?.subject === "smeared" || note?.subject === "soft")) {
    bits.push("Смазанный или нерезкий кадр заменён.");
  }
  if (requested.length > picks.length && bits.length === 0) bits.push("Повтор одного момента убран.");
  return { picks, adjusted, notice: bits.join(" ") };
}

export function normalizeSelection(raw: unknown, count: number, _sharpness: number[]): Selection {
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
    const subjectRaw = typeof frame.subject === "string" ? frame.subject.toLowerCase() : "";
    const sameRaw = frame.same_as;
    notes.push({
      index,
      eyes: EYES.has(eyesRaw as Eyes) ? (eyesRaw as Eyes) : "uncertain",
      subject: SUBJECTS.has(subjectRaw as Subject) ? (subjectRaw as Subject) : "uncertain",
      sameAs:
        typeof sameRaw === "number" &&
        Number.isInteger(sameRaw) &&
        sameRaw >= 0 &&
        sameRaw < count &&
        sameRaw !== index
          ? sameRaw
          : null,
      reason:
        typeof frame.reason === "string" && frame.reason.trim()
          ? frame.reason.trim().slice(0, 180)
          : "Без комментария",
      keep: false,
    });
  }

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

  const preferred = preferKeepers(notes, requested);
  const picks =
    preferred.picks.length > 0
      ? preferred.picks
      : requested.length > 0
        ? requested.slice(0, 2)
        : [0].filter((index) => index < count);

  for (let index = 0; index < count; index += 1) {
    if (!seen.has(index)) {
      notes.push({
        index,
        eyes: "uncertain",
        subject: "uncertain",
        sameAs: null,
        reason: "Этот кадр модель не подписала",
        keep: false,
      });
    }
  }
  notes.sort((a, b) => a.index - b.index);

  const chosen = new Set(picks);
  for (const note of notes) note.keep = chosen.has(note.index);

  const summary =
    typeof record.summary === "string" && record.summary.trim()
      ? record.summary.trim().slice(0, 240)
      : "Оставлены резкие кадры с открытыми глазами и без смаза.";

  return { summary, frames: notes, picks, adjusted: preferred.adjusted, notice: preferred.notice };
}
