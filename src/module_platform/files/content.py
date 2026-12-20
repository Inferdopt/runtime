from __future__ import annotations

from collections.abc import Iterator
from typing import BinaryIO

# How the content of uploaded files is kept in an organization's database (platform.file_content):
# by its hash, in parts of this size. The runtime keeps uploads so (files/store.py); core moved the
# files of the volumes before (core/kubernetes.py).
PART_BYTES = 1 << 20
KEEP = "select platform.keep_content(%s, %s, %s)"
# the same as the database's owner (core), whom the row security does not hold
KEEP_AS_OWNER = """
insert into platform.file_content (hash, part, data) values (%s, %s, %s)
on conflict (hash, part) do nothing
"""
READ = "select data from platform.file_content where hash = %s and part = %s"
# every content the organization's files name: the files themselves and kept originals
NAMED = """
select hash from platform.file union select original from platform.file where original is not null
"""


# An empty file is one empty part.
def parts(stream: BinaryIO) -> Iterator[bytes]:
    chunk = stream.read(PART_BYTES)
    yield chunk
    while chunk := stream.read(PART_BYTES):
        yield chunk
