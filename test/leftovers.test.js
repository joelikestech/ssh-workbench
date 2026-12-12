"use strict";

// Temporary copies left behind by a transfer that was cut off, and which of them
// are old enough to remove.

const test = require("node:test");
const assert = require("node:assert/strict");
const { abandonedPart, temporaryName } = require("../lib/remote-path");

const DAY = 24 * 60 * 60;
const now = 1_800_000_000;

test("a temporary copy nothing has written to for a day is abandoned", () => {
  const name = temporaryName("report.pdf");
  assert.equal(abandonedPart(name, now - DAY - 1, now), true);
  assert.equal(abandonedPart(name, now - DAY + 60, now), false, "written to within the day: possibly still in flight");
  assert.equal(abandonedPart(name, now + 3600, now), false, "a clock ahead of this one does not make it old");
});

test("only this application's unfinished copies count", () => {
  const old = now - 10 * DAY;
  assert.equal(abandonedPart("report.pdf", old, now), false);
  assert.equal(abandonedPart("report.pdf.part", old, now), false);
  assert.equal(abandonedPart(".report.pdf.swb-1234567.part", old, now), false, "seven digits is not the name this writes");
  assert.equal(abandonedPart("report.pdf.swb-12345678.part", old, now), false, "not hidden, so not one of these");
  // The original of a file being replaced is set aside under the "old" tag, and may
  // be the only copy left of it.
  assert.equal(abandonedPart(temporaryName("report.pdf", "old"), old, now), false);
});

test("a time that is not a number never counts as old", () => {
  const name = temporaryName("a");
  for (const modified of [undefined, null, NaN, "yesterday"]) assert.equal(abandonedPart(name, modified, now), false);
});
