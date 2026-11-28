"""Measure local OCR without printing names or writing any images."""

import argparse
import json
import mimetypes
from pathlib import Path
from time import monotonic
import unicodedata

from services.bracket_image import analyze_bracket, BracketImageError


def canonical_name(text):
    return unicodedata.normalize("NFC", text).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", type=Path)
    parser.add_argument("--reference", type=Path, help="Private JSON mapping each filename to the eight names in position order")
    parser.add_argument("--language", default="jpn+eng")
    parser.add_argument("--variant", choices=("auto", "threshold", "inverted", "plain"), default="auto")
    options = parser.parse_args()
    reference = json.loads(options.reference.read_text(encoding="utf-8-sig")) if options.reference else {}
    for path in sorted(options.samples.iterdir()):
        mime = mimetypes.guess_type(path)[0]
        if not path.is_file() or mime not in {"image/jpeg", "image/png", "image/webp"}:
            continue
        start = monotonic()
        try:
            data = analyze_bracket(path.read_bytes(), mime, options.language, variant=options.variant)
        except BracketImageError:
            print(f"{path.name}: layout rejected", flush=True)
            continue
        elapsed = monotonic() - start
        slots = data["slots"]
        candidate_sets = [[item["text"] for item in slot["candidates"]] for slot in slots]
        unread = sum(not options for options in candidate_sets)
        timeouts = sum(slot["timeouts"] for slot in slots)
        expected = reference.get(path.name)
        metrics = f"candidate={len(slots) - unread} unread={unread} timeouts={timeouts}"
        if isinstance(expected, list) and len(expected) == len(slots) and all(isinstance(name, str) for name in expected):
            exact = sum(any(canonical_name(text) == canonical_name(name) for text in options)
                        for options, name in zip(candidate_sets, expected))
            metrics += f" exact_in_candidates={exact} wrong={len(slots) - unread - exact}"
        rows = [slots[index]["icon_box"][1] for index in (0, 1, 4, 5)]
        print(f"{path.name}: {data['width']}x{data['height']} slots={len(slots)} y={rows} {metrics} seconds={elapsed:.2f}",
              flush=True)


if __name__ == "__main__":
    main()
