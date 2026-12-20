-- An uploaded file. Its content is kept once per hash in platform.file_content (files/store.py); what is known about
-- it (the records it is attached to, its text) lives in the graph as the node 'document:<id>'.
create table if not exists platform.file (
    id uuid primary key default uuidv7(),
    name text not null,
    size bigint not null check (size >= 0),
    mime text not null,
    hash text not null,
    uploaded_by uuid references platform.person (id),
    uploaded_at timestamptz not null default now(),
    audience jsonb not null default '{"everyone": true}'
);
create index if not exists file_hash_idx on platform.file (hash);
-- A photo's size in pixels and when it was taken (files/photos.py); `original` is the hash of the upload as it
-- came when the kept photo was turned or made smaller and the organization keeps originals.
alter table platform.file add column if not exists width integer;
alter table platform.file add column if not exists height integer;
alter table platform.file add column if not exists taken_at timestamptz;
alter table platform.file add column if not exists original text;
-- Where a photo was taken, from the camera's GPS data. It is removed from the kept photo itself and told only where
-- a module that declares `photos: {position: …}` shows the file (files/store.py).
alter table platform.file add column if not exists latitude double precision;
alter table platform.file add column if not exists longitude double precision;

create index if not exists file_original_idx on platform.file (original) where original is not null;

-- The content of uploaded files by their hash, in parts of files/store.py's size: in the organization's own database,
-- so a runtime pod keeps nothing on a disk of its own and goes to any node. Mostly packed already (JPEG, PDF, ZIP),
-- so PostgreSQL keeps it as it is instead of trying to compress it again.
create table if not exists platform.file_content (
    hash text not null,
    part integer not null check (part >= 0),
    data bytea not null,
    primary key (hash, part)
);
alter table platform.file_content alter column data set storage external;

grant select, insert on platform.file to {runtime};
grant select on platform.file_content to {runtime};

-- Content is added only through this function, which skips what is there already: an insert with `on conflict` would
-- have to pass the reading rule below before the file that names the content exists. Whoever may upload adds content;
-- files/store.py checks its hash first.
create or replace function platform.keep_content(content_hash text, content_part integer, content_data bytea)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
    if not (auth.is_system() or auth.signed_in()) then
        raise insufficient_privilege using message = 'only a signed-in person or the system keeps files';
    end if;
    insert into platform.file_content (hash, part, data) values (content_hash, content_part, content_data)
    on conflict (hash, part) do nothing;
end $$;
revoke all on function platform.keep_content(text, integer, bytea) from public;
grant execute on function platform.keep_content(text, integer, bytea) to {runtime};
-- a file kept for one person that is put into a record's file field becomes the record's (data/records.py)
grant update (audience) on platform.file to {runtime};

-- A file is read by its audience, like a graph node; a person adds files under their own name only.
do $$
begin
    alter table platform.file enable row level security;
    drop policy if exists can_read on platform.file;
    drop policy if exists can_insert on platform.file;
    drop policy if exists can_update on platform.file;
    create policy can_update on platform.file for update
        using ((select auth.is_system())) with check ((select auth.is_system()));
    execute format(
        'create policy can_read on platform.file for select using (%s)',
        graph.audience_check('audience', 'uploaded_by')
    );
    execute format(
        'create policy can_insert on platform.file for insert with check (%s)',
        graph.writer_check('uploaded_by')
    );
end $$;

-- Content is read by who may read a file with that hash; an original only by its uploader, admins and the system, as
-- files/store.py `find` hands it out.
do $$
begin
    alter table platform.file_content enable row level security;
    drop policy if exists can_read on platform.file_content;
    create policy can_read on platform.file_content for select using (
        exists (select 1 from platform.file f where f.hash = file_content.hash)
        or exists (
            select 1 from platform.file f where f.original = file_content.hash and (
                (select auth.is_system()) or (select auth.is_admin())
                or f.uploaded_by = (select auth.person())
            )
        )
    );
end $$;
