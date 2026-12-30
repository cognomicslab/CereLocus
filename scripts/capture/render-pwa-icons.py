"""Render the F1 artwork with Pillow and return the compact inline icon on stdout."""

import base64
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
ASSETS = Path(__file__).resolve().parent / "assets"
OUTPUT = ROOT / "public" / "icons"
PAPER = "#f2efe5"
LANCZOS = Image.Resampling.LANCZOS


def rounded_icon(artwork, size, radius):
    # Remove 4.5% from each side and supersample the curved alpha boundary.
    trim = round(artwork.width * 0.045)
    bounds = (trim, trim, artwork.width - trim, artwork.height - trim)
    icon = artwork.crop(bounds).resize((size, size), LANCZOS)
    mask = Image.new("L", (size * 4, size * 4))
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, mask.width - 1, mask.height - 1), radius=radius * 4, fill=255
    )
    icon.putalpha(mask.resize(icon.size, LANCZOS))
    return icon


def opaque_icon(cutout, size, scale):
    icon = Image.new("RGB", (size, size), PAPER)
    width = round(size * scale)
    mark = cutout.resize((width, width), LANCZOS)
    offset = (size - width) // 2
    icon.paste(mark, (offset, offset), mark)
    return icon


def main():
    OUTPUT.mkdir(exist_ok=True, parents=True)
    artwork = Image.open(ASSETS / "logo-cerelocus-f1.png").convert("RGB")
    cutout = Image.open(ASSETS / "logo-cerelocus-f1-cutout.png").convert("RGBA")
    for size, radius in [(512, 112), (192, 42)]:
        rounded_icon(artwork, size, radius).save(OUTPUT / f"icon-{size}.png", optimize=True)
    opaque_icon(cutout, 512, 0.82).save(OUTPUT / "icon-maskable-512.png", optimize=True)
    opaque_icon(cutout, 180, 0.92).save(OUTPUT / "apple-touch-icon.png", optimize=True)
    favicon = cutout.resize((64, 64), LANCZOS)
    favicon.save(OUTPUT / "favicon-64.png", optimize=True)
    cutout.resize((96, 96), LANCZOS).save(OUTPUT / "brand-mark-96.png", optimize=True)

    # Quantize only the embedded copies to keep the standalone HTML compact.
    buffer = BytesIO()
    favicon.quantize(colors=128).save(buffer, "PNG", optimize=True)
    print(base64.b64encode(buffer.getvalue()).decode("ascii"))


if __name__ == "__main__":
    main()
