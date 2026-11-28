"""In-memory extraction of the eight first-round cards."""

from base64 import b64encode
import csv
from io import BytesIO, StringIO
import os
import subprocess
import time
import unicodedata
import warnings

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError
import pytesseract

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 12_000_000
OCR_LANGUAGES = ("jpn+eng", "jpn", "eng", "chi_sim", "chi_tra", "kor", "fra")
OCR_BUDGET = 13.0
OCR_PER_LINE_TIMEOUT = 0.8
MIN_OCR_CONFIDENCE = 60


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
                if max(width, height) > 6000 or width * height > MAX_PIXELS:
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


def geometry(rgb):
    height, width = rgb.shape[:2]
    if not 0.40 <= width / height <= 2.15:
        return None
    unit = min(width, height * .56)
    left = width / 2 - unit * .405
    small_width = 384
    small_height = round(height * small_width / width)
    gray = cv2.cvtColor(cv2.resize(rgb, (small_width, small_height), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY)
    start = round((left + unit * .064) * small_width / width)
    end = round((left + unit * .20) * small_width / width)
    span = gray[:, start:end].astype(np.float32)
    opposite = gray[:, -end:-start].astype(np.float32)
    light_board = float(np.median(gray[round(.35 * small_height):round(.84 * small_height)])) > 165
    if not light_board and width <= height:
        return None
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
    offsets = np.array([0, 1, 3, 4])
    for pitch in range(round(expected_pitch * .88), round(expected_pitch * 1.12) + 1):
        for first in range(round(.27 * small_height), round(.46 * small_height)):
            centers = first + pitch * offsets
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


def outer_regions(rgb):
    fit = geometry(rgb)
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
        left_name, right_name = ((x - unit * .219, x - unit * .058) if right
                                 else (x + unit * .058, x + unit * .219))
        name = (left_name, y - unit * .034, right_name, y + unit * .026)
        yield position, "right" if right else "left", row + 1, tuple(map(round, icon)), tuple(map(round, name))


def crop(rgb, box):
    x1, y1, x2, y2 = box
    return rgb[y1:y2, x1:x2]


def ocr_input(rgb, variant):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    gray = cv2.resize(gray, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
    if variant != "plain":
        gray = cv2.bitwise_not(gray)
    if variant == "threshold":
        _, gray = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    return cv2.copyMakeBorder(gray, 12, 12, 12, 12, cv2.BORDER_CONSTANT, value=255)


def recognized_text(image, language, timeout):
    # Pipe private crops to Tesseract so even a hard stop leaves no image file.
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        return "", 0
    try:
        result = subprocess.run(
            [pytesseract.pytesseract.tesseract_cmd, "stdin", "stdout", "-l", language, "--psm", "7",
             "-c", "load_system_dawg=0", "-c", "load_freq_dawg=0", "tsv"],
            input=encoded.tobytes(), capture_output=True, check=True, timeout=timeout,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("OCR timed out") from None
    except (OSError, subprocess.CalledProcessError):
        raise OSError("OCR language or executable unavailable") from None
    entries = csv.DictReader(StringIO(result.stdout.decode("utf-8", errors="replace")), delimiter="\t", quoting=csv.QUOTE_NONE)
    pieces = [(row["text"].strip(), float(row["conf"])) for row in entries if row.get("text") and row.get("conf")]
    pieces = [(word, confidence) for word, confidence in pieces if word and confidence >= 0]
    if not pieces:
        return "", 0
    text = " ".join(word for word, _ in pieces)
    text = "".join(c for c in text if not unicodedata.category(c).startswith("C")).strip()
    return text[:50], round(sum(len(word) * conf for word, conf in pieces) / sum(len(word) for word, _ in pieces))


def read_name(name, language, variant, deadline):
    variants = ("threshold", "inverted", "plain") if variant == "auto" else (variant,)
    text, confidence = "", 0
    timed_out = False
    for preprocessing in variants:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            timed_out = True
            break
        try:
            candidate, score = recognized_text(
                ocr_input(name, preprocessing), language, min(remaining, OCR_PER_LINE_TIMEOUT),
            )
        except RuntimeError:
            timed_out = True
            continue
        if candidate and (not text or score > confidence):
            text, confidence = candidate, score
        if confidence >= MIN_OCR_CONFIDENCE:
            break
    return text, confidence, timed_out


def analyze_bracket(raw, mime, language, *, variant="auto"):
    rgb = load_screenshot(raw, mime)
    regions = list(outer_regions(rgb))
    deadline = time.monotonic() + OCR_BUDGET
    rows = []
    engine_error = False
    for position, side, row, icon_box, name_box in regions:
        name = crop(rgb, name_box)
        text, confidence = "", 0
        if engine_error:
            reason = "language_unavailable"
        else:
            try:
                text, confidence, timed_out = read_name(name, language, variant, deadline)
                if not text:
                    reason = "timeout" if timed_out else "unread"
                else:
                    reason = "low_confidence" if confidence < MIN_OCR_CONFIDENCE else "review"
            except OSError:
                engine_error = True
                reason = "language_unavailable"
        rows.append({"position": position, "side": side, "row": row, "icon_box": icon_box, "name_box": name_box,
                     "icon": png_payload(crop(rgb, icon_box)), "name_image": png_payload(name),
                     "text": text, "confidence": confidence, "reason": reason})
    return {"width": rgb.shape[1], "height": rgb.shape[0], "slots": rows}
