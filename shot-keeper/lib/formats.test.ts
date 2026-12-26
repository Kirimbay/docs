import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPhoto } from "../components/files";

function file(name: string, type = ""): File {
  return new File([new Uint8Array([1])], name, { type });
}

describe("photo formats", () => {
  it("accepts webp and the other stills the browser can open", () => {
    assert.equal(isPhoto(file("a.webp", "image/webp")), true);
    assert.equal(isPhoto(file("shot.WEBP")), true);
    assert.equal(isPhoto(file("a.avif", "image/avif")), true);
    assert.equal(isPhoto(file("a.gif")), true);
    assert.equal(isPhoto(file("a.bmp", "image/bmp")), true);
    assert.equal(isPhoto(file("a.jpg", "image/jpeg")), true);
    assert.equal(isPhoto(file("a.png")), true);
  });

  it("leaves raw and heic out", () => {
    assert.equal(isPhoto(file("a.cr3")), false);
    assert.equal(isPhoto(file("a.nef")), false);
    assert.equal(isPhoto(file("a.heic", "image/heic")), false);
    assert.equal(isPhoto(file("notes.txt", "text/plain")), false);
  });
});
