import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { focusScore } from "./focus";
import { hamming, perceptualHash } from "./phash";
import { pickScene, sceneCandidates } from "./scene-pick";
import { adaptiveGapSeconds, groupScenes } from "./scenes";

function solid(width: number, height: number, value: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  return data;
}

function checker(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = (x + y) % 2 === 0 ? 20 : 230;
      const index = (y * width + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  return data;
}

describe("photocull scenes", () => {
  it("keeps a burst together and splits a long pause", () => {
    const scenes = groupScenes([
      { index: 0, takenAt: 0, phash: "0000000000000000", name: "a.jpg" },
      { index: 1, takenAt: 1000, phash: "0000000000000001", name: "b.jpg" },
      { index: 2, takenAt: 2000, phash: "0000000000000003", name: "c.jpg" },
      { index: 3, takenAt: 40_000, phash: "0000000000000003", name: "d.jpg" },
    ]);
    assert.deepEqual(scenes, [[0, 1, 2], [3]]);
    assert.equal(adaptiveGapSeconds([0, 1000, 2000, 40_000]), 4);
  });

  it("splits a visual jump and groups frames that have no capture time", () => {
    const scenes = groupScenes([
      { index: 0, takenAt: null, phash: "0000000000000000", name: "IMG_1.jpg" },
      { index: 1, takenAt: null, phash: "0000000000000001", name: "IMG_2.jpg" },
      { index: 2, takenAt: null, phash: "ffffffffffffffff", name: "IMG_3.jpg" },
    ]);
    assert.deepEqual(scenes, [
      [0, 1],
      [2],
    ]);
    assert.equal(hamming("0000000000000000", "ffffffffffffffff"), 64);
  });

  it("hashes the same picture to the same bits and a sharp crop above a flat one", () => {
    const flat = solid(64, 64, 120);
    const edges = checker(64, 64);
    assert.equal(perceptualHash(64, 64, flat), perceptualHash(64, 64, solid(64, 64, 120)));
    assert.ok(hamming(perceptualHash(64, 64, flat), perceptualHash(64, 64, edges)) > 0);
    assert.ok(focusScore(64, 64, edges) > focusScore(64, 64, flat));
  });

  it("drops a blink and keeps a second frame only when it is close", () => {
    const picked = pickScene([
      { focus: 8, eyesOpen: 2, faces: 1, detected: 1, aniso: 0.4, scored: true },
      { focus: 7.4, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.42, scored: true },
      { focus: 7.1, eyesOpen: 8.5, faces: 1, detected: 1, aniso: 0.41, scored: true },
      { focus: 4, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.86, scored: true },
    ]);
    assert.deepEqual(picked.picks, [1, 2]);
    assert.equal(picked.notes[0]?.eyes, "closed");
    assert.equal(picked.notes[3]?.subject, "smeared");
    const partial = pickScene([
      { focus: 8, eyesOpen: 9, faces: 1, detected: 2, aniso: 0.3, scored: true },
      { focus: 7, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.3, scored: true },
    ]);
    assert.equal(partial.notes[0]?.eyes, "uncertain");
    assert.deepEqual(partial.picks, [1]);
    const unread = pickScene([
      { focus: 8, eyesOpen: 9, faces: 1, detected: 2, aniso: 0.3, scored: true },
      { focus: 7.4, eyesOpen: 9, faces: 1, detected: 2, aniso: 0.3, scored: true },
    ]);
    assert.deepEqual(unread.picks, [0]);
    const unchecked = pickScene([
      { focus: 8, eyesOpen: null, faces: 0, detected: 0, aniso: 0.3, scored: false },
      { focus: 7.4, eyesOpen: null, faces: 0, detected: 0, aniso: 0.3, scored: false },
    ]);
    assert.deepEqual(unchecked.picks, [0, 1]);
    const choice = sceneCandidates([
      { focus: 8, eyesOpen: 2, faces: 1, detected: 1, aniso: 0.4, scored: true },
      { focus: 7.4, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.42, scored: true },
      { focus: 7.1, eyesOpen: 8.5, faces: 1, detected: 1, aniso: 0.41, scored: true },
      { focus: 6.8, eyesOpen: 8, faces: 1, detected: 1, aniso: 0.4, scored: true },
    ]);
    assert.deepEqual(choice.indexes, [1, 2, 3]);
  });

  it("keeps one open-eye frame when nothing in the scene is clean", () => {
    const picked = pickScene([
      { focus: 9, eyesOpen: 1, faces: 1, detected: 1, aniso: 0.3, scored: true },
      { focus: 4.2, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.3, scored: true },
      { focus: 8.5, eyesOpen: null, faces: 0, detected: 0, aniso: 0.3, scored: true },
    ]);
    assert.deepEqual(picked.picks, [1]);
    assert.equal(picked.notes[1]?.subject, "soft");
  });

  it("marks the sharpest frame smeared when another frame is less directional", () => {
    const picked = pickScene([
      { focus: 8, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.86, scored: true },
      { focus: 6.2, eyesOpen: 9, faces: 1, detected: 1, aniso: 0.4, scored: true },
    ]);
    assert.equal(picked.notes[0]?.subject, "smeared");
    assert.deepEqual(picked.picks, [1]);
  });

  it("orders undated names numerically and splits on a missing hash", () => {
    const scenes = groupScenes([
      { index: 0, takenAt: null, phash: "0000000000000000", name: "IMG_9.jpg" },
      { index: 1, takenAt: null, phash: "0000000000000001", name: "IMG_10.jpg" },
      { index: 2, takenAt: null, phash: null, name: "IMG_11.jpg" },
      { index: 3, takenAt: null, phash: "ffffffffffffffff", name: "IMG_12.jpg" },
    ]);
    assert.deepEqual(scenes, [[0, 1], [2], [3]]);
  });
});
