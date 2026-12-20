"""In-memory extraction of the eight first-round cards."""

from base64 import b64encode
from io import BytesIO
import warnings

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

from services.bracket_crop import refine_card

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 12_000_000
FIRST_ROUND_ROWS = np.array([0, 1, 3, 4])


class BracketImageError(ValueError):
    pass


class BracketImageTooLarge(BracketImageError):
    pass


def load_screenshot(raw, mime):
    if len(raw) > MAX_IMAGE_BYTES:
        raise BracketImageTooLarge()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(raw)) as image:
                width, height = image.size
                if (max(width, height) > 6000
                    or width * height > MAX_PIXELS):
                    raise BracketImageTooLarge()
                if ({"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}.get(image.format) != mime
                    or getattr(image, "n_frames", 1) != 1
                    or min(width, height) < 400
                    or image.getexif().get(274, 1) not in (0, 1)):
                    raise BracketImageError()
                return np.asarray(image.convert("RGB"))
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise BracketImageTooLarge() from exc
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise BracketImageError() from exc


def png_payload(image):
    output = BytesIO()
    preview = Image.fromarray(image)
    preview.thumbnail((320, 192), Image.Resampling.LANCZOS)
    preview.save(output, format="PNG")
    return b64encode(output.getvalue()).decode("ascii")


def _dark_portrait_rows(gray, left, unit):
    """Find four paired avatar rows on a dark portrait-mode bracket."""
    height, width = gray.shape
    start, end = round(left - unit * .045), round(left + unit * .045)
    lanes = (gray[:, start:end], gray[:, width-end:width-start])
    radius = max(1, round(unit * .016))
    kernel = np.ones(2 * radius + 1) / (2 * radius + 1)
    signal = np.stack([np.convolve(lane.mean(axis=1), kernel, mode="same") for lane in lanes])
    first_rows = np.arange(round(.27 * height), round(.46 * height))
    expected_pitch = unit * .22
    best_score = -np.inf
    best_rows = None
    for pitch in range(round(expected_pitch * .88), round(expected_pitch * 1.12) + 1):
        rows = first_rows[:, None] + pitch * FIRST_ROUND_ROWS
        gap = round(pitch * .40)
        rows = rows[(rows[:, 0] >= gap) & (rows[:, -1] < min(.88 * height, height - gap))]
        # Compare each avatar lane with the gaps between rows on that side.
        # A strong card on the other side must not hide a missing outer slot.
        contrast = signal[:, rows] - (signal[:, rows - gap] + signal[:, rows + gap]) / 2
        minimum = contrast.min(axis=(0, 2))
        average = contrast.mean(axis=(0, 2))
        valid = (minimum >= 24) & (average >= 38)
        if not valid.any():
            continue
        scores = np.where(valid, average + .7 * minimum, -np.inf)
        index = scores.argmax()
        if scores[index] > best_score:
            best_score = scores[index]
            best_rows = rows[index]
    return best_rows


def _has_portrait_modal(gray):
    """Reject a bright foreground panel that can hide part of the bracket."""
    height, width = gray.shape
    white = (gray >= 200).astype(np.uint8)
    white = cv2.morphologyEx(white, cv2.MORPH_CLOSE, np.ones((5, 5), dtype=np.uint8))
    _, _, regions, _ = cv2.connectedComponentsWithStats(white)
    return any(
        0 < x and x + w < width and w >= .55 * width
        and .12 * height <= h <= .45 * height
        and y >= .18 * height and y + h <= .84 * height
        and area >= .60 * w * h
        for x, y, w, h, area in regions[1:]
    )


def geometry(rgb):
    height, width = rgb.shape[:2]
    if not 0.40 <= width / height <= 2.15:
        return None
    unit = min(width, height * .56)
    left = width / 2 - unit * .405
    small_width = 384
    small_height = round(height * small_width / width)
    gray = cv2.cvtColor(cv2.resize(rgb, (small_width, small_height), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY)
    if width <= height and _has_portrait_modal(gray):
        return None
    light_board = float(np.median(gray[round(.35 * small_height):round(.84 * small_height)])) > 165
    if not light_board and width <= height:
        scale = small_width / width
        rows = _dark_portrait_rows(gray, left * scale, unit * scale)
        if rows is None:
            return None
        return unit, left, rows * height / small_height, light_board
    start = round((left + unit * .064) * small_width / width)
    end = round((left + unit * .20) * small_width / width)
    span = gray[:, start:end].astype(np.float32)
    opposite = gray[:, -end:-start].astype(np.float32)
    strip = (span.mean(axis=1) + opposite.mean(axis=1)) / 2
    if light_board:
        signal = 255 - strip
    else:
        # The central game panel has a vertical gradient. Subtract the
        # neighbouring band outside the first round rather than a global level.
        before = max(0, round((left - unit * .12) * small_width / width))
        after = round((left - unit * .060) * small_width / width)
        background = (gray[:, before:after].mean(axis=1) + gray[:, small_width-after:small_width-before].mean(axis=1)) / 2
        signal = strip - background
    radius = max(1, round(unit * .016 * small_width / width))
    signal = np.convolve(signal, np.ones(2 * radius + 1) / (2 * radius + 1), mode="same")
    expected_pitch = unit * .22 * small_width / width
    best = None
    for pitch in range(round(expected_pitch * .88), round(expected_pitch * 1.12) + 1):
        for first in range(round(.27 * small_height), round(.46 * small_height)):
            centers = first + pitch * FIRST_ROUND_ROWS
            if centers[-1] >= .88 * small_height or (not light_board and first > .35 * small_height):
                continue
            midpoints = first + np.rint(pitch * np.array([.5, 2, 3.5])).astype(int)
            contrast = signal[centers] - (signal[midpoints].mean() if light_board else 0)
            score = float(contrast.mean() + contrast.min() * .45)
            if best is None or score > best[0]:
                best = score, centers, float(contrast.min())
    if best is None or best[0] < (27 if light_board else 48) or best[2] < (10 if light_board else 28):
        return None
    return unit, left, best[1] * height / small_height, light_board


def outer_regions(rgb, *, fit=None):
    fit = fit if fit is not None else geometry(rgb)
    if fit is None:
        raise BracketImageError()
    unit, left, rows, light_board = fit
    width = rgb.shape[1]
    # The app numbers the initial matches, alternating sides before the lower half.
    order = ((False, 0), (False, 1), (True, 0), (True, 1), (False, 2), (False, 3), (True, 2), (True, 3))
    for position, (right, row) in enumerate(order, 1):
        x = width - left if right else left
        y = rows[row]
        half = unit * (.051 if light_board else .047)
        icon_y = y - unit * .018
        icon = (x - half, icon_y - half, x + half, icon_y + half)
        yield position, "right" if right else "left", row + 1, tuple(map(round, icon))


def refined_regions(rgb):
    fit = geometry(rgb)
    if fit is None:
        raise BracketImageError()
    # Leave room for decorated frames on the pre-match board.
    icon_size = round(fit[0] * .142)
    return [refine_card(rgb, *slot, icon_size=icon_size) for slot in outer_regions(rgb, fit=fit)]


def crop(rgb, box):
    x1, y1, x2, y2 = box
    return rgb[y1:y2, x1:x2]


def analyze_bracket(raw, mime):
    rgb = load_screenshot(raw, mime)
    return {
        "width": rgb.shape[1], "height": rgb.shape[0],
        "slots": [
            {"position": region.position, "side": region.side, "row": region.row,
             "icon_box": region.icon, "icon_detected": region.icon_detected,
             "icon": png_payload(crop(rgb, region.icon))}
            for region in refined_regions(rgb)
        ],
    }
