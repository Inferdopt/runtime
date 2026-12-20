from collections.abc import Iterable, Mapping, Sequence

from module_platform.manifest.models import Manifest


# The order of the work: a module comes after the modules it uses or points at (what feeds others
# comes first), ties by title. In a circle, the module that waits for the fewest others goes next.
def work_order(manifests: Mapping[str, Manifest]) -> list[str]:
    feeds = {
        name: _fed_by(manifest) & set(manifests) - {name} for name, manifest in manifests.items()
    }
    placed: list[str] = []
    while len(placed) < len(manifests):
        left = [name for name in manifests if name not in placed]
        waiting = {name: len(feeds[name] - set(placed)) for name in left}
        placed.append(min(left, key=lambda n: (waiting[n], manifests[n].title.casefold(), n)))
    return placed


# The order the sidebar lists modules in: the order of the work, except that an app which named its
# modules in an order of its own (`modules` of the install that brought them) has them in that
# order, in the places its modules take in the order of the work.
def shown_order(manifests: Mapping[str, Manifest], named: Iterable[Sequence[str]]) -> list[str]:
    order = work_order(manifests)
    for modules in named:
        own = [name for name in dict.fromkeys(modules) if name in manifests]
        for place, name in zip(sorted(map(order.index, own)), own, strict=True):
            order[place] = name
    return order


def _fed_by(manifest: Manifest) -> set[str]:
    pointed = {
        spec.to.partition(".")[0]
        for entity in manifest.entities.values()
        for spec in entity.fields.values()
        if spec.to and "." in spec.to
    }
    return pointed | set(manifest.uses)
