import assert from "node:assert/strict";
import test from "node:test";
import { applyRecheck, recheckTargets, resultSlots, type BulkDeckReview } from "../src/lib/bulkDeckDraft.ts";
import type { BulkDeckAnalysisResult } from "../src/hooks/useBulkDeckAnalysis";

function fixture(): BulkDeckReview {
  const batch = [1, 2, 2, 3, 4, 5].map((playerId, cell) => ({
    playerId, cell, file: new File([], `image-${cell}.png`), targetNumber: playerId, round: cell === 2 ? 2 as const : 1 as const,
  }));
  const success = (cell: number): BulkDeckAnalysisResult => ({
    status: "success", detectedRound: batch[cell].round,
    team: { team_number: batch[cell].round, characters: [null, 10, null, 11, 9999].map(id => ({ id, collection_level: "sr_15" })) },
  });
  return { batch, results: Object.fromEntries(batch.map(({ cell }) => [cell, success(cell)])), edits: {}, confirmed: {} };
}

test("recheck targets only verified, untouched unknown slots on other players", () => {
  const review = fixture();
  review.edits[1] = { 0: { id: 12, collection_level: "none" } };
  review.confirmed[3] = true;
  review.edits[4] = { 1: { id: 100, collection_level: "none" } };
  review.results[5] = { ...review.results[5]!, detectedRound: null } as BulkDeckAnalysisResult;
  assert.deepEqual(recheckTargets(review, 1, 100).map(({ entry, positions }) => [entry.cell, positions]), [[1, [3]], [2, [1, 3]]]);
});

test("recheck leaves ambiguous, edited and replaced slots alone while preserving collection level", () => {
  const review = fixture();
  const matches = recheckTargets(review, 1, 100).map(target => ({ ...target, positions: [1] }));
  review.edits[4] = { 0: { id: 21, collection_level: "r_5" } };
  review.results[5] = { ...review.results[5]! };
  const next = applyRecheck(review, matches, 100);
  assert.equal(next[1], undefined);
  assert.equal(next[2], undefined);
  assert.equal(next[5], undefined);
  assert.deepEqual(next[4]?.[0], review.edits[4]?.[0]);
  assert.deepEqual(resultSlots(review.results[3], next[3])[0], { id: 100, collection_level: "sr_15" });
  assert.equal(resultSlots({ ...review.results[3]! }, next[3])[0].id, null);
  assert.equal(next[3]?.[0]?.rechecked, review.results[3]);
});
