import exifr from "exifr";

const MAX_EXIF_BYTES = 1_000_000;

export async function captureTime(file: File): Promise<number | null> {
  try {
    const parsed = isWebp(file) ? await parseWebpExif(file) : await exifr.parse(file);
    return readTime(parsed as Record<string, unknown> | undefined);
  } catch {
    return null;
  }
}

function isWebp(file: File): boolean {
  return file.type.toLowerCase() === "image/webp" || file.name.toLowerCase().endsWith(".webp");
}

async function parseWebpExif(file: File): Promise<Record<string, unknown> | undefined> {
  const exif = await webpExif(file);
  if (!exif) return undefined;
  return (await exifr.parse(exif)) as Record<string, unknown> | undefined;
}

/** WebP keeps EXIF in a RIFF chunk. exifr does not open that container. */
async function webpExif(file: Blob): Promise<Uint8Array | null> {
  if (file.size < 12 || file.size > Number.MAX_SAFE_INTEGER) return null;
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (text(header, 0, 4) !== "RIFF" || text(header, 8, 4) !== "WEBP") return null;

  let offset = 12;
  while (offset + 8 <= file.size) {
    const head = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer());
    const id = text(head, 0, 4);
    const size = new DataView(head.buffer).getUint32(4, true);
    const start = offset + 8;
    const available = file.size - start;
    if (size > available) return null;
    if (id === "EXIF" && size > 0 && size <= MAX_EXIF_BYTES) {
      const payload = new Uint8Array(await file.slice(start, start + size).arrayBuffer());
      return tiffFromExif(payload);
    }
    // The last chunk is sometimes stored without the even-size pad byte.
    if ((size & 1) === 1 && available === size) return null;
    offset = start + size + (size & 1);
  }
  return null;
}

function tiffFromExif(payload: Uint8Array): Uint8Array {
  if (text(payload, 0, 6) === "Exif\0\0") return payload.subarray(6);
  return payload;
}

function text(bytes: Uint8Array, start: number, length: number): string {
  let value = "";
  for (let index = 0; index < length && start + index < bytes.length; index += 1) {
    value += String.fromCharCode(bytes[start + index]);
  }
  return value;
}

function readTime(parsed: Record<string, unknown> | undefined): number | null {
  const raw =
    parsed?.DateTimeOriginal ??
    parsed?.CreateDate ??
    parsed?.DateTimeDigitized ??
    parsed?.["36867"] ??
    parsed?.[36867] ??
    parsed?.DateTime ??
    parsed?.ModifyDate;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.getTime();
  if (typeof raw === "string") {
    const time = Date.parse(raw.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3"));
    return Number.isNaN(time) ? null : time;
  }
  return null;
}
