"""Compact, orientation-aware descriptors and approximate near-duplicate grouping."""

import io
import math
from collections import defaultdict
from typing import NamedTuple

from PIL import Image, ImageOps

from app.vault import writer


class Descriptor(NamedTuple):
    edges: int
    layout: bytes
    aspect: float


def describe(raw):
    writer.check(0 < len(raw) <= writer.MAX_BYTES, "图片大小应在 16 MiB 以内")
    try:
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "GIF", "WEBP", "BMP", "TIFF", "AVIF"]) as src:
            writer.check(src.width * src.height <= 32000000, "图片超过 3200 万像素")
            src.thumbnail((256, 256))
            image = ImageOps.exif_transpose(src).convert("RGBA")
            canvas = Image.new("RGB", image.size, "white")
            canvas.paste(image, mask=image.getchannel("A"))
            small = canvas.convert("L").resize((9, 9), Image.Resampling.BILINEAR).tobytes()
            bits = 0
            for y in range(8):
                for x in range(8):
                    k = y * 9 + x
                    for step in (1, 9):
                        bits = (bits << 1) | (small[k + step] - small[k] > 3)
            layout = canvas.resize((4, 4), Image.Resampling.BILINEAR).tobytes()
            return Descriptor(bits, layout, math.log2(canvas.width / canvas.height))
    except (OSError, Image.DecompressionBombError, SyntaxError, KeyError) as exc:
        raise ValueError("图片无法解码，请使用 JPG、PNG、GIF 或 WebP") from exc


def score(a, b):
    distance = (a.edges ^ b.edges).bit_count()
    shape = min(1, distance / max(18, (a.edges | b.edges).bit_count()))
    color = sum(abs(i - j) for i, j in zip(a.layout, b.layout)) / len(a.layout)
    aspect = min(1, abs(a.aspect - b.aspect))
    return round(100 * (1 - 0.48 * shape - 0.44 * min(1, color / 140) - 0.08 * aspect), 1)


def groups(features, threshold):
    # Interleaved bands keep local edits from dominating the candidate set.
    # Compare only against representatives, avoiding transitive chains.
    buckets = defaultdict(list)
    clusters = {}
    mask = int("1" * 32, 16)
    for key, desc in features.items():
        bands = [(shift, (desc.edges >> shift) & mask) for shift in range(4)]
        rgb = tuple(sum(desc.layout[c::3]) // (16 * 32) for c in range(3))
        bands.append(("rgb", *rgb, round(desc.aspect * 4)))
        candidates = set()
        for band in bands:
            candidates.update(buckets[band][-24:])
        best = None
        for ref in sorted(candidates):
            other = features[ref]
            if (other.edges ^ desc.edges).bit_count() > 30:
                continue
            value = score(desc, other)
            if value >= threshold and (not best or value > best[0]):
                best = (value, ref)
                if value == 100:
                    break
        if best:
            value, ref = best
            clusters.setdefault(ref, [(ref, 100)]).append((key, value))
        else:
            for band in bands:
                buckets[band].append(key)
    return sorted(clusters.values(), key=len, reverse=True)
