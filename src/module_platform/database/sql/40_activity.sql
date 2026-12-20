create schema if not exists activity;

-- Every step a person or the system takes, in the shape of an object-centric event log (OCEL 2.0): one
-- event, many objects with a role. `time` is when it happened: for the server's own steps the start of the
-- transaction (so everything one request did carries the same time), for steps the browser reports its
-- clock. `seq` orders events as they arrived and, within one session, a person's steps one after another.
-- Plain tables on purpose: ids, seq and time all grow together, so once the log is large it can be cut
-- into months by `time` without touching what writes or reads it.
create table if not exists activity.event (
    id uuid primary key default uuidv7(),
    seq bigint generated always as identity,
    time timestamptz not null default now(),
    recorded_at timestamptz not null default clock_timestamp(),
    transaction xid8 not null default pg_current_xact_id(),
    type text not null,
    person uuid references platform.person (id),
    session text,
    source text not null check (source in ('ui', 'api', 'agent', 'system')),
    module text,
    entity text,
    screen text,
    request_id text,
    duration_ms integer,
    status text not null default 'ok' check (status in ('ok', 'failed')),
    attrs jsonb not null default '{}',
    quiet boolean not null default false
);
-- quiet: what happened on the way to what a person did; the admin's log leaves it out unless asked
alter table activity.event add column if not exists quiet boolean not null default false;
-- one person's sessions in order; newest first for the admin; everything of one type in a module
create index if not exists event_person_idx on activity.event (person, session, seq);
create index if not exists event_time_idx on activity.event (time, seq);
create index if not exists event_type_idx on activity.event (module, type, time);

-- object_type is an entity ('offers.offer', object_id the record's id), 'platform.file' or 'graph.node'.
create table if not exists activity.event_object (
    event_id uuid not null references activity.event (id) on delete cascade,
    object_type text not null,
    object_id text not null,
    role text not null check (role in ('subject', 'parent', 'reference', 'result')),
    primary key (event_id, object_type, object_id, role)
);
-- everything about one record
create index if not exists event_object_object_idx on activity.event_object (object_type, object_id, event_id);

grant usage on schema activity to {runtime};
grant select, insert on activity.event, activity.event_object to {runtime};

-- Everyone adds their own steps and nobody changes or removes one. An admin who looks at the platform as
-- someone else leaves steps under their own name and reads those and the other person's. Admins and the
-- system read everything, a person their own steps; a record's timeline is read by the system for whoever
-- may see the record (activity/timeline.py).
do $$
declare
    admin constant text := '((select auth.is_admin()) or (select auth.is_system()))';
    own constant text := 'person in ((select auth.person()), (select (auth.claims() ->> ''person'')::uuid))';
    step constant text := '(select auth.signed_in()) and ((select auth.is_system())'
        || ' or person is not distinct from (select (auth.claims() ->> ''person'')::uuid))';
    known constant text := 'exists (select 1 from activity.event e where e.id = event_id)';
begin
    alter table activity.event enable row level security;
    alter table activity.event_object enable row level security;
    drop policy if exists can_read on activity.event;
    drop policy if exists can_insert on activity.event;
    drop policy if exists can_read on activity.event_object;
    drop policy if exists can_insert on activity.event_object;
    execute format('create policy can_read on activity.event for select using (%s or %s)', admin, own);
    execute format('create policy can_insert on activity.event for insert with check (%s)', step);
    execute format('create policy can_read on activity.event_object for select using (%s)', known);
    execute format('create policy can_insert on activity.event_object for insert with check (%s)', known);
end $$;
