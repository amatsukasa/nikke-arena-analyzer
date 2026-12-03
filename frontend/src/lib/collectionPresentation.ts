export const COLLECTION_OPTIONS = [
  { value: "none", label: "コレクションなし" },
  { value: "r_0_14", label: "R 0～14" },
  { value: "r_15", label: "R 15" },
  { value: "sr_0_14", label: "SR 0～14" },
  { value: "sr_15", label: "SR 15" },
  { value: "treasure_0_14", label: "宝物 0～14" },
  { value: "treasure_15", label: "宝物 15" },
  { value: "unknown", label: "判定不能" },
] as const;

export function collectionBadgeClass(value?: string | null) {
  if (value?.startsWith("r_")) return "bg-link-surface/70 font-semibold text-link-bright";
  if (value?.startsWith("sr_")) return "bg-analysis-surface/70 font-semibold text-analysis-bright";
  if (value?.startsWith("treasure_")) return "bg-orange-surface/70 font-semibold text-orange-bright";
  return "text-muted";
}

export function collectionSelectClass(value?: string | null) {
  switch (value) {
    case "r_0_14": return "scheme-light border-blue-500 bg-white text-blue-700";
    case "r_15": return "scheme-dark border-blue-500 bg-black text-white";
    case "sr_0_14": return "scheme-light border-purple-500 bg-white text-purple-700";
    case "sr_15": return "scheme-dark border-purple-500 bg-black text-white";
    case "treasure_0_14": return "scheme-light border-orange-500 bg-white text-orange-700";
    case "treasure_15": return "scheme-dark border-orange-500 bg-black text-white";
    case "unknown": return "scheme-light border-red-500 bg-red-50 text-red-700";
    case "none": return "scheme-light border-slate-400 bg-white text-slate-700";
    default: return "border-control-line bg-surface-raised text-muted";
  }
}
