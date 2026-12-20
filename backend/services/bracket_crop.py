"""Locate portrait centers inside first-round slot search windows."""

from dataclasses import dataclass

import cv2
import numpy as np

Box = tuple[int, int, int, int]

# The level badge has a pale border and dark margins on both sides of the
# digits. Ignore the digits so the same template works for every player.
BADGE_TEMPLATE = np.full((22, 50), 70, dtype=np.float32)
BADGE_TEMPLATE[[0, -1], :] = 210
BADGE_TEMPLATE[:, [0, -1]] = 210
BADGE_MASK = np.ones(BADGE_TEMPLATE.shape, dtype=np.uint8)
BADGE_MASK[1:-1, 10:-10] = 0


@dataclass(frozen=True)
class CardCrop:
    position: int
    side: str
    row: int
    icon: Box
    icon_detected: bool


def rectangle(x1, y1, x2, y2, width, height):
    return (
        min(width - 1, max(0, round(x1))),
        min(height - 1, max(0, round(y1))),
        min(width, max(1, round(x2))),
        min(height, max(1, round(y2))),
    )


def _find_avatar(gray, estimate, radius):
    """Measure support for a circular rim on the outer arc of the portrait.

    The attached nameplate obscures the right-hand arc. Agreement across
    sectors avoids locking onto a straight card edge or a bright accessory.
    """
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, 32, 85)
    distance = cv2.distanceTransform(255 - edges, cv2.DIST_L2, 3)
    height, width = gray.shape
    x0, y0 = estimate
    ys, xs = np.mgrid[
        max(1, y0-round(.95*radius)):min(height-1, y0+round(1.20*radius)+1):2,
        max(1, x0-round(.72*radius)):min(width-1, x0+round(.72*radius)+1):2,
    ]
    if not xs.size:
        return None
    angles = np.deg2rad(np.arange(67, 295, 5))
    best = None
    for r in range(max(5, round(radius*.69)), round(radius*1.28)+1, 2):
        xx = np.rint(xs[..., None] + np.cos(angles)*r).astype(int)
        yy = np.rint(ys[..., None] + np.sin(angles)*r).astype(int)
        inside = (xx >= 0) & (xx < width) & (yy >= 0) & (yy < height)
        nearest = distance[yy.clip(0, height-1), xx.clip(0, width-1)]
        on_edge = (nearest <= 1.5) & inside
        sectors = np.stack([part.mean(axis=-1) for part in np.array_split(on_edge, 3, axis=-1)])
        support = sectors.mean(axis=0)
        weakest = sectors.min(axis=0)
        shift = np.hypot(xs-x0, ys-y0)/radius
        score = support + .32*weakest - .09*shift - .10*abs(r/radius-1)
        score[weakest < .24] = -1
        row, col = np.unravel_index(score.argmax(), score.shape)
        if best is None or score[row, col] > best[0]:
            best = (float(score[row, col]), int(xs[row, col]), int(ys[row, col]), r, support[row, col])
    if best is None or best[0] < .62 or best[4] < .60:
        return None
    return best[1:4]


def avatar_center(rgb, side, icon):
    height, width = rgb.shape[:2]
    center_x = (icon[0]+icon[2])/2
    center_y = (icon[1]+icon[3])/2
    prior_radius = (icon[2]-icon[0])/2
    # Work at a narrow fixed scale in a lane around this slot. Use the same
    # outward-arc search on both sides by mirroring geometry only.
    search = rectangle(
        center_x - prior_radius * 2.25, center_y - prior_radius * 2.0,
        center_x + prior_radius * 2.25, center_y + prior_radius * 2.25,
        width, height,
    )
    x1, y1, x2, y2 = search
    scale = 24/prior_radius
    patch = cv2.resize(rgb[y1:y2, x1:x2], None, fx=scale, fy=scale, interpolation=cv2.INTER_LINEAR)
    gray = cv2.cvtColor(patch, cv2.COLOR_RGB2GRAY)
    flipped = side == "right"
    local_center = round((center_x-x1)*scale)
    if flipped:
        gray = cv2.flip(gray, 1)
        local_center = gray.shape[1]-1-local_center
    estimate = local_center, round((center_y-y1)*scale)
    detected = _find_avatar(gray, estimate, 24)

    if detected is None:
        return None
    local_x, local_y, _ = detected
    if flipped:
        local_x = gray.shape[1] - local_x
    return x1 + local_x / scale, y1 + local_y / scale


def badge_center(rgb, icon, unit):
    """Use the badge border as an optional landmark for the portrait above it."""
    height, width = rgb.shape[:2]
    cx = (icon[0] + icon[2]) / 2
    cy = (icon[1] + icon[3]) / 2
    x1, y1 = round(cx - .068 * unit), round(cy - .010 * unit)
    x2, y2 = round(cx + .068 * unit), round(cy + .112 * unit)
    if x1 < 0 or y1 < 0 or x2 > width or y2 > height:
        return None
    # Normalize to a 1000 px board before comparing the badge shape.
    gray = cv2.cvtColor(rgb[y1:y2, x1:x2], cv2.COLOR_RGB2GRAY)
    patch = cv2.resize(gray, (136, 122), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    scores = cv2.matchTemplate(patch, BADGE_TEMPLATE, cv2.TM_SQDIFF, mask=BADGE_MASK)
    error, _, (x, y), _ = cv2.minMaxLoc(scores)
    if error > 55**2 * BADGE_MASK.sum():
        return None
    return x1 + (x + 25) * (x2 - x1) / 136, y1 + y * (y2 - y1) / 122 - .034 * unit


def square_crop(center_x, center_y, icon_size, width, height):
    # Round the origin once and keep the whole square inside the screenshot.
    left = min(width - icon_size, max(0, round(center_x - icon_size / 2)))
    top = min(height - icon_size, max(0, round(center_y - icon_size / 2)))
    return left, top, left + icon_size, top + icon_size
