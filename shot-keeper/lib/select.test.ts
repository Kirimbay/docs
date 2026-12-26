import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkSeries, groupSeries } from "./group";
import { normalizeSelection, preferKeepers, type FrameNote } from "./guard";
import { localPicks } from "./local-rank";
import { listLabels } from "./names";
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

    const oneAsk = preferKeepers(
      [note(0, "open", "sharp"), note(1, "open", "sharp")],
      [0],
    );
    assert.deepEqual(oneAsk.picks, [0]);

    const smearOverBlink = preferKeepers(
      [note(0, "closed", "sharp"), note(1, "uncertain", "smeared")],
      [1],
    );
    assert.deepEqual(smearOverBlink.picks, [0]);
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

    const unlabeled = normalizeSelection(
      {
        picks: [0],
        frames: [{ index: 0, eyes: "no_face", subject: "sharp", same_as: null, reason: "фактура" }],
      },
      2,
      [8, 9],
    );
    assert.deepEqual(unlabeled.picks, [0]);
    assert.equal(unlabeled.frames[1].reason, "Этот кадр модель не подписала");

    const barePick = normalizeSelection({ picks: [2], frames: [] }, 3, [1, 2, 3]);
    assert.deepEqual(barePick.picks, [2]);
    const tooMany = normalizeSelection({ picks: [0, 1, 2, 3], frames: [] }, 4, [1, 2, 3, 4]);
    assert.deepEqual(tooMany.picks, [0, 1]);
  });

  it("keeps a bare name until two files share it", () => {
    assert.deepEqual(listLabels(["a/IMG_1001.jpg", "b/IMG_1008.JPG"]), ["IMG_1001", "IMG_1008"]);
    assert.deepEqual(listLabels(["day1/IMG_0001.jpg", "day2/IMG_0001.webp"]), ["day1/IMG_0001", "day2/IMG_0001"]);
    assert.deepEqual(listLabels(["roll/IMG_0001.jpg", "roll/IMG_0001.webp"]), ["roll/IMG_0001.jpg", "roll/IMG_0001.webp"]);
    assert.deepEqual(listLabels(["card1/DCIM/IMG_0001.JPG", "card2/DCIM/IMG_0001.JPG"]), [
      "card1/DCIM/IMG_0001",
      "card2/DCIM/IMG_0001",
    ]);
    assert.deepEqual(listLabels(["Day 1/IMG_0001.jpg", "Day 2/IMG_0001.jpg"]), ["Day_1/IMG_0001", "Day_2/IMG_0001"]);
    assert.equal(listLabels(["Day 1/IMG_0001.jpg", "Day 2/IMG_0001.jpg"]).join(" ").split(" ").length, 2);
    assert.deepEqual(listLabels(["day1/IMG_0001.jpg", "day2/IMG_0001.jpg", "other/IMG_1008.jpg"]), [
      "day1/IMG_0001",
      "day2/IMG_0001",
      "IMG_1008",
    ]);
    const crossed = listLabels([
      "other/day1/IMG_0001.jpg.tif",
      "elsewhere/day1/IMG_0001.jpg.raw",
      "other/day1/IMG_0001.jpg",
      "other/day1/IMG_0001.webp",
    ]);
    assert.equal(new Set(crossed).size, crossed.length);
    assert.equal(crossed.some((label) => label.includes("~")), false);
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
