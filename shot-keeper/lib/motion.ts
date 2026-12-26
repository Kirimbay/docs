/**
 * Directional blur check from SnapGrade (Bibyutatsu/SnapGrade, MIT).
 * FFT anisotropy above 0.45 means the blur runs one way, which is shutter smear
 * rather than a soft focus.
 */

import { grayscale } from "./pixels";

export const MOTION_ANISOTROPY = 0.45;

export function motionAnisotropy(width: number, height: number, data: Uint8ClampedArray): number {
  const size = 64;
  if (width < 32 || height < 32) return 0;
  const source = grayscale(width, height, data);
  const gray = new Float64Array(size * size);
  let mean = 0;
  for (let y = 0; y < size; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / size));
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / size));
      const value = source[sy * width + sx] ?? 0;
      gray[y * size + x] = value;
      mean += value;
    }
  }
  mean /= gray.length;
  const hann = new Float64Array(size);
  for (let i = 0; i < size; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  const real = new Float64Array(size * size);
  const imag = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      real[y * size + x] = ((gray[y * size + x] ?? 0) - mean) * (hann[y] ?? 0) * (hann[x] ?? 0);
    }
  }
  fft2(real, imag, size);

  const bins = new Float64Array(18);
  const inner = Math.max(8, size / 16);
  const outer = size / 2;
  const half = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dy = y < half ? y : y - size;
      const dx = x < half ? x : x - size;
      const radius = Math.hypot(dy, dx);
      if (radius <= inner || radius >= outer) continue;
      let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angle < 0) angle += 180;
      const bin = Math.min(17, Math.floor(angle / 10));
      const mag = Math.hypot(real[y * size + x] ?? 0, imag[y * size + x] ?? 0);
      bins[bin] = (bins[bin] ?? 0) + mag;
    }
  }
  let total = 0;
  let peak = 0;
  for (const energy of bins) {
    total += energy;
    if (energy > peak) peak = energy;
  }
  if (total === 0) return 0;
  const meanBin = 1 / bins.length;
  const peakShare = peak / total;
  return Math.max(0, Math.min(1, (peakShare - meanBin) / (peakShare + 1e-6)));
}

function fft2(real: Float64Array, imag: Float64Array, n: number): void {
  const rowR = new Float64Array(n);
  const rowI = new Float64Array(n);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      rowR[x] = real[y * n + x] ?? 0;
      rowI[x] = imag[y * n + x] ?? 0;
    }
    fft(rowR, rowI);
    for (let x = 0; x < n; x += 1) {
      real[y * n + x] = rowR[x] ?? 0;
      imag[y * n + x] = rowI[x] ?? 0;
    }
  }
  const colR = new Float64Array(n);
  const colI = new Float64Array(n);
  for (let x = 0; x < n; x += 1) {
    for (let y = 0; y < n; y += 1) {
      colR[y] = real[y * n + x] ?? 0;
      colI[y] = imag[y * n + x] ?? 0;
    }
    fft(colR, colI);
    for (let y = 0; y < n; y += 1) {
      real[y * n + x] = colR[y] ?? 0;
      imag[y * n + x] = colI[y] ?? 0;
    }
  }
}

function fft(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i] ?? 0;
      real[i] = real[j] ?? 0;
      real[j] = tr;
      const ti = imag[i] ?? 0;
      imag[i] = imag[j] ?? 0;
      imag[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wlenR = Math.cos(angle);
    const wlenI = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < len / 2; j += 1) {
        const even = i + j;
        const odd = i + j + len / 2;
        const or = real[odd] ?? 0;
        const oi = imag[odd] ?? 0;
        const vr = or * wr - oi * wi;
        const vi = or * wi + oi * wr;
        const ur = real[even] ?? 0;
        const ui = imag[even] ?? 0;
        real[even] = ur + vr;
        imag[even] = ui + vi;
        real[odd] = ur - vr;
        imag[odd] = ui - vi;
        const nextR = wr * wlenR - wi * wlenI;
        wi = wr * wlenI + wi * wlenR;
        wr = nextR;
      }
    }
  }
}
