"""Render a social card entirely in memory. Cache at most 12 PNGs per worker."""
from functools import lru_cache
from io import BytesIO
import re

from PIL import Image, ImageDraw, ImageFont, ImageOps


@lru_cache(maxsize=16)
def font(size):
    try:
        return ImageFont.truetype("DejaVuSans-Bold.ttf", size)
    except OSError:
        return ImageFont.load_default(size=size)


def percent(value):
    return "—" if value is None else f"{value:.1f}%"


@lru_cache(maxsize=12)
def render_card(icons, server, season, phase, date, wins, total, overall, attack, defense):
    image = Image.new("RGB", (1200, 630), "#0a1120")
    draw = ImageDraw.Draw(image)
    white, muted, green = "#f3f8ff", "#a0b1ca", "#4aeec1"

    def text(x, y, value, size, color=white, anchor="lm"):
        draw.text((x, y), value, font=font(size), fill=color, anchor=anchor)

    draw.polygon([(675, 0), (1200, 0), (1200, 630), (370, 630)], fill="#101d33")
    for x in range(790, 1240, 28):
        draw.line((x, 0, x - 305, 630), fill="#17263e", width=2)
    draw.rectangle((0, 0, 1199, 6), fill=green)
    for i in range(3):
        x = 52 + 15 * i
        draw.polygon([(x, 70), (x+11, 40), (x+21, 40), (x+10, 70)], fill=green)
    text(122, 55, "NIKKE", 31)
    text(247, 55, "ARENA ANALYZER", 31, green)
    text(1148, 55, "TEAM  /  " + phase.upper(), 23, muted, "rm")

    for i, (cid, path, _) in enumerate(icons):
        x, y = 52 + i * 222, 104
        box = (x, y, x+207, y+207)
        draw.rounded_rectangle(box, radius=22, fill="#1d304e")
        try:
            if not path:
                raise FileNotFoundError
            with Image.open(path) as src:
                crop = ImageOps.fit(src.convert("RGBA"), (208, 208), Image.Resampling.LANCZOS)
            mask = Image.new("L", crop.size, 0)
            ImageDraw.Draw(mask).rounded_rectangle((0, 0, 207, 207), 22, fill=255)
            tile = Image.new("RGB", crop.size, "#1d304e")
            tile.paste(crop, mask=crop.getchannel("A"))
            image.paste(tile, (x, y), mask)
        except (OSError, ValueError):
            text(x+104, y+102, "—" if cid == 9999 else f"ID {cid}", 31, muted, "mm")
        draw.rounded_rectangle(box, radius=22, outline="#506585", width=2)
        draw.rounded_rectangle((x+9, y+159, x+49, y+199), 11, fill="#0a1529")
        text(x+29, y+179, str(i+1), 22, white, "mm")

    text(52, 367, "WIN RATE", 23, muted)
    text(48, 441, percent(overall), 92, green)
    text(54, 516, f"{wins} W   /   {total - wins} L     •     {total} MATCHES", 22)
    for x, title, rate, color in [(548, "ATTACK", attack, "#76beff"), (864, "DEFENSE", defense, "#ff8999")]:
        draw.rounded_rectangle((x, 350, x+283, 530), radius=20, fill="#17263f", outline="#2f4666", width=2)
        text(x+142, 394, title, 22, muted, "mm")
        text(x+142, 463, percent(rate), 51, color, "mm")
    draw.line((52, 559, 1148, 559), fill="#354865", width=2)
    label = re.sub(r"[^\x20-\x7e]", "", season.replace("β", "Beta ")).strip()[:26]
    text(52, 593, "   /   ".join(filter(None, [server, label, date + " UTC", "ALL ORDERS"])), 19, muted)
    text(1148, 593, "nikkeari.cc", 24, green, "rm")
    out = BytesIO()
    image.save(out, format="PNG", compress_level=3)
    return out.getvalue()
