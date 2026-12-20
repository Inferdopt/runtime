-- What reaches beyond the organization's database (docs/OUTSIDE.md).

-- inferdopt's own people sit silently in customer organizations: pickers, positions and "everyone"
-- leave them out; they still work in the app. Core sets it from the platform's word.
alter table platform.person add column if not exists team boolean not null default false;

-- One row per recipient: `person` when it goes to someone of the organization, `outside` when to an
-- address outside it; `reply_to` the address answers go to, `link` the record's place in the app,
-- `files` attached files; a mail core could not take waits until `next_at`.
alter table platform.mail add column if not exists person uuid;
alter table platform.mail add column if not exists outside boolean not null default false;
alter table platform.mail add column if not exists reply_to text;
alter table platform.mail add column if not exists link text;
alter table platform.mail add column if not exists files uuid[] not null default '{}';
alter table platform.mail add column if not exists tries int not null default 0;
alter table platform.mail add column if not exists next_at timestamptz;
-- `invented`: core sent nothing, the address is on a domain kept for examples (`.example`, …).
alter table platform.mail drop constraint if exists mail_status_check;
alter table platform.mail add constraint mail_status_check
    check (status in ('queued', 'delivered', 'held', 'failed', 'invented'));

-- What reading a file with the documents service answered (ctx.files.read), once per file and
-- question: reading again costs time and money and may answer differently. Read by whoever may see
-- the file (checked by the SDK first), written by the system.
create table if not exists platform.file_reading (
    file uuid not null references platform.file (id) on delete cascade,
    key text not null,
    answer jsonb not null,
    created_at timestamptz not null default now(),
    primary key (file, key)
);
alter table platform.file_reading enable row level security;
drop policy if exists can_read on platform.file_reading;
drop policy if exists can_insert on platform.file_reading;
create policy can_read on platform.file_reading for select using ((select auth.signed_in()));
create policy can_insert on platform.file_reading for insert with check ((select auth.is_system()));
grant select, insert on platform.file_reading to {runtime};
