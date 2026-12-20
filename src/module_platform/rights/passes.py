from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from uuid import UUID


@dataclass(frozen=True)
class PassClaims:
    org: str
    person: str | None
    admin: bool
    system: bool
    session: str | None
    view_as: str | None
    expires_at: int


def sign_pass(
    secret: str,
    *,
    org: str,
    person: str | UUID | None = None,
    admin: bool = False,
    system: bool = False,
    session: str | None = None,
    view_as: str | UUID | None = None,
    ttl_seconds: int,
) -> str:
    if view_as and not admin:
        raise ValueError("only an admin's pass can view as another person")
    claims = {
        "org": org,
        "person": str(person) if person else None,
        "admin": admin,
        "sys": system,
        "sid": session,
        "view_as": str(view_as) if view_as else None,
        "exp": int(time.time()) + ttl_seconds,
    }
    body = _base64url(json.dumps(claims, separators=(",", ":")).encode())
    return f"{body}.{_signature(secret, body)}"


def verify_pass(secret: str, token: str) -> PassClaims | None:
    body, _, signature = token.partition(".")
    if not hmac.compare_digest(signature.encode(), _signature(secret, body).encode()):
        return None
    claims = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    if claims["exp"] <= time.time():
        return None
    return PassClaims(
        org=claims["org"],
        person=claims["person"],
        admin=claims["admin"],
        system=claims["sys"],
        session=claims["sid"],
        view_as=claims["view_as"],
        expires_at=claims["exp"],
    )


def _signature(secret: str, body: str) -> str:
    return _base64url(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())


def _base64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()
