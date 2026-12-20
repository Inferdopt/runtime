from __future__ import annotations

import re

from module_platform.data.schema import EntityInfo
from module_platform.data.session import Session

_SEQUENCE = re.compile(r"\{seq(?::(\d+))?\}")
# The counter's row stays locked until the transaction ends: two people creating at once get
# different numbers, and a number whose record was not saved is given out again.
_NEXT = """
insert into platform.counter (name, value) values (%(name)s, %(start)s)
on conflict (name) do update set value = greatest(platform.counter.value + 1, %(start)s)
returning value
"""


# A field's own run, or with `counter` one run the organization shares between fields of any module.
def next_number(session: Session, info: EntityInfo, field: str) -> str:
    spec = info.fields[field]
    dated = (spec.auto or "").replace("{year}", str(session.today().year))
    run = f"counter:{spec.counter}" if spec.counter else f"{info.key}.{field}"
    counter = f"{run}:{_SEQUENCE.sub('', dated)}"
    value = session.execute(_NEXT, {"name": counter, "start": spec.start or 1}).fetchone()["value"]
    return _SEQUENCE.sub(lambda found: str(value).zfill(int(found[1] or 1)), dated)
