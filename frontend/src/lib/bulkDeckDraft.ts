import type { RegistrationTeamCharacter } from "./deckRegistration";
import type { BulkDeckAnalysisResult, BulkDeckAssignment } from "../hooks/useBulkDeckAnalysis";

export type SlotEdit = Pick<RegistrationTeamCharacter, "id" | "collection_level">;
export type SlotEdits = Partial<Record<number, SlotEdit & { rechecked?: BulkDeckAnalysisResult }>>;
export type BulkDeckReview = {
  batch: readonly BulkDeckAssignment[];
  results: Partial<Record<number, BulkDeckAnalysisResult>>;
  edits: Partial<Record<number, SlotEdits>>;
  confirmed: Partial<Record<number, boolean>>;
};
type RecheckBatchItem = { entry: BulkDeckAssignment; result: BulkDeckAnalysisResult; positions: number[] };

export const EMPTY_SLOT = 9999;

export function normalizeSlot(slot: SlotEdit): SlotEdit {
  return { id: slot.id, collection_level: slot.id === EMPTY_SLOT ? null : slot.collection_level ?? "unknown" };
}

export function resultSlots(result: BulkDeckAnalysisResult | undefined, edits: SlotEdits | undefined): SlotEdit[] {
  return Array.from({ length: 5 }, (_, position) => {
    const edit = edits?.[position];
    const current = !edit?.rechecked || edit.rechecked === result ? edit : undefined;
    return normalizeSlot(current ??
      (result?.status === "success" ? result.team.characters[position] : undefined) ?? { id: null, collection_level: "unknown" });
  });
}

export function unresolved(slot: SlotEdit, known: ReadonlySet<number>) {
  return slot.id == null || (slot.id !== EMPTY_SLOT && (!known.has(slot.id) || !slot.collection_level || slot.collection_level === "unknown"));
}

function playersWithCharacter(review: BulkDeckReview, characterId: number) {
  return new Set(review.batch.filter(entry =>
    resultSlots(review.results[entry.cell], review.edits[entry.cell]).some(slot => slot.id === characterId)
  ).map(entry => entry.playerId));
}

export function recheckTargets(review: BulkDeckReview, sourcePlayerId: number, characterId: number): RecheckBatchItem[] {
  const occupied = playersWithCharacter(review, characterId);
  return review.batch.flatMap(entry => {
    const result = review.results[entry.cell];
    if (entry.playerId === sourcePlayerId || occupied.has(entry.playerId) || review.confirmed[entry.cell] ||
        result?.status !== "success" || result.detectedRound !== entry.round) return [];
    const positions = result.team.characters.flatMap((slot, position) =>
      slot.id == null && !review.edits[entry.cell]?.[position] ? [position + 1] : []);
    return positions.length ? [{ entry, result, positions }] : [];
  });
}

export function applyRecheck(review: BulkDeckReview, matches: RecheckBatchItem[], characterId: number) {
  const occupied = playersWithCharacter(review, characterId);
  const fresh = new Set(review.batch);
  const hits = matches.flatMap(({ entry, result, positions }) => {
    if (!fresh.has(entry) || review.confirmed[entry.cell] || review.results[entry.cell] !== result ||
        result.status !== "success" || occupied.has(entry.playerId)) return [];
    return positions.flatMap(number => {
      const position = number - 1;
      const original = result.team.characters[position];
      return original?.id === null && !review.edits[entry.cell]?.[position] ? [{ entry, position, original, result }] : [];
    });
  });
  const hitsByPlayer = new Map<number, number>();
  for (const { entry } of hits) hitsByPlayer.set(entry.playerId, (hitsByPlayer.get(entry.playerId) ?? 0) + 1);
  const next = { ...review.edits };
  for (const { entry, position, original, result } of hits) {
    if (hitsByPlayer.get(entry.playerId) !== 1) continue;
    next[entry.cell] = { ...next[entry.cell], [position]: {
      ...normalizeSlot({ id: characterId, collection_level: original.collection_level }), rechecked: result,
    } };
  }
  return next;
}
