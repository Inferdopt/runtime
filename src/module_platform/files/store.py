from __future__ import annotations

import hashlib
import os
import time
from collections.abc import Mapping, Sequence
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any, BinaryIO
from uuid import UUID, uuid4

from psycopg import sql
from psycopg.types.json import Jsonb

from module_platform.activity.recorder import FILE, Thing, record
from module_platform.data.errors import Invalid, ModuleMistake, NotFound, Viewing
from module_platform.data.query import Values
from module_platform.data.session import Session
from module_platform.files import content, photos
from module_platform.files.extract import READERS, Unreadable, sections
from module_platform.graph import access, knowledge
from module_platform.graph.knowledge import Ref
from module_platform.settings import load_settings

# A file as module code names it: its id, or the file as `ctx.files`, `ctx.documents` or a
# record's files give it.
FileRef = str | Mapping[str, Any]
# the file is read by whoever reads its document
_FILE = """
insert into platform.file
    (id, name, size, mime, hash, uploaded_by, audience, width, height, taken_at, latitude,
     longitude, original)
select %s, %s, %s, %s, %s, %s, audience, %s, %s, %s, %s, %s, %s from graph.node where id = %s
returning id::text, name, size, mime
"""
_READ = """
select id::text, name, size, mime, hash, original, uploaded_by::text, uploaded_at
from platform.file where id = %s
"""
_LISTED = """
select f.id::text, f.name, f.size, f.mime, f.uploaded_at, f.uploaded_by::text, p.name as uploader,
       f.width, f.height, f.taken_at, f.original is not null as original, f.latitude, f.longitude,
       d.id as node, d.props ->> 'text' as text
from {nodes} d
join platform.file f on f.id = (d.props ->> 'file')::uuid
left join platform.person p on p.id = f.uploaded_by
where d.kind = 'document' and f.id::text <> {logo} and {about}
order by f.uploaded_at desc, f.id desc limit {limit}
"""
# attached to the record, or one of its passages names the record
_ABOUT = """d.id in (
    select node from graph.bound where entity = {entity} and record = {record}
    union
    select part.dst from graph.edge named
    join graph.edge part on part.src = named.src and part.kind = 'part_of'
    where named.kind = 'mentions' and named.dst = {node}
)"""
_BOUND = "select node, entity, record::text as id from graph.bound where node = any(%s)"
_MENTIONED = """
select distinct part.dst as node, r.props ->> 'entity' as entity, r.props ->> 'record' as id
from graph.edge part
join graph.edge named on named.src = part.src and named.kind = 'mentions'
join {nodes} r on r.id = named.dst
where part.kind = 'part_of' and part.dst = any({documents})
"""


def _cached(folder: Path, digest: str) -> Path:
    return folder / digest[:2] / digest


# Where a file's content lies on this runtime's disk, to be read or served: the runtime's cache
# (`session.setup.files`, RUNTIME_FILES in /tmp), filled from the organization's database the
# first time it is asked for. The session reads only content it may see.
def place(session: Session, digest: str) -> Path:
    folder = session.setup.files
    path = _cached(folder, digest)
    if path.is_file():
        os.utime(path)
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = 0
    with NamedTemporaryFile(dir=path.parent, delete=False) as copy:
        while row := session.execute(content.READ, (digest, part)).fetchone():
            copy.write(row["data"])
            part += 1
    if not part:
        Path(copy.name).unlink()
        raise NotFound
    os.replace(copy.name, path)
    _tidy(folder, path)
    return path


