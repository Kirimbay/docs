const DATA_URL = /^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/]+={0,2}$/;

export type IncomingFrame = {
  sharpness: number;
  image: string;
};

export function parseFrames(body: unknown): IncomingFrame[] | null {
  if (!body || typeof body !== "object") return null;
  const frames = (body as { frames?: unknown }).frames;
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 15) return null;

  let total = 0;
  const parsed: IncomingFrame[] = [];
  for (const item of frames) {
    if (!item || typeof item !== "object") return null;
    const frame = item as { sharpness?: unknown; image?: unknown };
    if (typeof frame.sharpness !== "number" || !Number.isFinite(frame.sharpness)) return null;
    if (typeof frame.image !== "string" || frame.image.length > 400_000 || !DATA_URL.test(frame.image)) {
      return null;
    }
    const base64 = frame.image.slice(frame.image.indexOf(",") + 1);
    const bytes = Math.floor((base64.length * 3) / 4);
    if (bytes > 320_000) return null;
    total += bytes;
    if (total > 3_500_000) return null;
    parsed.push({ sharpness: frame.sharpness, image: frame.image });
  }
  return parsed;
}
