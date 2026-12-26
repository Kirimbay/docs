/**
 * Face pipeline from PhotoCull (ossger/PhotoCull, MIT), run in the browser.
 * A detector finds faces on the full frame, then Face Landmarker scores each
 * crop. eyes-open = 1 − max(eyeBlinkLeft, eyeBlinkRight). The frame keeps the
 * worst face. YuNet is replaced by MediaPipe's short-range face detector, scanned
 * on the full frame and on tiles so smaller faces are not missed.
 */

import type { FaceDetector, FaceLandmarker } from "@mediapipe/tasks-vision";

const SCORE_MIN = 0.6;
const CROP_MARGIN = 0.4;
const MIN_CROP = 48;

export type FaceScore = {
  eyesOpen: number | null;
  faces: number;
  /** Detector found a face, even if the landmark crop could not score the eyes. */
  detected: number;
  box: { x: number; y: number; w: number; h: number } | null;
};

let detector: FaceDetector | null = null;
let landmarker: FaceLandmarker | null = null;
let loading: Promise<boolean> | null = null;

export function loadFaceModels(): Promise<boolean> {
  if (detector && landmarker) return Promise.resolve(true);
  if (!loading) loading = startModels();
  return loading;
}

async function startModels(): Promise<boolean> {
  try {
    const vision = await import("@mediapipe/tasks-vision");
    const files = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
    detector = await vision.FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/mediapipe/blaze_face_short_range.tflite" },
      runningMode: "IMAGE",
      minDetectionConfidence: SCORE_MIN,
    });
    landmarker = await vision.FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/mediapipe/face_landmarker.task" },
      runningMode: "IMAGE",
      numFaces: 4,
      outputFaceBlendshapes: true,
    });
    return true;
  } catch {
    detector = null;
    landmarker = null;
    loading = null;
    return false;
  }
}

export function scoreFaces(canvas: HTMLCanvasElement): FaceScore {
  if (!detector || !landmarker) return { eyesOpen: null, faces: 0, detected: 0, box: null };
  const boxes = detectBoxes(canvas);
  if (boxes.length === 0) return { eyesOpen: null, faces: 0, detected: 0, box: null };

  let worst: number | null = null;
  let largest: { x: number; y: number; w: number; h: number } | null = null;
  let faces = 0;
  let detected = 0;
  const frameArea = canvas.width * canvas.height;
  for (const box of boxes) {
    const eyes = landmarkCrop(canvas, box);
    if (eyes == null) {
      // A tiny box the landmarker cannot read is usually a false hit, not a main face.
      if (box.w * box.h >= frameArea * 0.015) detected += 1;
      continue;
    }
    faces += 1;
    detected += 1;
    if (!largest || box.w * box.h > largest.w * largest.h) largest = box;
    worst = worst == null ? eyes : Math.min(worst, eyes);
  }
  return { eyesOpen: worst, faces, detected, box: largest };
}

/** Short-range detector misses small faces, so the frame is also scanned in tiles. */
function detectBoxes(canvas: HTMLCanvasElement): { x: number; y: number; w: number; h: number }[] {
  const boxes = readBoxes(canvas, 0, 0);
  const tile = Math.round(Math.max(canvas.width, canvas.height) * 0.62);
  if (tile >= Math.max(canvas.width, canvas.height)) return boxes;
  const stepX = Math.max(1, canvas.width - tile);
  const stepY = Math.max(1, canvas.height - tile);
  for (const y of [0, stepY]) {
    for (const x of [0, stepX]) {
      if (x === 0 && y === 0 && tile >= canvas.width && tile >= canvas.height) continue;
      boxes.push(...readBoxes(cropTile(canvas, x, y, tile), x, y));
    }
  }
  return dedupe(boxes);
}