# Keeps an upload under the hash of its content, so the same content is kept once: in the
# organization's database, in parts, and in the runtime's cache. `expected`: the hash the content
# must have (core putting a file back), checked before anything is kept.
def keep(
    session: Session, stream: BinaryIO, most: int, expected: str | None = None
) -> tuple[str, int]:
    folder = session.setup.files
    folder.mkdir(parents=True, exist_ok=True)
    digest, size = hashlib.sha256(), 0
    with NamedTemporaryFile(dir=folder, delete=False) as copy:
        try:
            while chunk := stream.read(content.PART_BYTES):
                size += len(chunk)
                if size > most:
                    raise Invalid(
                        f"Die Datei ist zu groß. Mehr als {most // (1 << 20)} MB gehen nicht."
                    )
                digest.update(chunk)
                copy.write(chunk)
        except BaseException:
            Path(copy.name).unlink()
            raise
    hexdigest = digest.hexdigest()
    try:
        if expected is not None and hexdigest != expected:
            raise Invalid("Der Inhalt passt nicht zu seinem Namen.")
        with open(copy.name, "rb") as written:
            for part, chunk in enumerate(content.parts(written)):
                session.execute(content.KEEP, (hexdigest, part, chunk))
    except BaseException:
        Path(copy.name).unlink()
        raise
    target = _cached(folder, hexdigest)
    target.parent.mkdir(exist_ok=True)
    os.replace(copy.name, target)
    _tidy(folder, target)
    return hexdigest, size


# The cache stays below `files.cache_bytes`: what was used longest ago goes first, never what was
# used within `files.cache_idle_seconds` (it may be served this moment).
def _tidy(folder: Path, kept: Path) -> None:
    tunables = load_settings().files
    found = [(path.stat(), path) for path in folder.glob("*/*") if path.is_file()]
    total = sum(stat.st_size for stat, _ in found)
    now = time.time()
    for stat, path in sorted(found, key=lambda entry: entry[0].st_mtime):
        if total <= tunables.cache_bytes:
            return
        if path == kept or now - stat.st_mtime < tunables.cache_idle_seconds:
            continue
        path.unlink(missing_ok=True)
        total -= stat.st_size


# Keeps the file, makes it a document of the knowledge graph attached to the records in `about`
# and leaves reading its text to the job process. A photo is turned upright and made smaller
# first (files/photos.py).
def upload(
    session: Session, name: str, stream: BinaryIO, about: Sequence[Ref] = (), audience: Any = None
) -> dict[str, Any]:
    tunables = load_settings().files
    name = Path(name or "").name.strip()
    mime = tunables.kinds.get(name.rpartition(".")[2].lower())
    if not name or not mime:
        raise Invalid(
            "Diese Art von Datei lässt sich nicht hochladen. Es gehen: "
            f"{', '.join(tunables.kinds)}."
        )
    if session.viewer:
        raise Viewing
    most = tunables.max_bytes
    photo, original = None, None
    if mime in photos.FORMATS:
        data = photos.read_all(stream, most)
        photo = photos.prepare(data, mime, tunables.photos, session.setup.zone)
        if photo.content is not None and tunables.photos.keep_original:
            original, _ = keep(session, BytesIO(data), most)
        stream = BytesIO(data if photo.content is None else photo.content)
    digest, size = keep(session, stream, most)
    key = str(uuid4())
    props = {"file": key, "mime": mime, "text": "pending" if mime in READERS else "none"}
    node = knowledge.add(
        session, "document", name, about=about, audience=audience, props=props, key=key
    )
    position = photo.position if photo and photo.position else (None, None)
    shape = (photo.width, photo.height, photo.taken_at, *position) if photo else (None,) * 5
    row = (key, name, size, mime, digest, session.actor, *shape, original, node)
    kept = session.execute(_FILE, row).fetchone()
    if mime in READERS:
        knowledge.queue(session, "read_file", key)
    record(
        session,
        "file.uploaded",
        objects=[*(Thing(ref.entity, ref.id) for ref in about), Thing(FILE, kept["id"], "result")],
        attrs={"name": name, "size": size, "mime": mime},
    )
    return kept


# The job process reads the text of an uploaded file into passages; a file that cannot be read
# stays a document without text.
def read_file(system: Session, file_id: str) -> None:
    file = system.execute(_READ, (file_id,)).fetchone()
    document = f"document:{file_id}"
    try:
        count = knowledge.store_passages(
            system, document, sections(place(system, file["hash"]), file["mime"])
        )
        state = {"text": "read", "passages": count}
    except Unreadable as error:
        state = {"text": "unreadable", "reason": str(error)}
    system.execute(
        "update graph.node set props = props || %s where id = %s", (Jsonb(state), document)
    )


