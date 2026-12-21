export type TimedFrame = {
  index: number;
  takenAt: number | null;
};

/** One request to the model. Longer bursts are cut into parts automatically. */
export const SERIES_LIMIT = 15;

/** Dated frames form bursts by capture time. Frames without a time stay in their own series. */
export function groupSeries(frames: TimedFrame[], gapMs = 4000): number[][] {
  const dated = frames
    .filter((frame) => frame.takenAt != null)
    .map((frame, order) => ({ ...frame, order }))
    .sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0) || a.order - b.order);
  const undated = frames.filter((frame) => frame.takenAt == null);

  const groups: number[][] = [];
  let previousAt: number | null = null;
  for (const frame of dated) {
    const takenAt = frame.takenAt ?? 0;
    const split = previousAt != null && takenAt - previousAt > gapMs;
    if (groups.length === 0 || split) groups.push([frame.index]);
    else groups[groups.length - 1].push(frame.index);
    previousAt = takenAt;
  }
  if (undated.length > 0) groups.push(undated.map((frame) => frame.index));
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
