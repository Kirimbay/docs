import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { captureTime } from "./capture-time";
import { groupSeries } from "./group";

describe("webp capture time", () => {
  it("reads EXIF from a later chunk and splits a pause", async () => {
    const first = await captureTime(webp("a.webp", "2024:06:01 12:00:00"));
    const second = await captureTime(webp("b.webp", "2024:06:01 12:00:10", true));
    const blank = await captureTime(webp("c.webp"));
    assert.ok(first != null && second != null);
    assert.equal(second - first, 10_000);
    assert.equal(blank, null);
    const looseA = await captureTime(ifd0Webp("d.webp", "2024:06:01 12:00:00"));
    const looseB = await captureTime(ifd0Webp("e.webp", "2024:06:01 12:00:10"));
    assert.ok(looseA != null && looseB != null);
    assert.equal(looseB - looseA, 10_000);
    const unpadded = await captureTime(webpMissingPad("f.webp", "2024:06:01 12:00:00"));
    assert.equal(unpadded, first);
    assert.deepEqual(
      groupSeries([
        { index: 0, takenAt: first },
        { index: 1, takenAt: second },
        { index: 2, takenAt: blank },
      ]),
      [[0], [1], [2]],
    );
  });
});

function webp(name: string, date?: string, jpegPrefix = false): File {
  const chunks = [chunk("VP8 ", new Uint8Array(32))];
  if (date) chunks.push(chunk("EXIF", exifPayload(date, jpegPrefix)));
  return new File([riff(chunks)], name, { type: "image/webp" });
}

function webpMissingPad(name: string, date: string): File {
  const payload = exifPayload(date, false);
  const odd = new Uint8Array(payload.length + (payload.length & 1 ? 0 : 1));
  odd.set(payload);
  const head = new Uint8Array(8);
  head.set(new TextEncoder().encode("EXIF"), 0);
  new DataView(head.buffer).setUint32(4, odd.length, true);
  return new File([riff([chunk("VP8 ", new Uint8Array(32)), concat([head, odd])])], name, { type: "image/webp" });
}

function ifd0Webp(name: string, date: string): File {
  return new File([riff([chunk("VP8X", new Uint8Array(10)), chunk("EXIF", ifd0Date(date))])], name, {
    type: "image/webp",
  });
}

/** DateTime and DateTimeOriginal sit in IFD0, the way some WebP writers store them. */
function ifd0Date(date: string): Uint8Array {
  const stamp = new TextEncoder().encode(`${date}\0`);
  const bytes = new Uint8Array(8 + 2 + 12 * 2 + 4 + stamp.length * 2);
  const view = new DataView(bytes.buffer);
  bytes.set([0x4d, 0x4d, 0x00, 0x2a], 0);
  view.setUint32(4, 8, false);
  view.setUint16(8, 2, false);
  const stringAt = 8 + 2 + 24 + 4;
  writeEntry(view, 10, 0x0132, stringAt, stamp.length);
  writeEntry(view, 22, 0x9003, stringAt + stamp.length, stamp.length);
  bytes.set(stamp, stringAt);
  bytes.set(stamp, stringAt + stamp.length);
  return bytes;
}

function writeEntry(view: DataView, offset: number, tag: number, valueOffset: number, count: number) {
  view.setUint16(offset, tag, false);
  view.setUint16(offset + 2, 2, false);
  view.setUint32(offset + 4, count, false);
  view.setUint32(offset + 8, valueOffset, false);
}

function exifPayload(date: string, jpegPrefix: boolean): Uint8Array {
  const tiff = tiffDate(date);
  if (!jpegPrefix) return tiff;
  const payload = new Uint8Array(6 + tiff.length);
  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  payload.set(tiff, 6);
  return payload;
}

function tiffDate(date: string): Uint8Array {
  const stamp = new TextEncoder().encode(`${date}\0`);
  const bytes = new Uint8Array(44 + stamp.length);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 0x2a, 0x00], 0);
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 0x8769, true);
  view.setUint16(12, 4, true);
  view.setUint32(14, 1, true);
  view.setUint32(18, 26, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 0x9003, true);
  view.setUint16(30, 2, true);
  view.setUint32(32, stamp.length, true);
  view.setUint32(36, 44, true);
  bytes.set(stamp, 44);
  return bytes;
}

function chunk(id: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(8 + data.length + (data.length & 1));
  bytes.set(new TextEncoder().encode(id), 0);
  new DataView(bytes.buffer).setUint32(4, data.length, true);
  bytes.set(data, 8);
  return bytes;
}

function riff(chunks: Uint8Array[]): Uint8Array {
  const body = concat(chunks);
  const bytes = new Uint8Array(12 + body.length);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(bytes.buffer).setUint32(4, body.length + 4, true);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  bytes.set(body, 12);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
