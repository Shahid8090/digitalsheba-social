#!/usr/bin/env python3
"""Generate DigitalSheba PWA icons from the DS mark (same as favicon.svg:
#1b4fb8→#0ea5d8 gradient rounded square, white bold DS). v7.4 PWA.
- icon-192.png / icon-512.png: purpose "any" (rounded corners like favicon)
- icon-192-maskable.png / icon-512-maskable.png: purpose "maskable"
  (full-bleed square, DS glyph inside the central 80% safe zone)
- apple-touch-icon.png: 180x180, full-bleed square (iOS adds its own mask)
"""
from PIL import Image, ImageDraw, ImageFont

BLUE = (27, 79, 184)  # #1b4fb8 premium blue
SKY = (14, 165, 216)  # #0ea5d8 accent
WHITE = (255, 255, 255)
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def make(size, path, rounded, glyph_scale):
    img = Image.new("RGB", (size, size), BLUE)
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * size)
            px[x, y] = tuple(int(BLUE[i] + (SKY[i] - BLUE[i]) * t) for i in range(3))
    d = ImageDraw.Draw(img)
    if rounded:
        # rounded-corner mask, radius ~22% like favicon.svg (rx=14/64)
        mask = Image.new("L", (size, size), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle([0, 0, size, size], radius=int(size * 0.22), fill=255)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(img, (0, 0), mask)
        img = out
        d = ImageDraw.Draw(img)
    f = ImageFont.truetype(BOLD, int(size * glyph_scale))
    d.text((size / 2, size / 2 + size * 0.01), "DS", font=f, fill=WHITE, anchor="mm")
    img.save(path, optimize=True)
    print("saved", path, img.size)


make(192, "/home/hatch/workspace/digitalsheba-social/icon-192.png", True, 0.42)
make(512, "/home/hatch/workspace/digitalsheba-social/icon-512.png", True, 0.42)
make(192, "/home/hatch/workspace/digitalsheba-social/icon-192-maskable.png", False, 0.34)
make(512, "/home/hatch/workspace/digitalsheba-social/icon-512-maskable.png", False, 0.34)
make(180, "/home/hatch/workspace/digitalsheba-social/apple-touch-icon.png", False, 0.42)
