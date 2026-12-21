export type TimedFrame = {
  index: number;
  takenAt: number | null;
};

/** One request to the model. Longer bursts are cut into parts automatically. */
export const SERIES_LIMIT = 15;

/** Frames farther apart than the gap start a new burst. Undated frames stay with their neighbors. */
export function groupSeries(frames: TimedFrame[], gapMs = 4000): number[][] {
  const ordered = frames.map((frame, order) => ({ ...frame, order }));
  ordered.sort((a, b) => {
    if (a.takenAt == null && b.takenAt == null) return a.order - b.order;
    if (a.takenAt == null) return 1;
    if (b.takenAt == null) return -1;
    if (a.takenAt !== b.takenAt) return a.takenAt - b.takenAt;
    return a.order - b.order;
  });

  const groups: number[][] = [];
  let previousAt: number | null = null;
  for (const frame of ordered) {
    const split =
      groups.length > 0 &&
      previousAt != null &&
      frame.takenAt != null &&
      frame.takenAt - previousAt > gapMs;
    if (groups.length === 0 || split) groups.push([frame.index]);
    else groups[groups.length - 1].push(frame.index);
    if (frame.takenAt != null) previousAt = frame.takenAt;
  }
  return groups;
}

export function chunkSeries(groups: number[][], limit = SERIES_LIMIT): number[][] {
  const chunks: number[][] = [];
  for (const group of groups) {
    for (let start = 0; start < group.length; start += limit) {
      chunks.push(group.slice(start, start + limit));
    }
  }
  return chunks;
}
