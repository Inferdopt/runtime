from __future__ import annotations

import base64
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any

from docx.shared import Mm
from docxtpl import DocxTemplate, InlineImage
from jinja2 import TemplateError
from jinja2.sandbox import SandboxedEnvironment
from PIL import Image

from module_platform.data.errors import Invalid, ModuleMistake
from module_platform.files import photos
from module_platform.manifest.loading import module_file
from module_platform.sdk.files import Files
from module_platform.sdk.outside import Call, answered

# A document from a Word template (.docx) the organization keeps and changes in Word itself:
# Jinja placeholders (`{{ number }}`, a table row `{%tr for line in lines %}`) filled with the
# module's values in the runtime, in a sandbox, since people upload the templates; core's
# converter (LibreOffice behind the door) makes the PDF.
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# a zip member's time: fixed, so the same values give the same file and the door the same question
STILL = (1980, 1, 1, 0, 0, 0)


@dataclass(frozen=True)
class Picture:
    file: str
    width_mm: float
    # with a height the picture fits into its width and height and keeps its shape
    height_mm: float | None = None


def _size(picture: Picture, path: Path) -> dict[str, Mm]:
    if picture.height_mm is None:
        return {"width": Mm(picture.width_mm)}
    with Image.open(path) as shown:
        wide, high = shown.size
    if wide * picture.height_mm > high * picture.width_mm:
        return {"width": Mm(picture.width_mm)}
    return {"height": Mm(picture.height_mm)}


def _stable(data: bytes) -> bytes:
    written = BytesIO()
    with (
        zipfile.ZipFile(BytesIO(data)) as source,
        zipfile.ZipFile(written, "w", zipfile.ZIP_DEFLATED) as target,
    ):
        for item in sorted(source.infolist(), key=lambda info: info.filename):
            target.writestr(
                zipfile.ZipInfo(item.filename, STILL),
                source.read(item.filename),
                zipfile.ZIP_DEFLATED,
            )
    return written.getvalue()


def _filled(template: DocxTemplate, value: Any, files: Files) -> Any:
    if isinstance(value, Picture) and files.is_logo(value.file):
        logo = files.logo(value.file)
        return InlineImage(template, str(logo[1]), **_size(value, logo[1])) if logo else ""
    if isinstance(value, Picture):
        found, path = files._find(value.file, "ctx.documents.picture")
        if found["mime"] not in photos.FORMATS:
            raise ModuleMistake(
                f"ctx.documents.picture takes pictures (JPEG, PNG); „{found['name']}“ is none."
            )
        return InlineImage(template, str(path), **_size(value, path))
    if isinstance(value, Mapping):
        return {key: _filled(template, inner, files) for key, inner in value.items()}
    if isinstance(value, list | tuple):
        return [_filled(template, inner, files) for inner in value]
    return value


def render(source: bytes, values: Mapping[str, Any], files: Files) -> bytes:
    template = DocxTemplate(BytesIO(source))
    try:
        template.render(
            _filled(template, dict(values), files), SandboxedEnvironment(autoescape=True)
        )
    except TemplateError as error:
        raise Invalid(
            f"Die Vorlage lässt sich nicht füllen: {error.message or error}. "
            "Prüf die Platzhalter in Word."
        ) from error
    written = BytesIO()
    template.save(written)
    return _stable(written.getvalue())


class Templates:
    def __init__(self, module: str, folder: Path | None, files: Files) -> None:
        self._module, self._folder, self._files = module, folder, files

    # The organization's own template (a file, from a setting) or the module's own (`default`, a
    # path in the module's folder), filled and made a PDF; kept on `about` as `<name>.pdf`.
    def pdf(
        self,
        template: str | None,
        default: str,
        values: Mapping[str, Any],
        about: Mapping[str, Any],
        name: str,
    ) -> dict[str, Any]:
        source = self._source(template, default)
        filled = render(source, values, self._files)
        asked = Call.of(
            "document.pdf", self._module, name=name, docx=base64.b64encode(filled).decode()
        )
        made = answered(asked, "ctx.documents.from_template")
        file_name = name if name.lower().endswith(".pdf") else f"{name}.pdf"
        return self._files.save(file_name, base64.b64decode(made["pdf"]), about)

    def _source(self, template: str | None, default: str) -> bytes:
        if template:
            found, path = self._files._find(template, "ctx.documents.from_template")
            if found["mime"] != DOCX and not found["name"].lower().endswith(".docx"):
                raise Invalid(f"„{found['name']}“ ist keine Word-Vorlage (.docx).")
            return Path(path).read_bytes()
        own = module_file(self._folder, default)
        if own is None:
            raise ModuleMistake(
                f"Module `{self._module}` has no template `{default}` in its folder."
            )
        return own.read_bytes()
