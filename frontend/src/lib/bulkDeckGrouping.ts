// Browser-side experiment. Identity thresholds come from labelled comparisons.
export const REGIONS = ["commander", "title", "union"] as const;
export type Region = typeof REGIONS[number];
export type Round = 1 | 2 | 3 | 4 | 5;
export type DeckImageStatus = "valid" | "unreadable" | "not_deck" | "crop_failed";
export type Rect = [number, number, number, number]; // left, top, width, height
export type Feature = { width: number; height: number; pixels: Float32Array; edges: Float32Array };
export type DeckFrame = {
  index: number;
  round: Round | null;
  digest: string;
  features: Partial<Record<Region, Feature>>;
  issues: string[];
};
export type Truth = { commander: string; round: Round };
type Metric = "edges" | "ncc" | "pixel";
export type Calibration = { threshold: number; margin: number; auxiliary: Partial<Record<"title" | "union", number>> };

export function assessDeckAssignments(
  frames: (DeckFrame & { status: DeckImageStatus })[], grid: (number | null)[], pairs: Pair[],
  overrides: Record<number, Round>, scanNotes: Record<number, string>, calibration: Calibration, playerCount = 8,
) {
  const rounds = [1, 2, 3, 4, 5] as const;
  const byId = new Map(frames.map(frame => [frame.index, frame]));
  const slots = grid.filter((id): id is number => id != null);
  const effectiveRound = (id: number) => overrides[id] ?? byId.get(id)?.round;
  const counts = rounds.map(round => frames.filter(frame => effectiveRound(frame.index) === round).length);
  const digests = new Map<string, number[]>();
  for (const frame of frames) {
    if (frame.digest) digests.set(frame.digest, [...(digests.get(frame.digest) ?? []), frame.index]);
  }
  const duplicates = Array.from(digests.values()).filter(ids => ids.length > 1).flat();
  const roundProblems = grid.flatMap((id, i) => id != null && effectiveRound(id) !== rounds[i % 5] ? [i] : []);
  const failures = frames.filter(frame => frame.status !== "valid");
  const warnings = new Set(frames.filter(frame => frame.status === "valid").flatMap(frame =>
    frame.issues.length ? [`画像 ${frame.index + 1} · ${frame.issues.join("、")}`] : []));
  const lookup = new Map(pairs.map(pair => [pairKey(pair.first, pair.second), pair.regions]));
  const likelySame = (a: number, b: number, threshold = calibration.threshold) => {
    const scores = lookup.get(pairKey(a, b));
    return scores?.commander.edges != null && scores.commander.edges >= threshold
      && (["title", "union"] as const).every(region => {
        const score = scores[region].edges, min = calibration.auxiliary[region];
        return score == null || min == null || score >= min;
      });
  };
  for (const id of slots) {
    const automatic = byId.get(id)?.round, manual = overrides[id];
    if (automatic && manual && automatic !== manual) {
      warnings.add(`画像 ${id + 1} · 自動ROUND ${automatic} を ROUND ${manual} に補正。元画像のタブを確認してください。`);
    }
    if (/候補差|相互比較|ROUNDが重複/.test(scanNotes[id] ?? "")) {
      warnings.add(`画像 ${id + 1} · ${scanNotes[id]}`);
    }
  }
  const required = playerCount * rounds.length;
  const rows = Array.from({ length: playerCount }, (_, row) => grid.slice(row * 5, row * 5 + 5).filter(id => id != null));
  for (const [row, members] of rows.entries()) {
    if (members.some((a, i) => members.slice(i + 1).some(b => !likelySame(a, b)))) {
      warnings.add(`枠 ${row + 1} · 指揮官の相互照合に要確認`);
    }
    for (const [i, a] of members.entries()) for (const b of members.slice(i + 1)) {
      const automatic = byId.get(a)?.round;
      if (automatic && automatic === byId.get(b)?.round && likelySame(a, b)) {
        warnings.add(`画像 ${a + 1} と ${b + 1} · 同じ指揮官の自動ROUND ${automatic} が重複。元画像を確認し、再撮影の重複なら差し替えてください。`);
      }
    }
    for (const [offset, other] of rows.slice(row + 1).entries()) {
      // Independent same-ROUND pairs across different rounds are stronger than one similar name.
      const matchingRounds = rounds.filter(round => members.some(a => byId.get(a)?.round === round
        && other.some(b => byId.get(b)?.round === round && likelySame(a, b, calibration.threshold + calibration.margin / 2))));
      if (matchingRounds.length >= 3) {
        warnings.add(`枠 ${row + 1} と ${row + offset + 2} · 同一指揮官の可能性。元画像を確認し、重複なら差し替えてください。`);
      }
    }
  }
  return {
    counts, duplicates, roundProblems, failures, warnings: Array.from(warnings), filled: slots.length,
    ready: frames.length === required && grid.length === required && slots.length === required &&
      new Set(slots).size === required && slots.every(id => byId.has(id))
      && counts.every(count => count === playerCount) && !duplicates.length && !roundProblems.length && !failures.length,
  };
}

