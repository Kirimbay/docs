import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cropAfterRotation } from "./crop";
import { chunkSeries, groupSeries } from "./group";
import { normalizeSelection, preferOpenEyes } from "./guard";
import { detectHorizon, horizonToApply } from "./horizon";
import { localPicks } from "./local-rank";
import { gradePixel } from "./pixels";
import { allowRequest, resetRate } from "./rate";
import { parseFrames } from "./validate";

function solid(width: number, height: number, paint: (x: number, y: number) => number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = paint(x, y);
      const index = (y * width + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  return data;
}

describe("horizon", () => {
  it("levels a horizon that drops to the right", () => {
    const width = 240;
    const height = 160;
    const tilt = 3;
    const slope = Math.tan((tilt * Math.PI) / 180);
    const data = solid(width, height, (x, y) => {
      const boundary = height / 2 + (x - width / 2) * slope;
      return y < boundary ? 36 : 210;
    });
    const horizon = detectHorizon(width, height, data);
    assert.ok(horizon.rotateDeg < -2 && horizon.rotateDeg > -4, `got ${horizon.rotateDeg}`);
    assert.ok(horizon.confidence >= 0.55, `confidence ${horizon.confidence}`);
    assert.ok(horizonToApply(horizon) < 0);
  });

  it("leaves a level horizon and a scene without one", () => {
    const level = solid(220, 140, (_x, y) => (y < 70 ? 30 : 200));
    const flat = detectHorizon(220, 140, level);
    assert.ok(Math.abs(flat.rotateDeg) < 0.4, `got ${flat.rotateDeg}`);
    assert.equal(horizonToApply(flat), 0);

    const noise = solid(180, 120, (x, y) => {
      let n = (x * 374761393 + y * 668265263) | 0;
      n = Math.imul(n ^ (n >> 13), 1274126177);
      return (n ^ (n >> 16)) & 255;
    });
    assert.ok(detectHorizon(180, 120, noise).confidence < 0.55);

    const bars = solid(180, 120, (x) => (x % 16 < 8 ? 20 : 220));
    assert.ok(detectHorizon(180, 120, bars).confidence < 0.55);
  });
});

describe("crop", () => {
  it("keeps an unrotated frame and shrinks a tilted one", () => {
    const same = cropAfterRotation(4000, 3000, 0);
    assert.equal(same.width, 4000);
    assert.equal(same.height, 3000);
    const tilted = cropAfterRotation(4000, 3000, (2 * Math.PI) / 180);
    assert.ok(tilted.width > 0 && tilted.width < 4000);
    assert.ok(tilted.height > 0 && tilted.height < 3000);
  });
});

describe("grade", () => {
  it("holds middle gray and pushes red further from gray", () => {
    assert.deepEqual(gradePixel(128, 128, 128), [128, 128, 128]);
    const [red, green] = gradePixel(180, 40, 40);
    assert.ok(red - green > 180 - 40);
  });
});

describe("series", () => {
  it("splits bursts on a pause and ranks sharpness", () => {
    const groups = groupSeries([
      { index: 0, takenAt: 0 },
      { index: 1, takenAt: 1000 },
      { index: 2, takenAt: 2000 },
      { index: 3, takenAt: 9000 },
      { index: 4, takenAt: 10_000 },
    ]);
    assert.deepEqual(groups, [
      [0, 1, 2],
      [3, 4],
    ]);
    assert.deepEqual(
      groupSeries([
        { index: 0, takenAt: 0 },
        { index: 1, takenAt: null },
        { index: 2, takenAt: 1000 },
        { index: 3, takenAt: 20_000 },
      ]),
      [
        [0, 2],
        [3],
        [1],
      ],
    );
    assert.deepEqual(localPicks([10, 40, 30]), [1, 2]);
    assert.deepEqual(localPicks([100, 20]), [0]);
    assert.deepEqual(chunkSeries([[0, 1, 2, 3, 4]], 2), [
      [0, 1],
      [2, 3],
      [4],
    ]);
  });

  it("replaces a blink when another frame has open eyes", () => {
    const notes = [
      { index: 0, eyes: "closed" as const },
      { index: 1, eyes: "open" as const },
      { index: 2, eyes: "open" as const },
    ];
    const swapped = preferOpenEyes(notes, [50, 40, 30], [0]);
    assert.deepEqual(swapped.picks, [1]);
    assert.equal(swapped.adjusted, true);

    const kept = preferOpenEyes(notes, [50, 10, 9], [1]);
    assert.deepEqual(kept.picks, [1]);
    assert.equal(kept.adjusted, false);

    const allClosed = preferOpenEyes(
      [
        { index: 0, eyes: "closed" },
        { index: 1, eyes: "closed" },
      ],
      [20, 10],
      [0],
    );
    assert.deepEqual(allClosed.picks, [0]);
  });

  it("drops a bad index and still returns a pick", () => {
    const selection = normalizeSelection(
      {
        summary: "Второй кадр живее.",
        picks: [9, 1, 1],
        frames: [
          { index: 0, eyes: "closed", reason: "моргнул" },
          { index: 1, eyes: "open", reason: "взгляд в камеру" },
        ],
      },
      2,
      [10, 12],
    );
    assert.deepEqual(selection.picks, [1]);
    assert.equal(selection.frames[1].keep, true);
    assert.equal(selection.frames[0].keep, false);
  });
});

describe("request limits", () => {
  it("stops after the hourly cap and rejects a frame that is not a photo", () => {
    resetRate();
    for (let i = 0; i < 8000; i += 1) assert.equal(allowRequest("viewer", 1_000 + i), true);
    assert.equal(allowRequest("viewer", 1_000 + 8000), false);
    assert.equal(allowRequest("someone-else", 1_000), true);

    const tiny = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
    const ok = parseFrames({ frames: [{ sharpness: 1, image: `data:image/jpeg;base64,${tiny}` }] });
    assert.equal(ok?.length, 1);
    assert.equal(parseFrames({ frames: [{ sharpness: 1, image: "https://example.com/a.jpg" }] }), null);
    assert.equal(parseFrames({ frames: [] }), null);
  });
});
