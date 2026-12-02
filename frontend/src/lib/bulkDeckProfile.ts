import type { Calibration } from "./bulkDeckGrouping";
import type { AnalysisPanel } from "./deckAnalysisPanel";

// Relative to the blue profile header, with x measured across the full modal.
export const BULK_DECK_HEADER_REGIONS = {
  commander: [178 / 1061, 263 / 382, 307 / 1061, 40 / 382],
  title: [159 / 1061, 170 / 382, 289 / 1061, 66 / 382],
  union: [176 / 1061, 305 / 382, 225 / 1061, 34 / 382],
} as const;

export function findDeckHeaderTop(rgba: Uint8ClampedArray, width: number, panel: AnalysisPanel): number | null {
  const { x, y, width: span } = panel;
  const insets = [.012, .025].map(fraction => Math.max(1, Math.round(span * fraction)));
  const blueAt = (column: number, row: number) => {
    const offset = (row * width + column) * 4;
    const r = rgba[offset], g = rgba[offset + 1], b = rgba[offset + 2];
    return b >= 105 && b >= r + 50 && g >= r + 25;
  };

  // Walk up the blue side rails. Text, emblems and the new line between the
  // profile and ROUND do not affect the rails.
  const limit = Math.max(0, Math.floor(y - span * .56));
  const gap = Math.max(2, Math.round(span * .025));
  let top = y;
  for (let row = y - 1; row >= limit; row--) {
    if (insets.some(inset => blueAt(x + inset, row)) &&
        insets.some(inset => blueAt(x + span - 1 - inset, row))) {
      top = row;
    } else if (top - row > gap) {
      break;
    }
  }
  return top > limit && y - top >= span * .22 ? top : null;
}

// Midpoints and half-gap from the labelled calibration subset (4 commanders).
// The other 4 commanders were held out from this threshold calculation.
export const BULK_DECK_CALIBRATION: Calibration = {
  threshold: 0.828290101298491,
  margin: 0.16372779270502646,
  auxiliary: { title: 0.801606064749075, union: 0.8386699161736295 },
};
