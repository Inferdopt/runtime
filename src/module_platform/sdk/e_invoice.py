from __future__ import annotations

import base64
from collections.abc import Mapping
from typing import Any

from module_platform.data.errors import Invalid
from module_platform.files import e_invoice
from module_platform.files.store import FileRef
from module_platform.sdk.files import Files
from module_platform.sdk.outside import Call, answered

PDF = "application/pdf"
# of an invoice's gaps, how many one refusal names
GAPS_SAID = 5
SUMS = ("lines_net", "discount", "net", "tax", "total", "rounding", "prepaid", "due")


# E-invoices of invoices that exist as a PDF (`ctx.documents.e_invoice`, docs/SDK.md): the module
# states what the invoice says, core writes the XML, makes the PDF a PDF/A-3 with the XML inside
# (ZUGFeRD, profile EN 16931) and keeps it only when the validator passes it.
class EInvoices:
    def __init__(self, module: str, files: Files) -> None:
        self._module, self._files = module, files

    # What keeps the invoice from becoming an e-invoice, as `{"field", "text"}`: the path of the
    # value (`seller.vat_id`, `lines.2.price`) and a sentence for the person. Empty: `make` works.
    def gaps(self, invoice: Mapping[str, Any]) -> list[dict[str, str]]:
        return [{"field": gap.field, "text": gap.text} for gap in e_invoice.gaps(invoice)]

    # The invoice's sums as the e-invoice will state them: net after the invoice's discount, tax
    # per category and rate on its net, and what is left to pay after `prepaid`.
    def sums(self, invoice: Mapping[str, Any]) -> dict[str, Any]:
        found = e_invoice.sums(invoice)
        return {key: e_invoice.cents(getattr(found, key)) for key in SUMS}

    # The valid IBANs a text prints (`ctx.files.text` of the PDF), in its order.
    def ibans(self, text: str) -> list[str]:
        return e_invoice.ibans(text)

    # The e-invoice of `file` (the invoice's PDF), kept on `about` as `<name>.pdf`: the same
    # pages, with the XML inside. Returns `{"id", "name", "size", "mime"}`.
    def make(
        self, file: FileRef, invoice: Mapping[str, Any], *, about: Mapping[str, Any], name: str
    ) -> dict[str, Any]:
        if missing := e_invoice.gaps(invoice):
            raise Invalid(" ".join(gap.text for gap in missing[:GAPS_SAID]))
        found, _ = self._files._find(file, "ctx.documents.e_invoice.make")
        if found["mime"] != PDF:
            raise Invalid(f"„{found['name']}“ ist keine PDF.")
        asked = Call.of(
            "document.e_invoice",
            self._module,
            name=name,
            file=found["id"],
            hash=found["hash"],
            invoice=dict(invoice),
        )
        made = answered(asked, "ctx.documents.e_invoice.make")
        file_name = name if name.lower().endswith(".pdf") else f"{name}.pdf"
        return self._files.save(file_name, base64.b64decode(made["pdf"]), about)
