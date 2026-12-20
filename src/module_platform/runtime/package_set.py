from __future__ import annotations

import hashlib
import io
import shutil
import tarfile
from pathlib import Path

# What a package set holds: the organization's module code as packaged, and what the export built
# from it. Whoever makes a set (core's export) and whoever runs one (a runtime) read it here.
PACKAGED = ("modules", "capabilities")
# where the package set keeps each module's bundle: bundles/<module>.js
BUNDLES = "bundles"
BUILT = (BUNDLES,)


# Over the packaged and built folders only: a package set's own package.json is written after its
# name.
def digest(folder: Path) -> str:
    total = hashlib.sha256()
    files = (p for name in (*PACKAGED, *BUILT) for p in (folder / name).rglob("*") if p.is_file())
    for file in sorted(files):
        content = file.read_bytes()
        name = file.relative_to(folder).as_posix().encode()
        total.update(b"%d:%s:%d:" % (len(name), name, len(content)))
        total.update(content)
    return total.hexdigest()


# Unpacks next to `target` and moves it there only when the content is the set its name says. A
# folder of that name with other content (a warm pod's module code may write there) goes.
def unpack(packed: bytes, target: Path) -> None:
    if target.is_dir() and digest(target) == target.name:
        return
    staging = target.with_name(f".{target.name}")
    shutil.rmtree(staging, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(packed)) as tar:
        tar.extractall(staging, filter="data")
    if digest(staging) != target.name:
        raise ValueError(f"The package set fetched for {target.name} has other content.")
    shutil.rmtree(target, ignore_errors=True)
    staging.rename(target)
