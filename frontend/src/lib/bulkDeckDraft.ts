import type { RegistrationTeamCharacter } from "./deckRegistration";
import type { BulkDeckAnalysisResult } from "../hooks/useBulkDeckAnalysis";

export type SlotEdit = Pick<RegistrationTeamCharacter, "id" | "collection_level">;
export type SlotEdits = Partial<Record<number, SlotEdit>>;

export const EMPTY_SLOT = 9999;

export function normalizeSlot(slot: SlotEdit): SlotEdit {
  return { id: slot.id, collection_level: slot.id === EMPTY_SLOT ? null : slot.collection_level ?? "unknown" };
}

export function resultSlots(result: BulkDeckAnalysisResult | undefined, edits: SlotEdits | undefined): SlotEdit[] {
  return Array.from({ length: 5 }, (_, position) => normalizeSlot(edits?.[position] ??
    (result?.status === "success" ? result.team.characters[position] : undefined) ?? { id: null, collection_level: "unknown" }));
}

export function unresolved(slot: SlotEdit, known: ReadonlySet<number>) {
  return slot.id == null || (slot.id !== EMPTY_SLOT && (!known.has(slot.id) || !slot.collection_level || slot.collection_level === "unknown"));
}
