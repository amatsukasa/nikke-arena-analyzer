import test from "node:test";
import assert from "node:assert/strict";
import { assessDeckAssignments, calibrate, compareFrames, findAbsoluteRound, groupFrames, makeFeature } from "../src/lib/bulkDeckGrouping.ts";
import { findDeckHeaderTop } from "../src/lib/bulkDeckProfile.ts";

const centers = [152, 346, 540, 734, 928];

function fakePanel(rounds, { height = 248, tabY = 13, iconY } = {}) {
  const w = 480, h = height;
  const rgba = new Uint8ClampedArray(w*h*4).fill(255);
  function draw(x, y, width, height) {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        const offset = (row*w + col)*4;
        rgba[offset] = 20; rgba[offset+1] = 185; rgba[offset+2] = 238;
      }
    }
  }
  for (const n of rounds) draw(Math.round(centers[n-1]*w/1080)-40, tabY, 80, 30);
  if (iconY != null) draw(Math.round(centers[2]*w/1080)-30, iconY, 60, 16);
  return [rgba, w, h];
}

function fakeFeature(seed) {
  let n = seed + 71;
  const pixels = Uint8ClampedArray.from({ length: 32*16*4 }, (_, i) => {
    if (i % 4 === 3) return 255;
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return (n >>> 31) * 255;
  });
  return makeFeature(pixels, 32, 16);
}

function fixture() {
  const features = Array.from({ length: 8 }, (_, i) => fakeFeature(i));
  const frames = features.flatMap((commander, group) => centers.map((_, round) => ({
    index: group * 5 + round, round: round + 1, digest: group + ":" + round, status: "valid",
    features: { commander }, issues: [],
  })));
  const labels = Object.fromEntries(frames.map(f => [f.index, {
    commander: String(Math.floor(f.index / 5)), round: f.round,
  }]));
  const comparison = compareFrames(frames);
  return { frames, labels, comparison, rule: calibrate(comparison, labels) };
}

test("absolute ROUND uses the selected cyan bar and rejects multiple valid tabs", () => {
  for (const geometry of [
    { height: 248, tabY: 13, iconY: 68 },
    { height: 288, tabY: 54, iconY: 93 },
    { height: 348, tabY: 114, iconY: 155 },
  ]) {
    for (let round = 1; round <= 5; round++) {
      assert.equal(findAbsoluteRound(...fakePanel([round], geometry)), round);
    }
    assert.equal(findAbsoluteRound(...fakePanel([1, 2], geometry)), null);
    assert.equal(findAbsoluteRound(...fakePanel([], geometry)), null);
  }
});

test("profile header follows the detected blue borders across position and scale changes", () => {
  for (const [x, top, span, headerHeight, panelHeight] of [
    [36, 66, 400, 144, 205], [68, 121, 620, 198, 340],
  ]) {
    const width = 800, y = top + headerHeight;
    const pixels = new Uint8ClampedArray(width * (y + panelHeight) * 4).fill(255);
    const panel = { x, y, width: span, height: panelHeight, area: span * panelHeight };
    assert.equal(findDeckHeaderTop(pixels, width, panel), null);
    for (let row = top; row < y - 3; row++) {
      for (const col of [x + Math.round(span * .012), x + span - 1 - Math.round(span * .012)]) {
        pixels.set([12, 68, 125, 255], (row * width + col) * 4);
      }
    }
    assert.equal(findDeckHeaderTop(pixels, width, panel), top);
  }
});

test("blank comparison images supply no matching feature", () => {
  assert.equal(makeFeature(new Uint8ClampedArray(88*24*4).fill(255), 88, 24), undefined);
});

test("round-one order determines group display order and round columns stay fixed", () => {
  const { frames, comparison, rule } = fixture();
  const result = groupFrames(frames.slice().reverse(), comparison, rule);
  assert.deepEqual(result.counts, [8, 8, 8, 8, 8]);
  assert.deepEqual(result.groups[0], [35, 36, 37, 38, 39]);
  assert.equal(Object.keys(result.reviews).length, 0);
});

