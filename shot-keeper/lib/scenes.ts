/**
 * Scene grouping from PhotoCull (ossger/PhotoCull, MIT).
 * Time gap is adaptive: 4× the median gap, clamped to 3–60 seconds.
 * Inside a time cluster, a perceptual-hash jump above 18 starts a new scene.
 * Frames without a capture time stay in filename order and split on the hash.
 */

import { hamming } from "./phash";

export const PHASH_SPLIT = 18;
const DEFAULT_GAP_S = 8;
const MIN_GAP_S = 3;
const MAX_GAP_S = 60;

export type SceneFrame = {
  index: number;
  takenAt: number | null;
  phash: string | null;
  name: string;
};

export function adaptiveGapSeconds(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  const deltas: number[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    deltas.push(((sorted[index] ?? 0) - (sorted[index - 1] ?? 0)) / 1000);
  }
  if (deltas.length === 0) return DEFAULT_GAP_S;
  deltas.sort((a, b) => a - b);
  const mid = Math.floor(deltas.length / 2);
  const median =
    deltas.length % 2 === 1 ? (deltas[mid] ?? 0) : ((deltas[mid - 1] ?? 0) + (deltas[mid] ?? 0)) / 2;
  return Math.max(MIN_GAP_S, Math.min(MAX_GAP_S, median * 4));
}

export function groupScenes(frames: SceneFrame[]): number[][] {
  const rows = [...frames].sort((a, b) => {
    if (a.takenAt == null && b.takenAt == null) {
      return a.name.localeCompare(b.name, "ru", { numeric: true }) || a.index - b.index;
    }
    if (a.takenAt == null) return 1;
    if (b.takenAt == null) return -1;
    return a.takenAt - b.takenAt || a.index - b.index;
  });
  const gap = adaptiveGapSeconds(rows.flatMap((row) => (row.takenAt == null ? [] : [row.takenAt])));
  const scenes: number[][] = [];
  let previous: SceneFrame | null = null;
  for (const row of rows) {
    let split = scenes.length === 0;
    if (previous) {
      if (previous.takenAt != null && row.takenAt != null) {
        split = (row.takenAt - previous.takenAt) / 1000 > gap;
      } else if ((previous.takenAt == null) !== (row.takenAt == null)) {
        split = true;
      }
      if (!split && (!previous.phash || !row.phash || hamming(previous.phash, row.phash) > PHASH_SPLIT)) {
        split = true;
      }
    }
    if (split) scenes.push([row.index]);
    else scenes[scenes.length - 1]?.push(row.index);
    previous = row;
  }
  return scenes;
}
