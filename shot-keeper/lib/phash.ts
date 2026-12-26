/**
 * 64-bit perceptual hash, the same construction PhotoCull uses through
 * imagehash.phash: grayscale 32×32, DCT, top-left 8×8 against the median.
 * Scenes split when the Hamming distance between neighbours is above 18.
 */

const SIZE = 32;
const HASH = 8;

export function perceptualHash(width: number, height: number, data: Uint8ClampedArray): string {
  const gray = sampleGray(width, height, data, SIZE);
  const dct = dct2(gray, SIZE);
  const low: number[] = [];
  for (let y = 0; y < HASH; y += 1) {
    for (let x = 0; x < HASH; x += 1) low.push(dct[y * SIZE + x] ?? 0);
  }
  const ranked = [...low].sort((a, b) => a - b);
  const median = ((ranked[31] ?? 0) + (ranked[32] ?? 0)) / 2;
  let bits = 0n;
  for (const value of low) {
    bits = (bits << 1n) | (value > median ? 1n : 0n);
  }
  return bits.toString(16).padStart(16, "0");
}

export function hamming(a: string, b: string): number {
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (diff > 0n) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

function sampleGray(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  size: number,
): Float64Array {
  const gray = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const y0 = Math.floor((y * height) / size);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / size));
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor((x * width) / size);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / size));
      let sum = 0;
      let count = 0;
      for (let py = y0; py < y1 && py < height; py += 1) {
        for (let px = x0; px < x1 && px < width; px += 1) {
          const index = (py * width + px) * 4;
          sum += 0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0);
          count += 1;
        }
      }
      gray[y * size + x] = count ? sum / count : 0;
    }
  }
  return gray;
}

function dct2(pixels: Float64Array, n: number): Float64Array {
  const rows = new Float64Array(n * n);
  const out = new Float64Array(n * n);
  for (let y = 0; y < n; y += 1) {
    for (let u = 0; u < n; u += 1) {
      let sum = 0;
      for (let x = 0; x < n; x += 1) {
        sum += (pixels[y * n + x] ?? 0) * Math.cos((Math.PI / n) * (x + 0.5) * u);
      }
      rows[y * n + u] = sum;
    }
  }
  for (let x = 0; x < n; x += 1) {
    for (let v = 0; v < n; v += 1) {
      let sum = 0;
      for (let y = 0; y < n; y += 1) {
        sum += (rows[y * n + x] ?? 0) * Math.cos((Math.PI / n) * (y + 0.5) * v);
      }
      out[v * n + x] = sum;
    }
  }
  return out;
}
