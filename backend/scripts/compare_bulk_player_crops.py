"""Create a private, offline before/after crop review outside the repository."""
import argparse
import html
import json
import mimetypes
from pathlib import Path

from PIL import Image, ImageDraw

from services.bracket_image import crop, load_screenshot, outer_regions, refined_regions


def samples_in(folder):
    for path in sorted(folder.iterdir()):
        mime = mimetypes.guess_type(path)[0]
        if path.is_file() and mime in {"image/png", "image/jpeg", "image/webp"}:
            yield path, mime


def overlay(rgb, sections, target):
    image = Image.fromarray(rgb)
    draw = ImageDraw.Draw(image)
    for position, anchor, card, icon, name in sections:
        for box, color in ((card, "#00caff"), (icon, "#ff496c"), (name, "#a1ff57")):
            draw.rectangle(box, outline=color, width=3)
        x, y = anchor
        draw.line((x-5, y, x+5, y), fill="#00caff", width=2)
        draw.line((x, y-5, x, y+5), fill="#00caff", width=2)
        draw.text((card[0], card[1]-15), str(position), fill="white", stroke_width=2, stroke_fill="black")
    image.save(target)


def render(samples, output):
    backend = Path(__file__).resolve().parents[1]
    project = backend.parent if (backend.parent / ".git").exists() else backend
    if output.resolve().is_relative_to(project):
        raise SystemExit("Write private artifacts outside the repository.")
    output.mkdir(parents=True, exist_ok=True)
    report = {}
    reference = {}
    images = []
    for num, (path, mime) in enumerate(samples_in(samples), 1):
        rgb = load_screenshot(path.read_bytes(), mime)
        current = list(outer_regions(rgb))
        improved = refined_regions(rgb)
        before = [
            (position, ((icon[0]+icon[2])//2, (icon[1]+icon[3])//2),
             (min(icon[0], name[0]), min(icon[1], name[1]), max(icon[2], name[2]), max(icon[3], name[3])), icon, name)
            for position, _, _, icon, name in current
        ]
        overlay(rgb, before, output / f"{num:02d}-before.png")
        overlay(rgb, [(r.position, r.anchor, r.card, r.icon, r.name) for r in improved], output / f"{num:02d}-after.png")
        report[path.name] = []
        reference[path.name] = []
        table = []
        for old, new in zip(before, improved, strict=True):
            pos, anchor, card, icon, name = old
            assert pos == new.position and anchor == new.anchor or (
                pos == new.position and max(abs(a-b) for a,b in zip(anchor,new.anchor)) <= 1
            )
            row = {"position": pos, "side": new.side, "row": new.row,
                   "before": {"card": card, "icon": icon, "name": name}, "after": {
                       "card": new.card, "icon": new.icon, "name": new.name,
                       "icon_detected": new.icon_detected, "name_detected": new.name_detected}}
            report[path.name].append(row)
            reference[path.name].append({"position": pos, "name": None, "icon_box": None, "name_box": None})
            tags = []
            for label, box in (("icon-before", icon), ("icon-after", new.icon),
                               ("name-before", name), ("name-after", new.name)):
                filename = f"{num:02d}-{pos}-{label}.png"
                Image.fromarray(crop(rgb, box)).save(output / filename)
                tags.append(f'<td><img alt="{label}" src="{filename}"></td>')
            quality = f'{"icon" if new.icon_detected else "icon review"} / {"name" if new.name_detected else "name review"}'
            table.append(f'<tr><th>{pos}</th>{"".join(tags)}<td>{quality}</td></tr>')
        images.append(f'<section><h2>{html.escape(path.name)}</h2>'
                      f'<a href="{num:02d}-before.png">変更前</a> · <a href="{num:02d}-after.png">変更後</a>'
                      f'<div><img class="whole" src="{num:02d}-before.png"><img class="whole" src="{num:02d}-after.png"></div>'
                      '<table><tr><th>枠</th><th>アイコン前</th><th>アイコン後</th><th>名前前</th><th>名前後</th>'
                      '<th>検出根拠</th></tr>' + "".join(table) + "</table></section>")
    for name, data in (("rectangles.json", report), ("reference-template.json", reference)):
        (output / name).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    (output / "index.html").write_text(
        '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
        '<title>指揮官切り出し比較</title><style>body{font:1rem system-ui;margin:2rem;background:#131923;color:#fff}'
        'a{color:#aef}section{padding:1rem;border-top:1px solid #aaa}img{max-width:270px;max-height:110px;vertical-align:middle}'
        '.whole{width:45%;max-width:none;max-height:670px;object-fit:contain}th,td{padding:.35rem;text-align:left}</style>'
        '<h1>初戦8枠の切り出し比較</h1><p>水色は位置・カード、赤はアイコン、緑は名前の領域です。</p>'
        + "".join(images), encoding="utf-8")
    print(f"images={len(report)} slots={sum(map(len, report.values()))}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(args.samples, args.output)


if __name__ == "__main__":
    main()
