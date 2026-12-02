"""Builds the store images from the raw frames that tests/browser/storemedia.py takes from the built Chrome extension.

    python3 store-assets/make_assets.py RAWDIR [OUTDIR]

OUTDIR defaults to this folder. Needs Pillow, node, rsvg-convert and cwebp, and the JetBrains Mono font files (FONT_DIR below).
Every picture of the extension in these images is a real capture; the only things drawn here are the frame, the words and the
social card. Output: four 1280x800 screenshots, the Chrome promo tile and marquee, the 128 pixel icon, the social card
(1200x630, WebP) and a SHA256SUMS file.
"""
import hashlib
import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = "/usr/share/fonts/truetype/jetbrains-mono"
BLACK, RED, RED_BOLD, STEEL, WHITE, LINE = (0, 0, 0), (162, 30, 44), (204, 42, 54), (139, 148, 158), (255, 255, 255), (42, 42, 42)


def font(weight, size):
    return ImageFont.truetype(os.path.join(FONT_DIR, "JetBrainsMono-%s.ttf" % weight), size)


def runs(draw, xy, parts, fnt):
    x, y = xy
    for text, colour in parts:
        draw.text((x, y), text, font=fnt, fill=colour)
        x += fnt.getlength(text)


def cut(raw, box, size):
    return raw.crop(box).convert("RGB").resize(size, Image.LANCZOS)


def framed(canvas, picture, xy):
    canvas.paste(picture, xy)
    ImageDraw.Draw(canvas).rectangle([xy[0] - 1, xy[1] - 1, xy[0] + picture.width, xy[1] + picture.height], outline=LINE)


def site_count():
    """How many sites the extension's own table lists."""
    core = os.path.join(HERE, "..", "src", "js", "core.js")
    out = subprocess.run(["node", "-e", "process.stdout.write(String(require(process.argv[1]).SITES.length))", core], check=True, capture_output=True, text=True)
    return int(out.stdout)


# name, raw frame, crop box on the raw frame (aspect 1168:574), headline parts, sub line
SHOTS = [
    ("shot-1-check", "check", (270, 0, 2285, 990),
     [("Any link, ", WHITE), ("explained", RED_BOLD)],
     "The check page shows the rule, the instance and the tracking it removes."),
    ("shot-2-instances", "options", (440, 40, 2100, 856),
     [("Pick the front end for ", WHITE), ("each site", RED_BOLD)],
     "Auto, Fixed or Random, or add an address of your own."),
    ("shot-3-failover", "failover", (640, 200, 1800, 770),
     [("A dead front end is ", WHITE), ("skipped", RED_BOLD)],
     "It asks the front end first, and offers Try another or the original."),
    ("shot-4-setup", "setup", (320, 260, 2240, 1203),
     [("Two steps, both ", WHITE), ("optional", RED_BOLD)],
     "Reading the front ends' answers and the extra sites each ask first, from a button."),
    ("shot-5-custom-redirects", "custom", (300, 100, 2300, 1083),
     [("Add ", WHITE), ("any site", RED_BOLD), (" you name", WHITE)],
     "Custom redirects: up to 50, each with its own switch and its own permission."),
]


def shot(raw_dir, out, name, frame, box, head, sub):
    c = Image.new("RGB", (1280, 800), BLACK)
    d = ImageDraw.Draw(c)
    d.rectangle([0, 0, 1279, 799], outline=RED, width=2)
    runs(d, (56, 42), head, font("ExtraBold", 42))
    d.text((56, 104), sub, font=font("Regular", 19), fill=STEEL)
    d.line([(56, 148), (1224, 148)], fill=RED, width=1)
    framed(c, cut(Image.open(os.path.join(raw_dir, frame + ".png")), box, (1168, 574)), (56, 172))
    c.save(os.path.join(out, name + ".png"), optimize=True)


def promo(raw_dir, out):
    c = Image.new("RGB", (440, 280), BLACK)
    d = ImageDraw.Draw(c)
    d.rectangle([0, 0, 439, 279], outline=RED, width=2)
    d.text((22, 28), "Privacy", font=font("ExtraBold", 34), fill=WHITE)
    d.text((22, 70), "Please", font=font("ExtraBold", 34), fill=RED_BOLD)
    for i, word in enumerate(("Open-source", "front ends")):
        d.text((24, 176 + i * 28), word, font=font("Bold", 19), fill=WHITE if i == 0 else RED_BOLD)
    framed(c, cut(Image.open(os.path.join(raw_dir, "popup.png")), (0, 0, 680, 700), (222, 229)), (196, 26))
    c.save(os.path.join(out, "promo-440x280.png"), optimize=True)


