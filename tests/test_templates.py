from __future__ import annotations

from io import BytesIO

import pytest
from docx import Document
from docx.shared import Mm
from PIL import Image

from module_platform.data.errors import Invalid
from module_platform.sdk.templates import Picture, _size, render


def template(*lines: str) -> bytes:
    made = Document()
    for line in lines:
        made.add_paragraph(line)
    written = BytesIO()
    made.save(written)
    return written.getvalue()


def text(docx: bytes) -> str:
    return "\n".join(paragraph.text for paragraph in Document(BytesIO(docx)).paragraphs)


def test_a_template_is_filled_and_the_same_values_give_the_same_file():
    source = template("Sehr geehrte {{ name }},", "{% for line in lines %}{{ line }};{% endfor %}")
    filled = render(source, {"name": "Frau Jung", "lines": ["Kentia", "Übertopf"]}, files=None)  # type: ignore[arg-type]
    assert "Sehr geehrte Frau Jung," in text(filled) and "Kentia;Übertopf;" in text(filled)
    assert (
        render(source, {"name": "Frau Jung", "lines": ["Kentia", "Übertopf"]}, files=None) == filled
    )  # type: ignore[arg-type]


def test_a_template_cannot_reach_into_python():
    with pytest.raises(Invalid, match="Vorlage"):
        render(
            template("{{ name.__class__.__mro__[1].__subclasses__() }}"), {"name": "x"}, files=None
        )  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("pixels", "box", "fitted"),
    [
        ((200, 400), (40, 30), {"height": Mm(30)}),
        ((400, 200), (40, 30), {"width": Mm(40)}),
        ((400, 200), (40, None), {"width": Mm(40)}),
    ],
)
def test_a_picture_with_a_height_fits_its_box_and_keeps_its_shape(tmp_path, pixels, box, fitted):
    path = tmp_path / "plant.png"
    Image.new("RGB", pixels).save(path)
    assert _size(Picture("f", *box), path) == fitted


# Stands in for ctx.files: the logo "logo" that cannot be drawn, and no other file.
class LogoGone:
    def is_logo(self, file: str) -> bool:
        return file == "logo"

    def logo(self, file: str) -> None:
        return None


# A logo that is gone or no picture leaves its place in a template empty, never the document undone.
def test_a_logo_that_cannot_be_drawn_leaves_its_place_empty():
    filled = render(
        template("[{{ logo }}] Planter GmbH"), {"logo": Picture("logo", 40)}, LogoGone()
    )  # type: ignore[arg-type]
    assert "[] Planter GmbH" in text(filled)