export function findAbsoluteRound(rgba: Uint8ClampedArray, width: number, height: number): Round | null {
  // The tabs and cards share a grid. Measure the selected tab from the lower
  // edge in units of the panel width, even when more UI is shown above the tabs.
  const minTop = height - width * .54, maxTop = height - width * .44;
  const rows = Math.min(height, Math.max(0, Math.ceil(maxTop + width * .12) + 1));
  const mask = new Uint8Array(width * rows);
  for (let i = 0; i < mask.length; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const delta = max - min;
    if (max < 50 || delta < max * 50 / 255 || max === r) continue;
    const hue = max === g ? 120 + 60 * (b - r) / delta : 240 + 60 * (r - g) / delta;
    if (hue >= 140 && hue <= 240) mask[i] = 1;
  }

  const queue = new Int32Array(mask.length);
  const possible: Round[] = [];
  const centers = [152, 346, 540, 734, 928];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    mask[i] = 0;
    queue[0] = i;
    let count = 1, left = width, right = 0, top = rows, bottom = 0;
    for (let cursor = 0; cursor < count; cursor++) {
      const current = queue[cursor];
      const x = current % width, y = Math.floor(current / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const next of [x ? current - 1 : -1, x + 1 < width ? current + 1 : -1, current - width, current + width]) {
        if (!mask[next]) continue;
        mask[next] = 0;
        queue[count++] = next;
      }
    }
    if (top < minTop || top > maxTop) continue;
    const w = right - left + 1, h = bottom - top + 1;
    if (w < width * .12 || w > width * .25 || h < width * .03 || h > width * .12 || count < w * h * .20) continue;
    const center = (left + w / 2) * 1080 / width;
    const index = centers.findIndex(expected => Math.abs(expected - center) <= 24);
    if (index < 0) return null;
    possible.push((index + 1) as Round);
  }
  return possible.length === 1 ? possible[0] : null;
}

export function makeFeature(rgba: Uint8ClampedArray, width: number, height: number): Feature | undefined {
  const pixels = new Float32Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = (.299 * rgba[i * 4] + .587 * rgba[i * 4 + 1] + .114 * rgba[i * 4 + 2]) / 255;
  }
  const edges = new Float32Array(pixels.length);
  let energy = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const mean = (pixels[i - 1] + pixels[i + 1] + pixels[i - width] + pixels[i + width]) / 4;
      edges[i] = Math.abs(pixels[i] - mean);
      energy += edges[i] * edges[i];
    }
  }
  if (energy <= Number.EPSILON) return undefined;
  return { width, height, pixels, edges };
}

export function similarity(a: Feature | undefined, b: Feature | undefined, metric: Metric = "edges") {
  if (!a || !b || a.width !== b.width || a.height !== b.height) return null;
  const { width, height } = a;
  const first = metric === "edges" ? a.edges : a.pixels;
  const second = metric === "edges" ? b.edges : b.pixels;
  let largest = -1;
  // A two-pixel horizontal/vertical shift on the normalized feature grid.
  // Always compare the same inner window so shifts cannot improve the score by shrinking it.
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      let aa = 0, bb = 0, ab = 0, sumA = 0, sumB = 0, difference = 0, n = 0;
      for (let y = 2; y < height - 2; y++) {
        for (let x = 2; x < width - 2; x++) {
          const p = first[y * width + x], q = second[(y + dy) * width + x + dx];
          aa += p * p; bb += q * q; ab += p * q;
          sumA += p; sumB += q; difference += Math.abs(p - q); n++;
        }
      }
      if (metric === "pixel") { largest = Math.max(largest, 1 - difference / n); continue; }
      if (metric === "ncc") { aa -= sumA * sumA / n; bb -= sumB * sumB / n; ab -= sumA * sumB / n; }
      if (aa > Number.EPSILON && bb > Number.EPSILON) largest = Math.max(largest, ab / Math.sqrt(aa * bb));
    }
  }
  return Math.max(-1, Math.min(1, largest));
}

export type Pair = {
  first: number; second: number;
  regions: Record<Region, { edges: number | null; ncc: number | null; pixel: number | null }>;
};

export function compareFrames(frames: DeckFrame[], alternatives = false): Pair[] {
  return frames.flatMap((first, i) => frames.slice(i + 1).map(second => ({
    first: first.index,
    second: second.index,
    regions: Object.fromEntries(REGIONS.map(region => {
      const a = first.features[region], b = second.features[region];
      return [region, { edges: similarity(a, b), ncc: alternatives ? similarity(a, b, "ncc") : null,
        pixel: alternatives ? similarity(a, b, "pixel") : null }];
    })) as Pair["regions"],
  })));
}

