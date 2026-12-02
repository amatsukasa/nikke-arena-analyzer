export type BulkDeckPhase = "initial" | "best8" | "final";

const BULK_DECK_PHASE_LABELS = {
  initial: "初回",
  best8: "ベスト8",
  final: "決勝前",
} as const;

export function bulkDeckPhaseLabel(phase: BulkDeckPhase, champion: boolean) {
  return BULK_DECK_PHASE_LABELS[champion && phase === "initial" ? "best8" : phase];
}

export function bulkDeckQuery(phase: BulkDeckPhase, revision?: string) {
  const query = new URLSearchParams();
  if (phase !== "initial") {
    query.set("phase", phase);
    if (revision != null) query.set("revision", revision);
  }
  return query;
}