def marquee(raw_dir, out):
    c = Image.new("RGB", (1400, 560), BLACK)
    d = ImageDraw.Draw(c)
    d.rectangle([0, 0, 1399, 559], outline=RED, width=3)
    d.text((72, 50), "Privacy", font=font("ExtraBold", 108), fill=WHITE)
    d.text((72, 168), "Please", font=font("ExtraBold", 108), fill=RED_BOLD)
    d.line([(76, 310), (560, 310)], fill=RED, width=1)
    lines = ("Links open on open-source front ends.", "%d sites, each with its own switch." % site_count(), "Collects nothing.")
    for i, line in enumerate(lines):
        d.text((76, 336 + i * 44), line, font=font("Regular", 24), fill=WHITE if i == 0 else STEEL)
    framed(c, cut(Image.open(os.path.join(raw_dir, "options.png")), (440, 40, 1579, 1258), (430, 460)), (640, 50))
    framed(c, cut(Image.open(os.path.join(raw_dir, "popup.png")), (0, 0, 680, 1280), (244, 460)), (1100, 50))
    c.save(os.path.join(out, "marquee-1400x560.png"), optimize=True)


def icon(out):
    """The store icon: the artwork at 96 pixels inside 16 transparent pixels on every side, as the Chrome Web Store asks."""
    art = Image.open(os.path.join(HERE, "..", "src", "icons", "icon128.png")).convert("RGBA").resize((96, 96), Image.LANCZOS)
    c = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    c.paste(art, (16, 16), art)
    c.save(os.path.join(out, "icon-128.png"), optimize=True)


SOCIAL = """<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#000"/>
<rect x="1" y="1" width="1198" height="628" fill="none" stroke="#2a2a2a" stroke-width="2"/>
<g stroke="#cc2a36" stroke-width="2.5" fill="none">
<polyline points="22,55 22,22 55,22"/><polyline points="1145,22 1178,22 1178,55"/>
<polyline points="22,575 22,608 55,608"/><polyline points="1145,608 1178,608 1178,575"/></g>
<g font-family="monospace" font-size="16" letter-spacing="2" fill="#8b949e">
<circle cx="64" cy="58" r="5" fill="#4ade80"/><text x="80" y="64">PRIVACY PLEASE</text>
<text x="1136" y="64" text-anchor="end">FIREFOX AND CHROME</text></g>
<g font-family="monospace" font-weight="bold">
<text x="64" y="240" font-size="88" letter-spacing="-4" fill="#fff">Same link.</text>
<text x="64" y="340" font-size="88" letter-spacing="-4" fill="#cc2a36">Open-source <tspan fill="#fff">front end.</tspan></text></g>
<line x1="64" y1="392" x2="1136" y2="392" stroke="#a21e2c" stroke-width="1"/>
<g font-family="monospace" font-size="28">
<text x="64" y="466" fill="#8b949e">youtube.com/watch?v=abc123&amp;si=track</text>
<text x="64" y="520" fill="#fff"><tspan fill="#cc2a36" font-weight="bold">front-end.example</tspan>/watch?v=abc123</text></g>
<g font-family="monospace" font-size="18" fill="#8b949e">
<text x="64" y="590">no telemetry, no remote lists</text>
<text x="1136" y="590" text-anchor="end">GPL-3.0</text></g>
</svg>
"""


def social(out):
    svg = os.path.join(out, "social-1200x630.svg")
    png = os.path.join(out, "social-1200x630.png")
    with open(svg, "w") as f:
        f.write(SOCIAL)
    subprocess.run(["rsvg-convert", "-w", "1200", "-h", "630", svg, "-o", png], check=True)
    subprocess.run(["cwebp", "-quiet", "-q", "90", png, "-o", os.path.join(out, "social-1200x630.webp")], check=True)
    os.remove(svg)
    os.remove(png)


def sums(out):
    names = sorted(n for n in os.listdir(out) if n.endswith((".png", ".webp")))
    with open(os.path.join(out, "SHA256SUMS"), "w") as f:
        for n in names:
            f.write("%s  %s\n" % (hashlib.sha256(open(os.path.join(out, n), "rb").read()).hexdigest(), n))


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    raw_dir = os.path.abspath(sys.argv[1])
    out = os.path.abspath(sys.argv[2]) if len(sys.argv) == 3 else HERE
    os.makedirs(out, exist_ok=True)
    for spec in SHOTS:
        shot(raw_dir, out, *spec)
    promo(raw_dir, out)
    marquee(raw_dir, out)
    icon(out)
    social(out)
    sums(out)
    print("wrote", ", ".join(sorted(os.listdir(out))))
