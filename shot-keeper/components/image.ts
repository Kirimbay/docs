import { sharpnessScore } from "../lib/pixels";

export async function decodeFile(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return await createImageBitmap(file);
  }
}

/** Working frame for focus, hash, faces, and smear. Long edge 1280. */
export function scoreCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  return drawFitted(bitmap, bitmap.width, bitmap.height, 1280);
}

export function canvasPixels(canvas: HTMLCanvasElement): ImageData {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("canvas");
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

export function cropPixels(
  canvas: HTMLCanvasElement,
  box: { x: number; y: number; w: number; h: number },
): ImageData | null {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const width = Math.min(canvas.width - x, Math.ceil(box.w));
  const height = Math.min(canvas.height - y, Math.ceil(box.h));
  if (width < 32 || height < 32) return null;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  return context.getImageData(x, y, width, height);
}

export function measureSharpness(bitmap: ImageBitmap): number {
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
  return sharpnessScore(width, height, pixels.data);
}

/** Fifteen previews at this size stay under the 4 MB request cap, including base64. */
const MAX_MODEL_CHARS = 180_000;

export async function modelDataUrl(bitmap: ImageBitmap): Promise<string> {
  let edge = Math.min(1024, Math.max(bitmap.width, bitmap.height));
  let quality = 0.72;
  let url = "";
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const canvas = drawFitted(bitmap, bitmap.width, bitmap.height, edge);
    url = await blobToDataUrl(await toBlob(canvas, "image/jpeg", quality));
    if (url.length <= MAX_MODEL_CHARS) return url;
    if (quality > 0.4) quality = Math.max(0.4, quality - 0.12);
    else edge = Math.round(edge * 0.7);
    if (edge < 240) break;
  }
  return url.length <= MAX_MODEL_CHARS ? url : "";
}

/** Card image. The original file stays untouched and is not decoded by the results page. */
export async function previewObjectUrl(bitmap: ImageBitmap): Promise<string> {
  const canvas = drawFitted(bitmap, bitmap.width, bitmap.height, 960);
  const blob = await toBlob(canvas, "image/jpeg", 0.8);
  return URL.createObjectURL(blob);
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

function drawFitted(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxEdge: number,
): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight, 1));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("blob"));
    }, type, quality);
  });
}
