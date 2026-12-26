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
