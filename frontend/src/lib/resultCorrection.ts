export type InvalidatedResults = Record<string, number>;

export type ResultCorrectionState = {
  revision_id: number | null;
  winner_id: number | null;
  dependent_results?: InvalidatedResults;
  result_needs_review?: boolean;
  result_needs_reregistration?: boolean;
};

export function invalidatedByWinner(
  current: ResultCorrectionState | undefined, winnerChanged: boolean,
): InvalidatedResults {
  if (!current?.winner_id || (current.revision_id && !winnerChanged)) return {};
  return current.dependent_results ?? {};
}

export function resultAction(state?: Pick<ResultCorrectionState, "result_needs_review" | "result_needs_reregistration">) {
  if (state?.result_needs_reregistration) return "resultCorrection.reregister";
  if (state?.result_needs_review) return "resultCorrection.review";
  return null;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

export function resultMatchLabel(key: string, t: Translate) {
  const [stage, slot] = key.split(":").map(Number);
  const perGroup = stage >= 16 ? stage / 16 : 0;
  const group = perGroup ? `GROUP ${String(Math.floor((slot - 1) / perGroup) + 1).padStart(2, "0")} · ` : "";
  const number = perGroup ? (slot - 1) % perGroup + 1 : slot;
  return `${group}${t("bulkMatch.stage" + stage)}${stage === 2 ? "" : " · " + t("bulkMatch.matchNumber", { number })}`;
}

export function correctionWarning(keys: string[], t: Translate) {
  return t("resultCorrection.warning", { matches: keys.map(key => resultMatchLabel(key, t)).join("\n") });
}