export function calibrate(pairs: Pair[], truth: Record<number, Truth>): Calibration | null {
  const positives: number[] = [], negatives: number[] = [];
  const aux = { title: { same: [] as number[], different: [] as number[] }, union: { same: [] as number[], different: [] as number[] } };
  for (const pair of pairs) {
    const a = truth[pair.first], b = truth[pair.second];
    if (!a || !b || pair.regions.commander.edges == null) continue;
    const same = a.commander === b.commander;
    if (!same || a.round !== b.round) {
      for (const region of ["title", "union"] as const) {
        const score = pair.regions[region].edges;
        if (score != null) aux[region][same ? "same" : "different"].push(score);
      }
    }
    if (!same) {
      negatives.push(pair.regions.commander.edges);
    } else if (a.round !== b.round) {
      positives.push(pair.regions.commander.edges);
    }
  }
  if (!positives.length || !negatives.length) return null;
  const low = Math.min(...positives), high = Math.max(...negatives);
  if (low <= high) return null;
  const auxiliary: Calibration["auxiliary"] = {};
  for (const region of ["title", "union"] as const) {
    const { same, different } = aux[region];
    if (!same.length || !different.length) continue;
    const minSame = Math.min(...same), maxDifferent = Math.max(...different);
    if (minSame > maxDifferent) auxiliary[region] = (minSame + maxDifferent) / 2;
  }
  return { threshold: (low + high) / 2, margin: (low - high) / 2, auxiliary };
}

export function groupFrames(frames: DeckFrame[], pairs: Pair[], calibration: Calibration | null, playerCount = 8) {
  const counts = [1, 2, 3, 4, 5].map(round => frames.filter(item => item.round === round).length);
  const multiplicity = new Map<string, number>();
  for (const frame of frames) if (frame.digest) multiplicity.set(frame.digest, (multiplicity.get(frame.digest) ?? 0) + 1);
  const duplicates = frames.filter(frame => (multiplicity.get(frame.digest) ?? 0) > 1).map(frame => frame.index);
  const blocked = new Set(duplicates);
  const anchors = frames.filter(frame => frame.round === 1 && !frame.issues.length && !blocked.has(frame.index));
  const reviews: Record<number, string> = {};
  for (const frame of frames) {
    if (blocked.has(frame.index)) reviews[frame.index] = "同じファイルが重複";
    else if (frame.issues.length) reviews[frame.index] = frame.issues.join("、");
    else if (!frame.round) reviews[frame.index] = "ROUND要確認";
  }

  // Missing or duplicate round-1 anchors invalidate the reference set.
  if (!calibration || playerCount < 2 || anchors.length !== playerCount) {
    for (const frame of frames) reviews[frame.index] ??= !calibration ? "類似度を未校正" : "ROUND 01の基準画像に不足または重複";
    return { counts, duplicates, groups: [] as (number | null)[][], reviews };
  }
  const lookup = new Map(pairs.map(pair => [pairKey(pair.first, pair.second), pair.regions]));
  const compare = (a: number, b: number) => lookup.get(pairKey(a, b));
  const groupCandidates = anchors.map(anchor => ({
    anchor,
    rounds: Array.from({ length: 5 }, () => [] as number[]),
  }));
  function compatible(a: number, b: number) {
    const regions = compare(a, b);
    if (!regions || regions.commander.edges == null || regions.commander.edges < calibration!.threshold) return false;
    return (["title", "union"] as const).every(region => {
      const min = calibration!.auxiliary[region], score = regions[region].edges;
      return min == null || score == null || score >= min;
    });
  }

  for (const frame of frames) {
    if (!frame.round || frame.round === 1 || reviews[frame.index]) continue;
    const ranked = groupCandidates.map((group, index) => ({
      index, score: compare(frame.index, group.anchor.index)?.commander.edges ?? -1,
    })).sort((a, b) => b.score - a.score);
    const [winner, second] = ranked;
    if (winner.score - second.score < calibration.margin || !compatible(frame.index, anchors[winner.index].index)) {
      reviews[frame.index] = "候補差またはグループ整合性が不十分";
    } else {
      groupCandidates[winner.index].rounds[frame.round - 1].push(frame.index);
    }
  }

  const groups = groupCandidates.map(({ anchor, rounds }) => {
    const row = [anchor.index, ...rounds.slice(1).map(round => {
      if (round.length > 1) for (const index of round) reviews[index] = "同じ指揮官候補とROUNDが重複";
      return round.length === 1 ? round[0] : null;
    })];
    const members = row.filter((id): id is number => id != null);
    if (!members.every((a, i) => members.slice(i + 1).every(b => compatible(a, b)))) {
      for (const index of members.slice(1)) reviews[index] = "グループ内の相互比較が不一致";
      return [anchor.index, null, null, null, null];
    }
    return row;
  });
  return { counts, duplicates, groups, reviews };
}

function pairKey(a: number, b: number) {
  return Math.min(a, b) + ":" + Math.max(a, b);
}
