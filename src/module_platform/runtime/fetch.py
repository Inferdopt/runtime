from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable
from pathlib import Path

import httpx

from module_platform.runtime.package_set import digest, unpack
from module_platform.settings import load_settings

log = logging.getLogger("fetch")
AGENT = {"User-Agent": "inferdopt-runtime/1.0"}
# Answers that asking again does not change.
TOKEN_REFUSED = "Core refuses the package set at {url}: the token ran out or is wrong."
REFUSED = {
    httpx.codes.NOT_FOUND: "Core does not know the package set at {url}.",
    httpx.codes.UNAUTHORIZED: TOKEN_REFUSED,
    httpx.codes.FORBIDDEN: TOKEN_REFUSED,
}


class Refused(RuntimeError):
    pass


# The init container of a runtime pod: the package set its template names, fetched from core,
# checked against its digest and unpacked where the runtime reads it. While core does not answer
# (it restarts, or the pod moved while it was away) it asks again; an older pod keeps serving.
def main() -> None:
    logging.basicConfig(level=logging.INFO)
    url, target, token = (
        os.environ[name]
        for name in ("RUNTIME_PACKAGE_URL", "RUNTIME_PACKAGE", "RUNTIME_PACKAGE_TOKEN")
    )
    try:
        # read every time: core renews the token in the Secret while a pod waits
        fetch(url, Path(target), lambda: Path(token).read_text().strip())
    except Refused as error:
        raise SystemExit(str(error)) from None
    log.info("package set %s is in place", Path(target).name)


# False when `going` says, while core does not answer, that the set is no longer wanted. A set
# that is in place already, as its name says, is not asked for again.
def fetch(
    url: str, target: Path, token: Callable[[], str], going: Callable[[], bool] = lambda: True
) -> bool:
    if target.is_dir() and digest(target) == target.name:
        return True
    settings = load_settings().runtime
    with httpx.Client(timeout=settings.fetch_seconds, headers=AGENT) as client:
        while (packed := _asked(client, url, token())) is None:
            if not going():
                return False
            time.sleep(settings.fetch_retry_seconds)
    unpack(packed, target)
    return True


def _asked(client: httpx.Client, url: str, token: str) -> bytes | None:
    try:
        answer = client.get(url, headers={"Authorization": f"Bearer {token}"})
    except httpx.TransportError as error:
        log.warning("core does not answer at %s (%s); asking again", url, error)
        return None
    if answer.status_code in REFUSED:
        raise Refused(REFUSED[answer.status_code].format(url=url))
    if answer.status_code != httpx.codes.OK:
        log.warning("core answered %s for %s; asking again", answer.status_code, url)
        return None
    return answer.content


if __name__ == "__main__":
    main()
