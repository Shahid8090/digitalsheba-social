#!/usr/bin/env python3
"""Generate og-image.png (1200x630) for DigitalSheba social sharing."""
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BLUE = (27, 79, 184)       # #1b4fb8 premium blue
DARK = (15, 30, 61)
GRAY = (84, 101, 127)
WHITE = (255, 255, 255)

img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

# DS logo: blue rounded square with white DS
box = 190
x0, y0 = 90, (H - box) // 2
d.rounded_rectangle([x0, y0, x0 + box, y0 + box], radius=42, fill=BLUE)
f_ds = ImageFont.truetype(BOLD, 104)
d.text((x0 + box / 2, y0 + box / 2 + 4), "DS", font=f_ds, fill=WHITE, anchor="mm")

# Wordmark
tx = x0 + box + 55
f_name = ImageFont.truetype(BOLD, 96)
d.text((tx, H // 2 - 78), "DigitalSheba", font=f_name, fill=BLUE, anchor="lm")

# Tagline
f_tag = ImageFont.truetype(REG, 40)
d.text((tx, H // 2 + 28), "Connect with friends and the world", font=f_tag, fill=DARK, anchor="lm")
d.text((tx, H // 2 + 82), "around you on DigitalSheba.", font=f_tag, fill=DARK, anchor="lm")

# URL at bottom
f_url = ImageFont.truetype(REG, 32)
d.text((tx, H - 78), "digitalsheba.pro.bd", font=f_url, fill=GRAY, anchor="lm")

img.save("/home/hatch/workspace/digitalsheba-social/og-image.png", optimize=True)
print("saved og-image.png")