function readBoxes(
  source: HTMLCanvasElement,
  offsetX: number,
  offsetY: number,
): { x: number; y: number; w: number; h: number }[] {
  if (!detector) return [];
  try {
    return detector.detect(source).detections.flatMap((detection) => {
      const box = detection.boundingBox;
      if (!box) return [];
      return [{ x: box.originX + offsetX, y: box.originY + offsetY, w: box.width, h: box.height }];
    });
  } catch {
    return [];
  }
}

function cropTile(canvas: HTMLCanvasElement, x: number, y: number, tile: number): HTMLCanvasElement {
  const width = Math.min(tile, canvas.width - x);
  const height = Math.min(tile, canvas.height - y);
  const crop = document.createElement("canvas");
  crop.width = Math.max(1, width);
  crop.height = Math.max(1, height);
  const context = crop.getContext("2d");
  if (context) context.drawImage(canvas, x, y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return crop;
}

function dedupe(boxes: { x: number; y: number; w: number; h: number }[]) {
  const kept: { x: number; y: number; w: number; h: number }[] = [];
  for (const box of boxes) {
    const index = kept.findIndex((other) => iou(box, other) > 0.4);
    if (index < 0) {
      kept.push(box);
      continue;
    }
    if (box.w * box.h <= (kept[index]?.w ?? 0) * (kept[index]?.h ?? 0)) continue;
    kept[index] = box;
    for (let other = kept.length - 1; other >= 0; other -= 1) {
      if (other !== index && iou(box, kept[other] ?? box) > 0.4) kept.splice(other, 1);
    }
  }
  return kept;
}

function iou(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function landmarkCrop(
  canvas: HTMLCanvasElement,
  box: { x: number; y: number; w: number; h: number },
): number | null {
  if (!landmarker) return null;
  const marginX = box.w * CROP_MARGIN;
  const marginY = box.h * CROP_MARGIN;
  const x0 = Math.max(0, Math.round(box.x - marginX));
  const y0 = Math.max(0, Math.round(box.y - marginY));
  const x1 = Math.min(canvas.width, Math.round(box.x + box.w + marginX));
  const y1 = Math.min(canvas.height, Math.round(box.y + box.h + marginY));
  const width = x1 - x0;
  const height = y1 - y0;
  if (Math.min(width, height) < MIN_CROP) return null;
  const crop = document.createElement("canvas");
  crop.width = width;
  crop.height = height;
  const context = crop.getContext("2d");
  if (!context) return null;
  context.drawImage(canvas, x0, y0, width, height, 0, 0, width, height);
  let result;
  try {
    result = landmarker.detect(crop);
  } catch {
    return null;
  }
  const chosen = faceInsideBox(result.faceLandmarks, box, x0, y0, width, height);
  const shapes = chosen == null ? undefined : result.faceBlendshapes[chosen]?.categories;
  if (chosen == null || !shapes) return null;
  const blink = (name: string) => shapes.find((shape) => shape.categoryName === name)?.score ?? 0;
  const open = 1 - Math.max(blink("eyeBlinkLeft"), blink("eyeBlinkRight"));
  return Math.max(0, Math.min(10, open * 10));
}

/** Keep the landmark whose centre sits in the detected box, not a neighbour caught by the padding. */
function faceInsideBox(
  landmarks: { x: number; y: number }[][],
  box: { x: number; y: number; w: number; h: number },
  x0: number,
  y0: number,
  width: number,
  height: number,
): number | null {
  const targetX = box.x + box.w / 2;
  const targetY = box.y + box.h / 2;
  let best: number | null = null;
  let bestDist = Infinity;
  landmarks.forEach((face, index) => {
    if (face.length === 0) return;
    let sx = 0;
    let sy = 0;
    for (const point of face) {
      sx += point.x;
      sy += point.y;
    }
    const cx = x0 + (sx / face.length) * width;
    const cy = y0 + (sy / face.length) * height;
    if (cx < box.x || cy < box.y || cx > box.x + box.w || cy > box.y + box.h) return;
    const dist = (cx - targetX) ** 2 + (cy - targetY) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  });
  return best;
}
