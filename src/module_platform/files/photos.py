from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import BinaryIO
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps, UnidentifiedImageError
from PIL.ExifTags import GPS, IFD

from module_platform.data.errors import Invalid
from module_platform.settings import PhotoSettings

# The kinds of uploads that are photos, and how Pillow writes them.
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG"}
_EXIF_IFD = 0x8769
_TAKEN = 36867
_ORIENTATION = 0x0112
# a JPEG's metadata segment that holds the camera's EXIF data
_APP1, _EXIF_HEADER = b"\xff\xe1", b"Exif\x00\x00"
UNREADABLE = "Das Bild lässt sich nicht lesen. Ist die Datei beschädigt?"


@dataclass(frozen=True)
class Photo:
    width: int
    height: int
    taken_at: datetime | None
    # the photo as it is kept: None when the upload was kept as it came
    content: bytes | None
    # where it was taken (latitude, longitude in degrees), as the camera wrote it
    position: tuple[float, float] | None = None


# A photo turned upright (phones store the turn beside the pixels) and, when its longer side is
# above `max_pixels`, made smaller; one that needs neither is kept as it came, with its metadata
# but without where it was taken: that is read here and kept beside the file, never in what
# anyone downloads (a JPEG keeps its pixels, only its metadata is written anew).
def prepare(data: bytes, mime: str, tunables: PhotoSettings, zone: ZoneInfo) -> Photo:
    try:
        with Image.open(BytesIO(data)) as image:
            image.load()
            taken, position = _taken(image, zone), _position(image)
            turned = image.getexif().get(_ORIENTATION, 1) != 1
            if max(image.size) <= tunables.max_pixels and not turned:
                kept = _placeless(data, image, mime, tunables.quality) if position else None
                return Photo(image.width, image.height, taken, kept, position)
            upright = ImageOps.exif_transpose(image)
            upright.thumbnail((tunables.max_pixels, tunables.max_pixels), Image.Resampling.LANCZOS)
            encoded = _encoded(upright, FORMATS[mime], tunables.quality)
            return Photo(*upright.size, taken, encoded, position)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise Invalid(UNREADABLE) from None


# The small picture lists, cards and galleries show, made once per photo and size and kept
# beside it.
def thumbnail(original: Path, pixels: int) -> Path:
    small = original.with_name(f"{original.name}.{pixels}.jpg")
    if small.is_file():
        return small
    with Image.open(original) as image:
        image.draft("RGB", (pixels, pixels))
        picture = ImageOps.exif_transpose(image).convert("RGB")
        picture.thumbnail((pixels, pixels), Image.Resampling.LANCZOS)
        with NamedTemporaryFile(dir=original.parent, delete=False) as copy:
            picture.save(copy, "JPEG", quality=80, optimize=True)
    os.replace(copy.name, small)
    return small


def read_all(stream: BinaryIO, most: int) -> bytes:
    data = stream.read(most + 1)
    if len(data) > most:
        raise Invalid(f"Die Datei ist zu groß. Mehr als {most // (1 << 20)} MB gehen nicht.")
    return data


def _encoded(image: Image.Image, kind: str, quality: int) -> bytes:
    kept = BytesIO()
    if kind == "JPEG":
        image.convert("RGB").save(kept, kind, quality=quality, optimize=True)
    else:
        image.save(kept, kind, optimize=True)
    return kept.getvalue()


# Where the photo was taken, from the camera's GPS data; None without it or when it makes no sense.
def _position(image: Image.Image) -> tuple[float, float] | None:
    gps = image.getexif().get_ifd(IFD.GPSInfo)
    try:
        latitude = _degrees(gps[GPS.GPSLatitude], gps.get(GPS.GPSLatitudeRef, "N"), "S")
        longitude = _degrees(gps[GPS.GPSLongitude], gps.get(GPS.GPSLongitudeRef, "E"), "W")
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        return None
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180) or latitude == longitude == 0:
        return None
    return round(latitude, 7), round(longitude, 7)


def _degrees(parts: tuple[float, float, float], reference: str, negative: str) -> float:
    degrees, minutes, seconds = (float(part) for part in parts)
    value = degrees + minutes / 60 + seconds / 3600
    return -value if str(reference).strip().upper() == negative else value


# The photo without where it was taken: a JPEG with its EXIF segment written again without the
# GPS part (the pixels stay as they are); another kind drawn anew without its metadata.
def _placeless(data: bytes, image: Image.Image, mime: str, quality: int) -> bytes:
    exif = image.getexif()
    exif.pop(IFD.GPSInfo, None)
    if mime != "image/jpeg" or not data.startswith(b"\xff\xd8"):
        return _encoded(image, FORMATS[mime], quality)
    written = _EXIF_HEADER + exif.tobytes()
    at = 2
    while at + 4 <= len(data) and data[at] == 0xFF and data[at + 1] not in (0xDA, 0xD9):
        length = int.from_bytes(data[at + 2 : at + 4], "big")
        segment = data[at : at + 2 + length]
        if segment[:2] == _APP1 and segment[4:10] == _EXIF_HEADER:
            replaced = _APP1 + (len(written) + 2).to_bytes(2, "big") + written
            return data[:at] + replaced + data[at + 2 + length :]
        at += 2 + length
    return _encoded(image, FORMATS[mime], quality)


# When the photo was taken, as the camera wrote it (local time without a zone: the
# organization's).
def _taken(image: Image.Image, zone: ZoneInfo) -> datetime | None:
    written = image.getexif().get_ifd(_EXIF_IFD).get(_TAKEN)
    try:
        return datetime.strptime(str(written).strip(), "%Y:%m:%d %H:%M:%S").replace(tzinfo=zone)
    except ValueError:
        return None
