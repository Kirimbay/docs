/**
 * Pick one or two frames from a scene.
 * Eyes follow PhotoCull: eyes-open is 1 − max(eyeBlinkLeft, eyeBlinkRight),
 * stored 0–10, and the frame score is the worst face. A half blink (5) counts
 * as closed. Sharpness is the PhotoCull focus score. Smear is SnapGrade's
 * motion anisotropy, measured on the same full frame for every shot.
 */

import type { Eyes, Subject } from "./guard";

export const EYES_OPEN_MIN = 5;

export type SceneScore = {
  focus: number;
  eyesOpen: number | null;
  faces: number;
  detected: number;
  /** FFT anisotropy of the full scoring frame. */
  aniso: number;
  scored: boolean;
};

export type SceneNote = {
  eyes: Eyes;
  subject: Subject;
  reason: string;
};

export function eyesOf(score: SceneScore): Eyes {
  if (!score.scored) return "uncertain";
  if (score.faces === 0 && score.detected === 0) return "no_face";
  if (score.eyesOpen != null && score.eyesOpen < EYES_OPEN_MIN) return "closed";
  if (score.detected > score.faces || score.eyesOpen == null) return "uncertain";
  return "open";
}

export function subjectOf(score: SceneScore, bestFocus: number, floorAniso: number): Subject {
  if (score.aniso >= 0.72 && score.aniso >= floorAniso + 0.08) return "smeared";
  if (bestFocus - score.focus >= 1.5 && score.focus < 6) return "soft";
  return "sharp";
}

export function pickScene(scores: SceneScore[]): { picks: number[]; notes: SceneNote[] } {
  const bestFocus = scores.reduce((best, score) => Math.max(best, score.focus), 0);
  const floorAniso = scores.reduce((best, score) => Math.min(best, score.aniso), 1);
  const notes = scores.map((score) => {
    const eyes = eyesOf(score);
    const subject = subjectOf(score, bestFocus, floorAniso);
    return { eyes, subject, reason: reasonFor(eyes, subject) };
  });
  if (scores.length === 0) return { picks: [], notes };

  const rows = scores.map((score, index) => ({
    score,
    index,
    eyes: notes[index]?.eyes ?? "uncertain",
    subject: notes[index]?.subject ?? "uncertain",
  }));
  const personScene = rows.some(
    (row) => row.eyes === "open" || row.eyes === "closed" || (row.eyes === "uncertain" && row.score.scored),
  );
  const clean = rows.filter((row) => {
    if (row.subject === "smeared" || row.subject === "soft") return false;
    if (personScene) return row.eyes === "open";
    return row.eyes !== "closed";
  });

  if (clean.length > 0) {
    const ranked = [...clean].sort((a, b) => b.score.focus - a.score.focus || a.index - b.index);
    const best = ranked[0];
    if (!best) return { picks: [], notes };
    const picks = [best.index];
    const second = ranked[1];
    if (second && best.score.focus > 0 && second.score.focus >= best.score.focus - 1) picks.push(second.index);
    picks.sort((a, b) => a - b);
    return { picks, notes };
  }

  const ranked = [...rows].sort((a, b) => tier(a) - tier(b) || b.score.focus - a.score.focus || a.index - b.index);
  const best = ranked[0];
  return { picks: best ? [best.index] : [], notes };
}

/** Frames the technical pass still allows the model to compare. One fallback frame if none are clean. */
export function sceneCandidates(scores: SceneScore[]): { indexes: number[]; notes: SceneNote[] } {
  const picked = pickScene(scores);
  const bestFocus = scores.reduce((best, score) => Math.max(best, score.focus), 0);
  const floorAniso = scores.reduce((best, score) => Math.min(best, score.aniso), 1);
  const rows = scores.map((score, index) => ({
    score,
    index,
    eyes: picked.notes[index]?.eyes ?? "uncertain",
    subject: subjectOf(score, bestFocus, floorAniso),
  }));
  const personScene = rows.some(
    (row) => row.eyes === "open" || row.eyes === "closed" || (row.eyes === "uncertain" && row.score.scored),
  );
  const clean = rows.filter((row) => {
    if (row.subject === "smeared" || row.subject === "soft") return false;
    if (personScene) return row.eyes === "open";
    return row.eyes !== "closed";
  });
  if (clean.length === 0) return { indexes: picked.picks, notes: picked.notes };
  const indexes = [...clean]
    .sort((a, b) => b.score.focus - a.score.focus || a.index - b.index)
    .slice(0, 15)
    .map((row) => row.index)
    .sort((a, b) => a - b);
  return { indexes, notes: picked.notes };
}

function tier(row: { eyes: Eyes; subject: Subject }): number {
  const eye = row.eyes === "open" ? 0 : row.eyes === "uncertain" ? 1 : row.eyes === "closed" ? 2 : 3;
  const subject = row.subject === "sharp" ? 0 : row.subject === "uncertain" ? 1 : row.subject === "soft" ? 2 : 3;
  return eye * 10 + subject;
}

function reasonFor(eyes: Eyes, subject: Subject): string {
  if (eyes === "closed") return "Глаза главного героя закрыты.";
  if (subject === "smeared") return "Смаз от выдержки на герое.";
  if (subject === "soft") return "Герой мягче, чем в соседних кадрах.";
  if (eyes === "no_face") return "Лица нет, кадр резкий.";
  if (eyes === "uncertain") return "Глаза на этом кадре не разобрались.";
  return "Глаза открыты, кадр резкий.";
}
