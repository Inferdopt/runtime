-- A person's subscription to a calendar screen (runtime/calendar.py): the calendar app fetches it by a link core
-- signed for the person (core/links.py), and the runtime answers it only while this row stands and is not
-- revoked. A person keeps and revokes their own; admins revoke anyone's.
create table if not exists platform.calendar_feed (
    id uuid primary key default uuidv7(),
    person uuid not null references platform.person (id) on delete cascade,
    module text not null,
    screen text not null,
    created_at timestamptz not null default now(),
    revoked_at timestamptz
);
create index if not exists calendar_feed_person_idx on platform.calendar_feed (person, created_at desc);

grant select, insert, update on platform.calendar_feed to {runtime};

do $$
declare
    own constant text :=
        '(select auth.is_admin()) or (select auth.is_system()) or person = (select auth.person())';
begin
    alter table platform.calendar_feed enable row level security;
    drop policy if exists can_read on platform.calendar_feed;
    drop policy if exists can_insert on platform.calendar_feed;
    drop policy if exists can_update on platform.calendar_feed;
    execute format('create policy can_read on platform.calendar_feed for select using (%s)', own);
    execute format(
        'create policy can_insert on platform.calendar_feed for insert with check (%s)',
        graph.writer_check('person')
    );
    execute format(
        'create policy can_update on platform.calendar_feed for update using (%s) with check (%s)', own, own
    );
end $$;
