import type { Calibration } from "./bulkDeckGrouping";
import type { DeckImageProfile } from "./bulkDeckImage";

// Profile validated on the supplied portrait capture layout. Coordinates are
// relative to the detected panel, so its pixel size can vary.
const panel = [70, 1247, 1061, 549] as const;
const preview = [70, 840, 1061, 956] as const;
type Box = readonly [number, number, number, number];
function relative(box: Box, origin: Box): [number, number, number, number] {
  return [
    (box[0] - origin[0]) / origin[2], (box[1] - origin[1]) / origin[3],
    box[2] / origin[2], box[3] / origin[3],
  ];
}

export const BULK_DECK_PROFILE: DeckImageProfile = {
  preview: relative(preview, panel),
  roundTop: [0, .14],
  panelAspect: [1.85, 2.02],
  regions: {
    commander: relative([248, 1128, 307, 40], preview),
    title: relative([229, 1035, 289, 66], preview),
    union: relative([246, 1170, 225, 34], preview),
  },
};

// Midpoints and half-gap from the labelled calibration subset (4 commanders).
// The other 4 commanders were held out from this threshold calculation.
export const BULK_DECK_CALIBRATION: Calibration = {
  threshold: 0.828290101298491,
  margin: 0.16372779270502646,
  auxiliary: { title: 0.801606064749075, union: 0.8386699161736295 },
};
