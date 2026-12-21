import { cropAfterRotation } from "../lib/crop";
import { detectHorizon, horizonToApply, type Horizon } from "../lib/horizon";
import { gradePixel, sharpnessScore } from "../lib/pixels";

export async function decodeFile(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return await createImageBitmap(file);
  }
}

export function measureBitmap(bitmap: ImageBitmap): {
  sharpness: number;
  horizon: Horizon;
  applyRotate: number;
} {
  const edge = 480;
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("canvas");
  context.drawImage(bitmap, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  const horizon = detectHorizon(width, height, pixels.data);
  return {
    sharpness: sharpnessScore(width, height, pixels.data),
    horizon,
    applyRotate: horizonToApply(horizon),
  };
}

export async function previewBlob(bitmap: ImageBitmap, maxEdge: number): Promise<Blob> {
  const canvas = drawFitted(bitmap, bitmap.width, bitmap.height, 0, false, maxEdge);
  return toBlob(canvas, "image/jpeg", 0.86);
}

/** Fifteen previews at this size stay under the 4 MB request cap, including base64. */
const MAX_MODEL_CHARS = 180_000;

export async function modelDataUrl(bitmap: ImageBitmap): Promise<string> {
  let edge = Math.min(1024, Math.max(bitmap.width, bitmap.height));
  let quality = 0.72;
  let url = "";
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const canvas = drawFitted(bitmap, bitmap.width, bitmap.height, 0, false, edge);
    url = await blobToDataUrl(await toBlob(canvas, "image/jpeg", quality));
    if (url.length <= MAX_MODEL_CHARS) return url;
    if (quality > 0.4) quality = Math.max(0.4, quality - 0.12);
    else edge = Math.round(edge * 0.7);
    if (edge < 240) break;
  }
  return url;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const stride = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += stride) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + stride));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

export function renderEdited(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  rotateDeg: number,
  grade: boolean,
  maxEdge?: number,
): HTMLCanvasElement {
  return drawFitted(source, sourceWidth, sourceHeight, rotateDeg, grade, maxEdge);
}

function drawFitted(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  rotateDeg: number,
  grade: boolean,
  maxEdge?: number,
): HTMLCanvasElement {
  const radians = (rotateDeg * Math.PI) / 180;
  const crop = cropAfterRotation(sourceWidth, sourceHeight, radians);
  let width = Math.max(1, Math.round(crop.width));
  let height = Math.max(1, Math.round(crop.height));
  if (maxEdge && Math.max(width, height) > maxEdge) {
    const scale = maxEdge / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: grade });
  if (!context) throw new Error("canvas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  const scale = width / crop.width;
  context.save();
  context.translate(width / 2, height / 2);
  context.scale(scale, scale);
  context.rotate(radians);
  context.drawImage(source, -sourceWidth / 2, -sourceHeight / 2);
  context.restore();

  if (grade) {
    const pixels = context.getImageData(0, 0, width, height);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      const [red, green, blue] = gradePixel(data[index], data[index + 1], data[index + 2]);
      data[index] = red;
      data[index + 1] = green;
      data[index + 2] = blue;
    }
    context.putImageData(pixels, 0, 0);
  }
  return canvas;
}

export function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("blob"));
    }, type, quality);
  });
}