# The id in a file module code names; `member` is the part of the SDK that was given it.
def named(file: FileRef, member: str) -> str:
    given = file.get("id") if isinstance(file, Mapping) else file
    try:
        return str(UUID(str(given)))
    except ValueError:
        raise ModuleMistake(f"{member} needs a file: its id or the file itself.") from None


# The file and where it lies, for someone who may see it: by its audience and, when it is
# attached to records, by one of those records. `original`: the upload as it came, for a photo
# that was turned, made smaller or rid of where it was taken (the kept photo when there is none);
# it still holds the camera's data, so only its uploader and admins get it. `quiet`: a look on
# the way (a thumbnail in a list), not the file opened.
def find(
    session: Session, file_id: str, *, original: bool = False, quiet: bool = False
) -> tuple[dict[str, Any], Path]:
    try:
        file = session.execute(_READ, (str(UUID(file_id)),)).fetchone()
    except ValueError:
        raise NotFound from None
    if file is None or not access.visible(session, [f"document:{file['id']}"]):
        raise NotFound
    seen = [Thing(FILE, file["id"])]
    record(session, "file.opened", objects=seen, attrs={"name": file["name"]}, quiet=quiet)
    theirs = session.admin or session.system or file["uploaded_by"] == session.actor
    kept = original and theirs and file["original"]
    return file, place(session, kept or file["hash"])


# Uploaded files the person may see, newest first, without the organization's logo (it is no
# document); with `about` those attached to that record or naming it in their text. Where a photo
# was taken is told for a record of a module that declares `photos: {position: …}`, or when
# `positions` says the asking module declares it.
def documents(
    session: Session, about: Ref | None = None, *, positions: bool = False
) -> list[dict[str, Any]]:
    values = Values()
    nodes = access.nodes(session, values)
    wanted = sql.SQL("true")
    if about:
        wanted = sql.SQL(_ABOUT).format(
            entity=values.add(about.entity),
            record=values.add(about.id),
            node=values.add(about.node),
        )
    limit = values.add(load_settings().files.list_limit)
    logo = values.add(session.organization()["logo"])
    listed = sql.SQL(_LISTED).format(nodes=nodes, about=wanted, limit=limit, logo=logo)
    files = session.execute(listed, values).fetchall()
    ids = [file["node"] for file in files]
    attached = session.execute(_BOUND, (ids,)).fetchall()
    values = Values()
    named = sql.SQL(_MENTIONED).format(
        nodes=access.nodes(session, values), documents=values.add(ids)
    )
    mentioned = session.execute(named, values).fetchall()
    known = access.record_titles(session, [*attached, *mentioned])
    if about:
        manifest = session.setup.schema.manifests.get(about.entity.partition(".")[0])
        positions = positions or bool(manifest and manifest.photos and manifest.photos.position)
    return [
        {
            "id": file["id"],
            "name": file["name"],
            "size": file["size"],
            "mime": file["mime"],
            "uploaded_at": file["uploaded_at"],
            "uploaded_by": {"id": file["uploaded_by"], "name": file["uploader"]},
            "width": file["width"],
            "height": file["height"],
            "taken_at": file["taken_at"],
            **(
                {"latitude": file["latitude"], "longitude": file["longitude"]}
                if positions and file["latitude"] is not None
                else {}
            ),
            "original": file["original"],
            "state": file["text"],
            "about": _records(attached, file["node"], known),
            "mentions": _records(mentioned, file["node"], known),
        }
        for file in files
    ]


# Only the records the person may see are named.
def _records(
    rows: Sequence[dict[str, Any]], node: str, known: dict[tuple[str, str], str]
) -> list[dict[str, str]]:
    return [
        {"entity": row["entity"], "id": row["id"], "title": known[row["entity"], row["id"]]}
        for row in rows
        if row["node"] == node and (row["entity"], row["id"]) in known
    ]
