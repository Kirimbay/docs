/**
 * Focus score from PhotoCull (ossger/PhotoCull, MIT).
 * Laplacian variance on the centre 80% crop, mapped to 0–10 on a log scale.
 */

import { grayscale } from "./pixels";

const CROP = 0.8;

export function focusScore(width: number, height: number, data: Uint8ClampedArray): number {
  if (width < 16 || height < 16) return 0;
  const cropW = Math.max(3, Math.floor(width * CROP));
  const cropH = Math.max(3, Math.floor(height * CROP));
  const x0 = Math.floor((width - cropW) / 2);
  const y0 = Math.floor((height - cropH) / 2);
  const gray = grayscale(width, height, data);
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  for (let y = y0 + 1; y < y0 + cropH - 1; y += 1) {
    for (let x = x0 + 1; x < x0 + cropW - 1; x += 1) {
      const index = y * width + x;
      const lap =
        4 * (gray[index] ?? 0) -
        (gray[index - 1] ?? 0) -
        (gray[index + 1] ?? 0) -
        (gray[index - width] ?? 0) -
        (gray[index + width] ?? 0);
      sum += lap;
      sumSquares += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  const variance = sumSquares / count - mean * mean;
  return normalise(variance);
}

function normalise(variance: number): number {
  if (variance <= 0) return 0;
  const score = (10 * (Math.log10(variance) - 1)) / 2.7;
  return Math.max(0, Math.min(10, score));
}
