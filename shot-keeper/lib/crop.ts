/** Largest upright rectangle that stays inside a rotated photo, so the corners stay filled. */
export function cropAfterRotation(
  width: number,
  height: number,
  radians: number,
): { width: number; height: number } {
  const abs = Math.abs(radians) % (Math.PI / 2);
  const sin = Math.sin(abs);
  const cos = Math.cos(abs);
  if (sin < 1e-8) return { width, height };

  const widthLonger = width >= height;
  const sideLong = widthLonger ? width : height;
  const sideShort = widthLonger ? height : width;

  if (sideShort <= 2 * sin * cos * sideLong || Math.abs(sin - cos) < 1e-10) {
    const half = 0.5 * sideShort;
    if (widthLonger) return { width: half / sin, height: half / cos };
    return { width: half / cos, height: half / sin };
  }

  const cos2 = cos * cos - sin * sin;
  return {
    width: (width * cos - height * sin) / cos2,
    height: (height * cos - width * sin) / cos2,
  };
}

export function boundingBox(
  width: number,
  height: number,
  radians: number,
): { width: number; height: number } {
  const sin = Math.abs(Math.sin(radians));
  const cos = Math.abs(Math.cos(radians));
  return {
    width: width * cos + height * sin,
    height: width * sin + height * cos,
  };
}