test("two finalists require ten unique images and five ROUNDs per person", () => {
  const { frames, rule } = fixture();
  const ten = frames.slice(0, 10);
  const grouped = groupFrames(ten.slice().reverse(), compareFrames(ten), rule, 2);
  assert.deepEqual(grouped.groups, [[5, 6, 7, 8, 9], [0, 1, 2, 3, 4]]);
  assert.deepEqual(grouped.counts, [2, 2, 2, 2, 2]);
  const grid = grouped.groups.flat();
  const ready = images => assessDeckAssignments(images, grid, compareFrames(images), {}, {}, rule, 2).ready;
  assert.equal(ready(ten), true);
  assert.equal(ready(ten.slice(1)), false);
  assert.equal(ready([...ten, frames[10]]), false);
  assert.equal(ready(ten.map(frame => frame.index === 7 ? { ...frame, digest: ten[2].digest } : frame)), false);
  assert.equal(ready(ten.map(frame => frame.index === 7 ? { ...frame, round: 4 } : frame)), false);

  const sameCommander = ten.map(frame => ({ ...frame, features: ten[0].features }));
  const ambiguous = groupFrames(sameCommander, compareFrames(sameCommander), rule, 2);
  assert.ok(ambiguous.groups.every(row => row.filter(id => id != null).length === 1));
  const manual = assessDeckAssignments(sameCommander, grid, compareFrames(sameCommander), {}, {}, rule, 2);
  assert.match(manual.warnings.join(), /同一指揮官の可能性/);

  const mixed = ten.map(frame => frame.index === 7 ? { ...frame, features: frames[17].features } : frame);
  assert.ok(groupFrames(mixed, compareFrames(mixed), rule, 2).reviews[7]);
});

test("byte duplicates and distinct re-captures of the same round remain unresolved", () => {
  const { frames, rule } = fixture();
  for (const digest of [frames[1].digest, "re-capture"]) {
    const modified = frames.map(f => f.index === 2 ? { ...frames[1], index: 2, digest } : f);
    const result = groupFrames(modified, compareFrames(modified), rule);
    assert.deepEqual(result.counts, [8, 9, 7, 8, 8]);
    assert.equal(result.groups[0][1], null);
    assert.equal(result.groups[0][2], null);
    assert.equal(Object.keys(result.reviews).length, 2);
    assert.equal(result.duplicates.length, digest === "re-capture" ? 0 : 2);
  }
});

test("overlapping labelled distributions or an ambiguous name cannot force a group", () => {
  const { frames, labels, rule } = fixture();
  const sameName = frames.map(f => f.index >= 5 && f.index < 10 ? { ...f, features: frames[0].features } : f);
  const pairs = compareFrames(sameName);
  assert.equal(calibrate(pairs, labels), null);
  const result = groupFrames(sameName, pairs, rule);
  assert.equal(Object.keys(result.reviews).length, 8);
  assert.equal(result.groups[0][1], null);
});

test("manual ROUND changes preserve automatic reshoot evidence", () => {
  const { frames, rule } = fixture();
  const grid = frames.map(f => f.index);
  const modified = frames.map(f => f.index === 2 ? { ...f, round: 2 } : f);
  const result = assessDeckAssignments(modified, grid, compareFrames(modified), { 2: 3 }, {}, rule);
  assert.deepEqual(result.counts, [8, 8, 8, 8, 8]);
  assert.equal(result.ready, true);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings.join(), /ROUND 2 が重複/);
  assert.match(result.warnings.join(), /ROUND 3 に補正/);
});

test("bad images with a preview block analysis while valid unknown ROUND can be corrected", () => {
  const { frames, comparison, rule } = fixture();
  const grid = frames.map(f => f.index);
  for (const status of ["unreadable", "not_deck", "crop_failed"]) {
    const modified = frames.map(f => f.index === 2 ? { ...f, status, preview: {} } : f);
    const result = assessDeckAssignments(modified, grid, comparison, { 2: 3 }, {}, rule);
    assert.deepEqual(result.failures.map(frame => frame.index), [2]);
    assert.equal(result.ready, false);
  }
  const unknown = frames.map(f => f.index === 2 ? { ...f, round: null } : f);
  assert.equal(assessDeckAssignments(unknown, grid, comparison, { 2: 3 }, {}, rule).ready, true);
});

test("suspected duplicate commander across rows needs review without blocking ambiguous evidence", () => {
  const { frames, rule } = fixture();
  const grid = frames.map(f => f.index);
  const modified = frames.map(f => f.index >= 5 && f.index < 10 ? { ...f, features: frames[0].features } : f);
  const result = assessDeckAssignments(modified, grid, compareFrames(modified), {}, {}, rule);
  assert.equal(result.ready, true);
  assert.deepEqual(result.warnings, ["枠 1 と 2 · 同一指揮官の可能性。元画像を確認し、重複なら差し替えてください。"]);
});
