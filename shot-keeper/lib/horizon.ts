export type Horizon = {
  /** Clockwise degrees to rotate the photo so a detected horizon sits level. */
  rotateDeg: number;
  confidence: number;
};

const MIN_APPLY = 0.4;
const MAX_APPLY = 4.5;
const MIN_CONFIDENCE = 0.55;

/** Only a small, confident tilt is corrected. A dutch angle and a forest stay as shot. */
export function horizonToApply(horizon: Horizon): number {
  if (horizon.confidence < MIN_CONFIDENCE) return 0;
  const tilt = Math.abs(horizon.rotateDeg);
  if (tilt < MIN_APPLY || tilt > MAX_APPLY) return 0;
  return horizon.rotateDeg;
}

/**
 * Fits the strongest row-to-row edge in each column.
 * A stair-stepped horizon still yields the line's real slope.
 * Positive rotation turns the image clockwise.
 */
export function detectHorizon(
  width: number,
  height: number,
  data: Uint8ClampedArray,
): Horizon {
  if (width < 24 || height < 24) return { rotateDeg: 0, confidence: 0 };

  const gray = new Float32Array(width * height);
  for (let pixel = 0, index = 0; pixel < gray.length; pixel += 1, index += 4) {
    gray[pixel] = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
  }

  const xs: number[] = [];
  const ys: number[] = [];
  const weights: number[] = [];
  let positive = 0;
  let negative = 0;
  const step = width > 900 ? 2 : 1;

  for (let x = 1; x < width - 1; x += step) {
    let best = 0;
    let bestY = -1;
    let bestSign = 0;
    for (let y = 2; y < height - 2; y += 1) {
      const here = y * width + x;
      const gy = gray[here + width] - gray[here - width];
      const magnitude = Math.abs(gy);
      if (magnitude > best) {
        best = magnitude;
        bestY = y;
        bestSign = Math.sign(gy);
      }
    }
    if (best < 16 || bestY < 0) continue;
    xs.push(x);
    ys.push(bestY);
    weights.push(best);
    if (bestSign > 0) positive += best;
    else if (bestSign < 0) negative += best;
  }

  if (xs.length < 8) return { rotateDeg: 0, confidence: 0 };

  let weightSum = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const weight = weights[i];
    weightSum += weight;
    sumX += weight * xs[i];
    sumY += weight * ys[i];
    sumXX += weight * xs[i] * xs[i];
    sumXY += weight * xs[i] * ys[i];
  }
  const denom = weightSum * sumXX - sumX * sumX;
  if (weightSum <= 0 || Math.abs(denom) < 1e-3) return { rotateDeg: 0, confidence: 0 };

  const slope = (weightSum * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / weightSum;
  let residual = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const error = ys[i] - (intercept + slope * xs[i]);
    residual += weights[i] * error * error;
  }
  const rms = Math.sqrt(residual / weightSum);
  const coverage = (xs.length * step) / width;
  const agreement = Math.max(positive, negative) / (positive + negative || 1);
  const straight = clamp01((0.06 * height - rms) / (0.04 * height));
  const confidence =
    straight * clamp01((coverage - 0.5) / 0.35) * clamp01((agreement - 0.8) / 0.15);

  return {
    rotateDeg: (-Math.atan(slope) * 180) / Math.PI,
    confidence,
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
