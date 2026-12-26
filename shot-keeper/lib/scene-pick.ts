/**
 * Pick one or two frames from a scene.
 * Eyes follow PhotoCull: eyes-open is 1 − max(eyeBlinkLeft, eyeBlinkRight),
 * stored 0–10, and the frame score is the worst face. A half blink (5) counts
 * as closed. Sharpness is the PhotoCull focus score. Smear is SnapGrade's
 * motion anisotropy.
 */

import type { Eyes, Subject } from "./guard";

export const EYES_OPEN_MIN = 5;

export type SceneScore = {
  focus: number;
  eyesOpen: number | null;
  faces: number;
  /** FFT anisotropy on the subject. A face crop is directional even when sharp, so smear is judged against the scene. */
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
  if (score.faces === 0) return "no_face";
  if (score.eyesOpen == null) return "uncertain";
  return score.eyesOpen < EYES_OPEN_MIN ? "closed" : "open";
}

export function subjectOf(score: SceneScore, bestFocus: number, keeperAniso: number): Subject {
  if (score.aniso >= 0.72 && score.aniso >= keeperAniso + 0.08) return "smeared";
  if (bestFocus - score.focus >= 1.5 && score.focus < 6) return "soft";
  return "sharp";
}

export function pickScene(scores: SceneScore[]): { picks: number[]; notes: SceneNote[] } {
  const bestFocus = scores.reduce((best, score) => Math.max(best, score.focus), 0);
  const keeper = scores.reduce((best, score) => (score.focus > best.focus ? score : best), scores[0] ?? { focus: 0, aniso: 0, eyesOpen: null, faces: 0, scored: false });
  const notes = scores.map((score) => {
    const eyes = eyesOf(score);
    const subject = subjectOf(score, bestFocus, keeper.aniso);
    return { eyes, subject, reason: reasonFor(eyes, subject) };
  });
  if (scores.length === 0) return { picks: [], notes };

  const usable = scores
    .map((score, index) => ({ score, index, eyes: notes[index]?.eyes, subject: notes[index]?.subject }))
    .filter((row) => row.eyes !== "closed" && row.subject !== "smeared" && row.subject !== "soft");
  const pool = usable.length > 0 ? usable : scores.map((score, index) => ({ score, index }));
  const ranked = [...pool].sort((a, b) => b.score.focus - a.score.focus || a.index - b.index);
  const best = ranked[0];
  if (!best) return { picks: [], notes };
  const picks = [best.index];
  const second = ranked[1];
  if (second && best.score.focus > 0 && second.score.focus >= best.score.focus - 1) {
    picks.push(second.index);
  }
  picks.sort((a, b) => a - b);
  return { picks, notes };
}

function reasonFor(eyes: Eyes, subject: Subject): string {
  if (eyes === "closed") return "Глаза главного героя закрыты.";
  if (subject === "smeared") return "Смаз от выдержки на герое.";
  if (subject === "soft") return "Герой мягче, чем в соседних кадрах.";
  if (eyes === "no_face") return "Лица нет, кадр резкий.";
  if (eyes === "uncertain") return "Глаза на этом кадре не разобрались.";
  return "Глаза открыты, кадр резкий.";
}
