export type BulkDeckPhase = "initial" | "best8" | "final";

export const BULK_DECK_PHASE_LABELS = {
  initial: "初回",
  best8: "ベスト8",
  final: "決勝前",
} as const;

export function bulkDeckQuery(phase: BulkDeckPhase, revision?: string) {
  const query = new URLSearchParams();
  if (phase !== "initial") {
    query.set("phase", phase);
    if (revision != null) query.set("revision", revision);
  }
  return query;
}
