from __future__ import annotations


class DataError(Exception):
    code = "error"
    status = 500
    default = "Das hat nicht geklappt. Versuch es noch einmal."

    def __init__(self, message: str | None = None, *, field: str | None = None) -> None:
        super().__init__(message or self.default)
        self.message = message or self.default
        self.field = field

    def body(self) -> dict:
        error = {"code": self.code, "message": self.message}
        if self.field:
            error["field"] = self.field
        return {"error": error}


class Invalid(DataError):
    code, status, default = "invalid", 422, "Prüf deine Angaben."


class Unauthenticated(DataError):
    code, status, default = "unauthenticated", 401, "Melde dich neu an."


class Forbidden(DataError):
    code, status, default = "forbidden", 403, "Das darfst du hier nicht."


# Whoever looks through someone else's eyes changes nothing, in any way.
class Viewing(Forbidden):
    default = "Du siehst gerade nur zu. Ändern kannst du hier nichts."


class NotFound(DataError):
    code, status = "not_found", 404
    default = "Das gibt es nicht (mehr) oder du darfst es nicht sehen."


class NotAvailable(DataError):
    code, status, default = "not_available", 409, "Das geht gerade nicht."


class InUse(DataError):
    code, status = "in_use", 409
    default = "Das wird noch an anderer Stelle gebraucht und lässt sich nicht löschen."


class Unavailable(DataError):
    code, status, default = "unavailable", 503, "Dieser Bereich ist gerade nicht verfügbar."


class TooSlow(DataError):
    code, status, default = ("timeout", 504, "Das hat zu lange gedauert. Versuch es noch einmal.")


# A mistake in module code, written for whoever builds the module; people see the general message.
class ModuleMistake(Exception):
    pass
