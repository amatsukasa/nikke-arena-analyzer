"""Compare OCR on private screenshots. Writes only aggregate metrics."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import resource
import subprocess
import time
import unicodedata

import cv2
import numpy as np

from scripts.compare_bulk_player_crops import samples_in
from services import bracket_image as bracket


def normal(text):
    return unicodedata.normalize("NFC", text.strip())


def distance(expected, predicted):
    previous = list(range(len(predicted) + 1))
    for number, expected_char in enumerate(expected, 1):
        next_row = [number]
        for index, predicted_char in enumerate(predicted, 1):
            next_row.append(min(next_row[-1] + 1, previous[index] + 1,
                                previous[index-1] + (expected_char != predicted_char)))
        previous = next_row
    return previous[-1]


def iou(a, b):
    overlap = max(0, min(a[2], b[2])-max(a[0], b[0])) * max(0, min(a[3], b[3])-max(a[1], b[1]))
    area = lambda box: (box[2]-box[0])*(box[3]-box[1])
    return overlap / max(1, area(a)+area(b)-overlap)


def valid_box(box, shape):
    return (isinstance(box, list) and len(box) == 4 and all(type(value) is int for value in box)
            and 0 <= box[0] < box[2] <= shape[1] and 0 <= box[1] < box[3] <= shape[0])


class PaddleRecognizer:
    """PP-OCRv5 recognition-only ONNX model with one reused CPU session."""

    def __init__(self, folder):
        import onnxruntime as ort
        import yaml
        config = yaml.safe_load((folder / "inference.yml").read_text(encoding="utf-8"))
        self.chars = [""] + config["PostProcess"]["character_dict"] + [" "]
        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        opts.intra_op_num_threads = opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(folder / "inference.onnx"), sess_options=opts,
                                           providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0]

    def __call__(self, pixels):
        h, w = pixels.shape[:2]
        input_width = self.input.shape[3]
        width = input_width if isinstance(input_width, int) else min(960, max(320, round(48*w/h)))
        resized_width = min(width, max(1, int(np.ceil(48*w/h))))
        image = cv2.resize(pixels[:, :, ::-1], (resized_width, 48)).astype(np.float32)
        image = (image / 127.5 - 1).transpose((2, 0, 1))
        batch = np.zeros((1, 3, 48, width), dtype=np.float32)
        batch[0, :, :, :resized_width] = image
        outputs = self.session.run(None, {self.input.name: batch})[0][0]
        if outputs.shape[-1] not in (len(self.chars), len(self.chars)-1):
            raise RuntimeError("Unexpected model output class count")
        ids = outputs.argmax(axis=1)
        result = "".join(self.chars[idx] for step, idx in enumerate(ids) if idx and (step == 0 or ids[step-1] != idx))
        return [result.strip()] if result.strip() else []


def run(args):
    if args.tessdata:
        os.environ["TESSDATA_PREFIX"] = str(args.tessdata)
    if args.profile != "E":
        tesseract = bracket.pytesseract.pytesseract.tesseract_cmd
        installed = subprocess.check_output([tesseract, "--list-langs"], text=True).splitlines()[1:]
        if not set(args.language.split("+")).issubset(installed):
            raise SystemExit("Requested language model is unavailable.")
    metadata = json.loads(args.reference.read_text(encoding="utf-8-sig")) if args.reference else {}
    if args.profile == "C" and not args.reference:
        raise SystemExit("C requires manually supplied name_box rectangles.")
    start = time.perf_counter()
    paddle = PaddleRecognizer(args.paddle) if args.profile == "E" else None
    model_load = time.perf_counter()-start if paddle else None
    expected_keys = {name for name in ("exact_first", "exact_any", "wrong", "chars", "distance", "labeled",
                                       "unread", "candidates", "timeout_slots", "timeouts", "slots")}
    totals = Counter({key: 0 for key in expected_keys})
    times = []
    per_image = []
    for path, mime in samples_in(args.samples):
        if path.name in args.exclude:
            continue
        rgb = bracket.load_screenshot(path.read_bytes(), mime)
        sha = metadata.get(path.name, [])
        labels = {entry["position"]: entry for entry in sha if isinstance(entry, dict)}
        before = {row[0]: row for row in bracket.outer_regions(rgb)}
        after = {row.position: row for row in bracket.refined_regions(rgb)}
        start = time.perf_counter()
        deadline = time.monotonic() + bracket.OCR_BUDGET
        counts = Counter()
        boxes = {"before_icon": [], "after_icon": [], "before_name": [], "after_name": []}
        for position, old in before.items():
            reference = labels.get(position, {})
            new = after[position]
            if args.profile == "C" and not valid_box(reference.get("name_box"), rgb.shape):
                continue
            for kind, old_box, new_box in (("icon", old[3], new.icon), ("name", old[4], new.name)):
                box = reference.get(kind+"_box")
                if valid_box(box, rgb.shape):
                    boxes["before_"+kind].append(iou(old_box, box))
                    boxes["after_"+kind].append(iou(new_box, box))
            roi = old[4] if args.profile == "A" else reference["name_box"] if args.profile == "C" else new.name
            pixels = bracket.crop(rgb, roi)
            elapsed = time.perf_counter()
            timeouts = 0
            if args.profile in ("A", "B", "C"):
                text, _, timed_out = bracket.read_name(pixels, args.language, "auto", deadline)
                options, timeouts = ([text] if text else []), int(timed_out)
            elif args.profile == "E":
                options = paddle(pixels)
            elif args.psm is None:
                slot_deadline = time.monotonic() + max(0, deadline-time.monotonic())/(9-position)
                result = bracket.name_candidates(pixels, args.language, slot_deadline, bracket.DEFAULT_PROFILES)
                options = [candidate["text"] for candidate in result["candidates"]]
                timeouts = result["timeouts"]
            else:
                try:
                    text, _ = bracket.recognized_text(
                        bracket.ocr_input(pixels, args.preprocessing, scale=args.scale,
                                          interpolation=cv2.INTER_LINEAR if args.linear else cv2.INTER_CUBIC),
                        args.language, args.limit, psm=args.psm, dictionary=args.dictionary,
                    )
                    options = [text] if text else []
                except RuntimeError:
                    options, timeouts = [], 1
            times.append(time.perf_counter()-elapsed)
            counts.update(slots=1, unread=int(not options), candidates=len(options), timeouts=timeouts,
                          timeout_slots=int(timeouts > 0))
            if isinstance(reference.get("name"), str) and reference["name"]:
                expected = normal(reference["name"])
                first = normal(options[0]) if options else ""
                counts.update(labeled=1, chars=len(expected), distance=distance(expected, first),
                              exact_first=int(first == expected),
                              exact_any=int(expected in map(normal, options)),
                              wrong=int(bool(options) and first != expected))
        per_image.append({"file": path.name, **counts, "iou": {
            kind: round(sum(values)/len(values), 4) for kind, values in boxes.items() if values
        }, "seconds": round(time.perf_counter()-start, 3)})
        totals.update(counts)
    if not totals["slots"]:
        raise SystemExit("No comparable slots.")
    return {
        "profile": args.profile, "language": args.language, "psm": args.psm, "tessdata": args.tessdata.name if args.tessdata else "installed",
        "preprocessing": args.preprocessing, "scale": args.scale, "linear": args.linear,
        "dictionary": args.dictionary, "limit": args.limit, "paddle": args.paddle.name if args.paddle else None,
        "counts": dict(totals),
        "exact_first_rate": totals["exact_first"]/totals["labeled"] if totals["labeled"] else None,
        "exact_any_rate": totals["exact_any"]/totals["labeled"] if totals["labeled"] else None,
        "cer_first": totals["distance"]/totals["chars"] if totals["chars"] else None,
        "seconds_per_slot": round(sum(times)/len(times), 4),
        "seconds_per_eight": round(8*sum(times)/len(times), 4),
        "first_slot_seconds": round(times[0], 4),
        "session_load_seconds": round(model_load, 4) if model_load is not None else None,
        "model_bytes": (folder_bytes(args.paddle) if paddle else
                        tessdata_bytes(args.tessdata, args.language)),
        "peak_process_mib": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024, 1),
        "peak_child_mib": round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss/1024, 1),
        "images": per_image,
    }


def folder_bytes(folder):
    return sum(path.stat().st_size for path in folder.iterdir() if path.is_file())


def tessdata_bytes(folder, language):
    packs = folder or Path("/usr/share/tesseract-ocr/5/tessdata")
    paths = [packs / (code + ".traineddata") for code in language.split("+")]
    return sum(path.stat().st_size for path in paths) if all(path.is_file() for path in paths) else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--profile", choices=tuple("ABCDE"), required=True)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--exclude", action="append", default=[])
    parser.add_argument("--language", default="jpn+eng")
    parser.add_argument("--tessdata", type=Path)
    parser.add_argument("--paddle", type=Path)
    parser.add_argument("--psm", type=int, choices=(7, 8, 13))
    parser.add_argument("--preprocessing", default="contrast", choices=("contrast", "inverted", "plain", "threshold", "adaptive"))
    parser.add_argument("--scale", type=float, default=3)
    parser.add_argument("--linear", action="store_true")
    parser.add_argument("--dictionary", action="store_true")
    parser.add_argument("--limit", type=float, default=1.25)
    args = parser.parse_args()
    if args.profile == "E" and args.paddle is None:
        parser.error("E requires --paddle.")
    project = Path(__file__).resolve().parents[1]
    if (project.parent / ".git").exists():
        project = project.parent
    if args.output.resolve().is_relative_to(project):
        parser.error("Store experiment results outside the repository.")
    args.output.write_text(json.dumps(run(args), ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
