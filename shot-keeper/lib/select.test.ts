import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkSeries, groupSeries } from "./group";
import { normalizeSelection, preferKeepers, type FrameNote } from "./guard";
import { localPicks } from "./local-rank";
import { allowRequest, resetRate } from "./rate";
import { parseFrames } from "./validate";

function note(
  index: number,
  eyes: FrameNote["eyes"],
  subject: FrameNote["subject"],
  sameAs: number | null = null,
): FrameNote {
  return { index, eyes, subject, sameAs, reason: "", keep: false };
}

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
    assert.deepEqual(
      groupSeries([
        { index: 0, takenAt: null },
        { index: 1, takenAt: null },
      ]),
      [[0], [1]],
    );
    assert.deepEqual(localPicks([10, 40, 30]), [1, 2]);
    assert.deepEqual(localPicks([100, 20]), [0]);
    assert.deepEqual(chunkSeries([[0, 1, 2, 3, 4]], 2), [
      [0, 1],
      [2, 3],
      [4],
    ]);
  });

  it("replaces a blink and a smeared subject, and drops a repeated moment", () => {
    const swapped = preferKeepers(
      [note(0, "closed", "sharp"), note(1, "open", "sharp"), note(2, "open", "smeared")],
      [0],
    );
    assert.deepEqual(swapped.picks, [1]);
    assert.equal(swapped.adjusted, true);

    const smeared = preferKeepers(
      [note(0, "open", "smeared"), note(1, "open", "soft"), note(2, "open", "sharp")],
      [0],
    );
    assert.deepEqual(smeared.picks, [2]);

    const pair = preferKeepers(
      [note(0, "open", "sharp"), note(1, "open", "sharp", 0), note(2, "open", "sharp")],
      [0, 1],
    );
    assert.deepEqual(pair.picks, [0, 2]);

    const allClosed = preferKeepers(
      [note(0, "closed", "smeared"), note(1, "closed", "sharp")],
      [0, 1],
    );
    assert.deepEqual(allClosed.picks, [1]);
  });

  it("drops a bad index and still returns a pick", () => {
    const selection = normalizeSelection(
      {
        summary: "Второй кадр живее.",
        picks: [9, 1, 1],
        frames: [
          { index: 0, eyes: "closed", subject: "sharp", same_as: null, reason: "моргнул" },
          { index: 1, eyes: "open", subject: "sharp", same_as: null, reason: "взгляд в камеру" },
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
