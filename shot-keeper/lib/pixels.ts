/** Small, fixed grade. Strong enough to see, light enough to still look like the file. */
export const SATURATION = 1.1;
export const CONTRAST = 1.07;

function clamp8(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function gradePixel(r: number, g: number, b: number): [number, number, number] {
  let red = (r - 128) * CONTRAST + 128;
  let green = (g - 128) * CONTRAST + 128;
  let blue = (b - 128) * CONTRAST + 128;
  const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  red = luma + (red - luma) * SATURATION;
  green = luma + (green - luma) * SATURATION;
  blue = luma + (blue - luma) * SATURATION;
  return [clamp8(red), clamp8(green), clamp8(blue)];
}

export function sharpnessScore(
  width: number,
  height: number,
  data: Uint8ClampedArray,
): number {
  if (width < 3 || height < 3) return 0;
  const gray = grayscale(width, height, data);
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  const step = width * height > 200_000 ? 2 : 1;
  for (let y = 1; y < height - 1; y += step) {
    for (let x = 1; x < width - 1; x += step) {
      const index = y * width + x;
      const lap =
        4 * gray[index] -
        gray[index - 1] -
        gray[index + 1] -
        gray[index - width] -
        gray[index + width];
      sum += lap;
      sumSquares += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return sumSquares / count - mean * mean;
}

export function grayscale(
  width: number,
  height: number,
  data: Uint8ClampedArray,
): Float32Array {
  const gray = new Float32Array(width * height);
  for (let pixel = 0, index = 0; pixel < gray.length; pixel += 1, index += 4) {
    gray[pixel] = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
  }
  return gray;
}
