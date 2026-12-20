from __future__ import annotations

from typing import Any

from module_platform.data.query import pattern
from module_platform.data.session import Session

# Team accounts (inferdopt's own people, silent in a customer's organization) are offered to
# nobody but themselves.
_WHERE = (
    "from platform.person where active and (not team or id = (select auth.person())) "
    "and (name ilike %(q)s or email ilike %(q)s)"
)


# An address on .invalid reaches nobody by design (a guest's invented one, or the one the core
# keeps for a person whose address stays hidden): the picker names the person alone.
_SHOWN_EMAIL = "case when lower(right(email, 8)) = '.invalid' then '' else email end as email"


# The people a person field may name, page by page.
def people(session: Session, q: str, limit: int | None, offset: int) -> dict[str, Any]:
    tunables = session.setup.tunables
    asked = {
        "q": pattern(q.strip()),
        "limit": min(tunables.default_limit if limit is None else limit, tunables.max_limit),
        "offset": offset,
    }
    paged = "order by name, id limit %(limit)s offset %(offset)s"
    items = session.execute(
        f"select id::text, name, {_SHOWN_EMAIL} {_WHERE} {paged}", asked
    ).fetchall()
    total = session.execute(f"select count(*) as total {_WHERE}", asked).fetchone()["total"]
    return {"items": items, "total": total}
