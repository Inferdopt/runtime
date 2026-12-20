from __future__ import annotations

import logging
import signal
import threading
import time
from typing import Any

import psycopg

from module_platform.events.dispatcher import work
from module_platform.runtime import hooks
from module_platform.runtime.config import RuntimeConfig
from module_platform.runtime.state import Runtime

log = logging.getLogger("worker")
# database/sql/47_wake.sql notifies here when new work is made
CHANNEL = "platform_work"
# while waiting, a stop is seen within this long
_STOP_SECONDS = 1.0


# The job process of one organization: schedules, event deliveries and mail, until told to stop.
# Between rounds it asks the database nothing: new work wakes it, what becomes due with time it
# finds after `events.poll_seconds` (a round asks five queues, each in a session of its own).
def main() -> None:
    logging.basicConfig(level=logging.INFO)
    runtime = Runtime(RuntimeConfig.from_env(), hooks.recorders)
    stop = threading.Event()
    for wanted in (signal.SIGTERM, signal.SIGINT):
        signal.signal(wanted, lambda *_: stop.set())
    log.info("job process for %s started: %s", runtime.config.organization, runtime.registry.states)
    waking = Waking(runtime.config.dsn)
    while not stop.is_set():
        try:
            busy = work(runtime)
        except Exception:
            log.exception("a round of work failed")
            busy = False
        if not busy:
            waking.wait(runtime.settings.events.poll_seconds, stop)
    waking.close()
    runtime.close()


class Waking:
    def __init__(self, dsn: str) -> None:
        self._dsn = dsn
        self._listening: psycopg.Connection[Any] | None = None

    # Until a notice of new work, `seconds` or the stop, whichever comes first. A lost connection
    # is made again; meanwhile it waits as before notices.
    def wait(self, seconds: float, stop: threading.Event) -> None:
        deadline = time.monotonic() + seconds
        while not stop.is_set() and (left := deadline - time.monotonic()) > 0:
            pause = min(left, _STOP_SECONDS)
            try:
                notices = self._connection().notifies(timeout=pause, stop_after=1)
                if next(notices, None) is not None:
                    return
            except psycopg.OperationalError:
                log.warning("the job process does not hear of new work; it looks again soon")
                self.close()
                stop.wait(pause)

    def _connection(self) -> psycopg.Connection[Any]:
        if self._listening is None:
            self._listening = psycopg.connect(self._dsn, autocommit=True)
            self._listening.execute(f"listen {CHANNEL}")
        return self._listening

    def close(self) -> None:
        if self._listening is not None:
            self._listening.close()
            self._listening = None


if __name__ == "__main__":
    main()
