from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cache, cached_property
from io import BytesIO
from typing import Any

from PIL import Image, ImageDraw, ImageFont, ImageOps

from module_platform.data.errors import ModuleMistake
from module_platform.files.photos import FORMATS
from module_platform.files.store import FileRef
from module_platform.manifest.models import ImagePart, ImageTemplate, Manifest
from module_platform.sdk.documents import FONTS
from module_platform.sdk.files import Files
from module_platform.sdk.outside import answered
from module_platform.settings import load_settings

NAMED = re.compile(r"\{([a-z][a-z0-9_]*)\}")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
# the room between the lines of a text, as a share of its size
LEADING = 1.18


@cache
def _font(size: int, bold: bool) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(
        str(FONTS / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")), size
    )


# A picture an image model draws from a description (`ctx.images.generate`), asked by the runtime
# with no transaction open like a question to the model (runtime/ai.py `picture`).
@dataclass(frozen=True)
class Picture:
    kind = "picture"
    module: str
    prompt: str
    aspect: str

    @cached_property
    def key(self) -> str:
        said = json.dumps([self.module, self.prompt, self.aspect, "picture"], ensure_ascii=False)
        return hashlib.sha256(said.encode()).hexdigest()


# `ctx.images`: pictures drawn by the platform from the module's declared templates (`images:`
# in module.yaml), with the values and files the code gives, kept as a PNG on a record; and
# pictures an image model draws from a description (`generate`).
class Images:
    def __init__(self, module: str, manifest: Manifest, files: Files) -> None:
        self._module, self._manifest, self._files = module, manifest, files

    # A picture the image model draws from `prompt`, kept as `<name>.png` on `about`. The same
    # description in the same step is drawn once; a model that is not there, a used-up budget or
    # no picture raise NotAvailable with a German sentence.
    def generate(
        self, prompt: str, about: Mapping[str, Any], name: str, *, aspect: str = "1:1"
    ) -> dict[str, Any]:
        settings = load_settings().ai.pictures
        if not isinstance(prompt, str) or not prompt.strip():
            raise ModuleMistake("ctx.images.generate needs `prompt`: what the picture shows.")
        if len(prompt) > settings.prompt_max_chars:
            raise ModuleMistake(
                f"ctx.images.generate: `prompt` has at most {settings.prompt_max_chars} characters."
            )
        if aspect not in settings.aspects:
            raise ModuleMistake(
                f"ctx.images.generate: `aspect` is one of {', '.join(settings.aspects)}."
            )
        content = answered(Picture(self._module, prompt.strip(), aspect), "ctx.images.generate")
        file_name = name if name.lower().endswith(".png") else f"{name}.png"
        return self._files.save(file_name, content, about)

    def render(
        self,
        template: str,
        values: Mapping[str, Any],
        about: Mapping[str, Any],
        name: str,
        *,
        files: Mapping[str, FileRef] | None = None,
    ) -> dict[str, Any]:
        found = self._manifest.images.get(template)
        if found is None:
            known = ", ".join(self._manifest.images) or "none"
            raise ModuleMistake(
                f"`{template}` is no picture template of module.yaml `images`; there are: {known}."
            )
        most = load_settings().files.drawn_pixels
        if max(found.width, found.height) > most:
            raise ModuleMistake(f"A picture is at most {most} pixels wide and high.")
        given = {key: "" if value is None else str(value) for key, value in values.items()}
        missing = sorted(set(_names(found)) - set(given))
        if missing:
            raise ModuleMistake(
                f"ctx.images.render(`{template}`) needs values for: {', '.join(missing)}."
            )
        pictures = {key: self._picture(key, file) for key, file in (files or {}).items()}
        wanted = sorted({part.image for part in found.parts if part.image} - set(pictures))
        if wanted:
            raise ModuleMistake(
                f"ctx.images.render(`{template}`) needs the files: {', '.join(wanted)}."
            )
        content = draw(found, given, pictures)
        file_name = name if name.lower().endswith(".png") else f"{name}.png"
        return self._files.save(file_name, content, about)

    def _picture(self, key: str, file: FileRef) -> Image.Image:
        found, path = self._files._find(file, "ctx.images.render")
        if found["mime"] not in FORMATS:
            raise ModuleMistake(f"ctx.images.render: `{key}` must be a picture (JPEG, PNG).")
        with Image.open(path) as opened:
            return ImageOps.exif_transpose(opened).convert("RGBA")


def _names(template: ImageTemplate) -> list[str]:
    said = [template.background]
    for part in template.parts:
        said += [part.color, part.badge or "", part.text or ""]
    return [name for text in said for name in NAMED.findall(text)]


# The template drawn with the values: a PNG.
def draw(
    template: ImageTemplate, values: Mapping[str, str], pictures: Mapping[str, Image.Image]
) -> bytes:
    canvas = Image.new(
        "RGBA", (template.width, template.height), _colour(template.background, values)
    )
    for part in template.parts:
        layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        _DRAW[_kind(part)](ImageDraw.Draw(layer), layer, part, values, pictures)
        if part.opacity < 1:
            shown = [round(alpha * part.opacity) for alpha in range(256)]
            layer.putalpha(layer.getchannel("A").point(shown))
        canvas = Image.alpha_composite(canvas, layer)
    written = BytesIO()
    canvas.convert("RGB").save(written, "PNG", optimize=True)
    return written.getvalue()


def _kind(part: ImagePart) -> str:
    return part.shape or ("text" if part.text is not None else "image")


def _colour(said: str, values: Mapping[str, str]) -> tuple[int, int, int, int]:
    colour = NAMED.sub(lambda found: values.get(found[1], ""), said)
    if not HEX.match(colour):
        raise ModuleMistake(f"The colour `{said}` must come out as #rrggbb; it is `{colour}`.")
    return (*(int(colour[i : i + 2], 16) for i in (1, 3, 5)), 255)


def _box(part: ImagePart) -> tuple[int, int, int, int]:
    return part.x, part.y, part.x + (part.width or 0), part.y + (part.height or 0)


def _rect(pen: ImageDraw.ImageDraw, layer: Image.Image, part: ImagePart, values, pictures) -> None:
    colour = _colour(part.color, values)
    filled = {"outline": colour, "width": part.stroke} if part.stroke else {"fill": colour}
    pen.rounded_rectangle(_box(part), radius=part.radius, **filled)


def _ellipse(
    pen: ImageDraw.ImageDraw, layer: Image.Image, part: ImagePart, values, pictures
) -> None:
    colour = _colour(part.color, values)
    filled = {"outline": colour, "width": part.stroke} if part.stroke else {"fill": colour}
    pen.ellipse(_box(part), **filled)


def _line(pen: ImageDraw.ImageDraw, layer: Image.Image, part: ImagePart, values, pictures) -> None:
    ends = (part.x, part.y, part.x2, part.y2)
    pen.line(ends, fill=_colour(part.color, values), width=part.stroke or 2)


def _picture(
    pen: ImageDraw.ImageDraw, layer: Image.Image, part: ImagePart, values, pictures
) -> None:
    source = pictures[part.image]
    size = (part.width, part.height)
    shaped = ImageOps.fit(source, size) if part.fit == "cover" else ImageOps.contain(source, size)
    left = part.x + (part.width - shaped.width) // 2
    top = part.y + (part.height - shaped.height) // 2
    layer.alpha_composite(shaped, (left, top))


# A text in its box: words wrapped to the box's width, made smaller step by step down to
# `min_size` until it fits the box's height and `lines`; a pill of `badge` colour behind it.
def _text(pen: ImageDraw.ImageDraw, layer: Image.Image, part: ImagePart, values, pictures) -> None:
    said = NAMED.sub(lambda found: values.get(found[1], ""), part.text or "").strip()
    if not said:
        return
    width = part.width or 10**6
    size, lines = _fitted(pen, said, part, width)
    face = _font(size, part.bold)
    step = round(size * LEADING)
    if part.badge:
        widest = max(pen.textlength(line, font=face) for line in lines)
        pad = round(size * 0.8)
        box = (part.x, part.y, part.x + widest + 2 * pad, part.y + step * len(lines) + pad // 2)
        pen.rounded_rectangle(
            box, radius=round(step / 2 + pad / 4), fill=_colour(part.badge, values)
        )
    left = part.x + (round(size * 0.8) if part.badge else 0)
    top = part.y + (round(size * 0.2) if part.badge else 0)
    for index, line in enumerate(lines):
        shift = {"left": 0, "center": (width - pen.textlength(line, font=face)) / 2,
                 "right": width - pen.textlength(line, font=face)}[part.align]  # fmt: skip
        position = (left + (shift if part.width else 0), top + index * step)
        pen.text(position, line, font=face, fill=_colour(part.color, values))


def _fitted(
    pen: ImageDraw.ImageDraw, said: str, part: ImagePart, width: int
) -> tuple[int, list[str]]:
    smallest = part.min_size or part.size
    for size in range(part.size, smallest - 1, -2):
        lines = _wrapped(pen, said, _font(size, part.bold), width)
        high = len(lines) * round(size * LEADING)
        fits_width = all(
            pen.textlength(line, font=_font(size, part.bold)) <= width for line in lines
        )
        if (
            fits_width
            and (part.height is None or high <= part.height)
            and (part.lines is None or len(lines) <= part.lines)
        ):
            return size, lines
    lines = _wrapped(pen, said, _font(smallest, part.bold), width)
    most = part.lines or max(1, (part.height or 10**6) // round(smallest * LEADING))
    return smallest, lines[:most]


def _wrapped(
    pen: ImageDraw.ImageDraw, said: str, face: ImageFont.FreeTypeFont, width: int
) -> list[str]:
    lines: list[str] = []
    for paragraph in said.split("\n"):
        line = ""
        for word in paragraph.split():
            joined = f"{line} {word}" if line else word
            if line and pen.textlength(joined, font=face) > width:
                lines.append(line)
                line = word
            else:
                line = joined
        lines.append(line)
    return lines


_DRAW = {"rect": _rect, "ellipse": _ellipse, "line": _line, "image": _picture, "text": _text}
