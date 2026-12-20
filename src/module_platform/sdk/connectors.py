from __future__ import annotations

from typing import Any

from module_platform.data.errors import ModuleMistake
from module_platform.manifest.models import Manifest
from module_platform.sdk.outside import Call, answered, plain


# One outside system through core's door and the connector service, which holds the
# organization's key (docs/OUTSIDE.md). `read` and `write` run one of the service's actions with
# its arguments and return its data: a paged list comes whole.
class Connector:
    def __init__(self, manifest: Manifest, name: str) -> None:
        if name not in manifest.connectors:
            raise ModuleMistake(
                f"Module `{manifest.module}` uses the connector `{name}` without declaring it: "
                f"add `connectors: {{{name}: {{operations: [...], access: read, purpose: ...}}}}` "
                "to module.yaml."
            )
        self._manifest, self._name, self._use = manifest, name, manifest.connectors[name]

    def read(self, action: str, **arguments: Any) -> Any:
        return self._run("read", action, arguments)

    def write(self, action: str, **arguments: Any) -> Any:
        if self._use.access != "write":
            raise ModuleMistake(
                f"Module `{self._manifest.module}` writes through `{self._name}`, which "
                "module.yaml declares with `access: read`."
            )
        return self._run("write", action, arguments)

    def _run(self, mode: str, action: str, arguments: dict[str, Any]) -> Any:
        if action not in self._use.operations:
            raise ModuleMistake(
                f"Module `{self._manifest.module}` calls `{action}` of `{self._name}`, which "
                f"module.yaml does not list under `connectors.{self._name}.operations`."
            )
        asked = Call.of(
            "connector",
            self._manifest.module,
            connector=self._name,
            action=action,
            mode=mode,
            arguments=plain(arguments),
        )
        return answered(asked, f"ctx.connector({self._name!r}).{mode}")
