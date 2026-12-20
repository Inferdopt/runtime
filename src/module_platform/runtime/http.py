from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Annotated, Any

import psycopg
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import errors
from starlette.exceptions import HTTPException

from module_platform.data.errors import (
    DataError,
    Forbidden,
    Invalid,
    NotFound,
    TooSlow,
    Unauthenticated,
    Unavailable,
)
from module_platform.data.session import Session
from module_platform.data.values import json_bytes

log = logging.getLogger("runtime")


class _Reply(JSONResponse):
    def render(self, content: Any) -> bytes:
        return json_bytes(content)


def reply(data: Any, status: int = 200) -> JSONResponse:
    return _Reply(data, status)


def _open_session(request: Request) -> Iterator[Session]:
    with request.app.state.runtime.session(request.headers.get("x-pass", "")) as session:
        if not session.signed_in:
            raise Unauthenticated
        yield session


# One transaction per request with the person's pass. It commits before the answer is sent, so
# a failing commit is reported and the next request already sees what this one wrote.
Signed = Annotated[Session, Depends(_open_session, scope="function")]
# Said wherever someone reaches a module the organization's admins did not open to them.
CLOSED = "Dieses Modul ist für dich nicht freigegeben. Wenn du es brauchst, frag einen Admin."


def admit(session: Session, module: str) -> None:
    if not session.opens(module):
        raise Forbidden(CLOSED)


def _failed(error: DataError) -> JSONResponse:
    return JSONResponse(error.body(), error.status)


def _data_error(request: Request, error: DataError) -> JSONResponse:
    return _failed(error)


def _bad_request(request: Request, error: RequestValidationError) -> JSONResponse:
    return _failed(Invalid("Die Anfrage ist unvollständig oder falsch aufgebaut."))


def _http_error(request: Request, error: HTTPException) -> JSONResponse:
    known = {404: NotFound("Diese Adresse gibt es nicht."), 405: NotFound("Das geht hier nicht.")}
    body = known.get(error.status_code, DataError()).body()
    return JSONResponse(body, error.status_code, headers=error.headers)


def _database_error(request: Request, error: psycopg.Error) -> JSONResponse:
    log.error("database error on %s %s: %r", request.method, request.url.path, error)
    slow = (errors.QueryCanceled, errors.TransactionTimeout)
    return _failed(TooSlow() if isinstance(error, slow) else Unavailable())


def _crash(request: Request, error: Exception) -> JSONResponse:
    log.error("unhandled error on %s %s", request.method, request.url.path, exc_info=error)
    return _failed(DataError())


def add_error_handlers(app: FastAPI) -> None:
    for kind, handler in (
        (DataError, _data_error),
        (RequestValidationError, _bad_request),
        (HTTPException, _http_error),
        (psycopg.Error, _database_error),
        (Exception, _crash),
    ):
        app.add_exception_handler(kind, handler)
