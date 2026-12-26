/** Keep the sharpest frame, plus a second only when it is close. */
export function localPicks(sharpness: number[]): number[] {
  const ranked = sharpness
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.length === 0) return [];
  if (ranked.length === 1) return [ranked[0].index];
  const best = ranked[0];
  const next = ranked[1];
  if (best.score <= 0 || next.score >= best.score * 0.72) return [best.index, next.index];
  return [best.index];
}
