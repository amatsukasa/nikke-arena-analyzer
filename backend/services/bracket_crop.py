"""Refine card crops inside the search window of a first-round slot."""

from dataclasses import dataclass

import cv2
import numpy as np

Box = tuple[int, int, int, int]


@dataclass(frozen=True)
class CardCrop:
    position: int
    side: str
    row: int
    anchor: tuple[int, int]
    card: Box
    icon: Box
    name: Box
    icon_detected: bool
    name_detected: bool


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


def _name_line(gray, x, y, r, light_board):
    """Find a compact line of small white glyphs next to the avatar.

    The plate and its horizontal decorative bands are broader than text.
    Paired light/dark edges around small connected regions carry the evidence.
    """
    h, w = gray.shape
    left = max(0, x + round(r*1.16))
    right = min(w, x + round(r*4.95))
    top = max(0, y - round(r*.88))
    bottom = min(h, y + round(r*.96))
    field = gray[top:bottom, left:right]
    if min(field.shape) < 10:
        return None
    size = max(3, (round(.48*r) // 2)*2 + 1)
    baseline = cv2.morphologyEx(field, cv2.MORPH_OPEN, np.ones((size, size), np.uint8))
    peaks = cv2.subtract(field, baseline)
    mask = ((peaks > 24) & (field > (158 if light_board else 136))).astype(np.uint8)
    _, _, components, _ = cv2.connectedComponentsWithStats(mask)
    votes = np.zeros(len(field), np.float32)
    glyphs = []
    for gx, gy, gw, gh, area in components[1:]:
        if not (.14*r <= gh <= .71*r and 2 <= gw <= 1.42*r and area >= 4):
            continue
        if gy == 0 or gy+gh == len(field):
            continue
        middle = gy + gh//2
        votes[middle] += min(gw, .60*r)
        glyphs.append((gx, gy, gw, gh, middle))
    if len(glyphs) < 3:
        return None
    band = max(2, round(.28*r))
    score = np.convolve(votes, np.ones(2*band+1), mode="same")
    # Prefer the middle of the card only as a tie-breaker.
    score *= 1 - .12*np.abs(np.arange(len(field)) - (y-top))/r
    center = int(score.argmax())
    aligned = [g for g in glyphs if abs(g[4]-center) <= band]
    if len(aligned) < 3 or score[center] < .52*r:
        return None
    pad = max(2, round(.12*r))
    # Keep the plate width even if some glyphs have weak contrast, so uncommon
    # scripts or punctuation are not removed by the connected-component mask.
    return left, top + min(g[1] for g in aligned) - pad, right, top + max(g[1]+g[3] for g in aligned) + pad


def refine_card(rgb, position, side, row, icon, name, light_board):
    height, width = rgb.shape[:2]
    center_x = (icon[0]+icon[2])/2
    center_y = (icon[1]+icon[3])/2
    prior_radius = (icon[2]-icon[0])/2
    # Work at a narrow fixed scale in a lane around this slot. Use the same
    # outward-arc search on both sides by mirroring geometry only.
    card_width = (name[2]-center_x) if side == "left" else (center_x-name[0])
    search = rectangle(
        center_x - (prior_radius*2.25 if side == "left" else card_width+prior_radius*.7),
        center_y - prior_radius*2.0,
        center_x + (card_width+prior_radius*.7 if side == "left" else prior_radius*2.25),
        center_y + prior_radius*2.25, width, height,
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
    local_x, local_y, radius = detected or (*estimate, 24)
    line = _name_line(gray, local_x, local_y, radius, light_board)

    def source_box(box):
        left, top, right, bottom = box
        if flipped:
            left, right = gray.shape[1]-right, gray.shape[1]-left
        return rectangle(x1+left/scale, y1+top/scale, x1+right/scale, y1+bottom/scale, width, height)

    if detected:
        # A small padding retains frames without introducing the neighbouring card.
        half = radius + 1
        icon = source_box((local_x-half, local_y-half, local_x+half, local_y+half))
    if line:
        name = source_box(line)
    card = (min(icon[0], name[0]), min(icon[1], name[1]), max(icon[2], name[2]), max(icon[3], name[3]))
    return CardCrop(position, side, row, (round(center_x), round(center_y)), card, icon, name, bool(detected), bool(line))
