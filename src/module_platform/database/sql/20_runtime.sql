-- What happened to a record, kept with the write that caused it. `record` is the record as it was right after
-- (for a deletion: right before), `changes` maps field -> {before, after}.
create table if not exists platform.event (
    id uuid primary key default uuidv7(),
    time timestamptz not null default now(),
    name text not null,
    module text not null,
    entity text not null,
    record_id uuid,
    actor uuid,
    record jsonb not null default '{}',
    changes jsonb not null default '{}'
);
-- true when an admin's data move (`X-Move`) wrote the record: listeners may leave such records as they came
alter table platform.event add column if not exists moved boolean not null default false;
create index if not exists event_record_idx on platform.event (module, entity, record_id, id);

-- One row per listener of an event: the work of the job process. listener is '<module>:<handler path>'.
create table if not exists platform.delivery (
    event_id uuid not null references platform.event (id) on delete cascade,
    listener text not null,
    status text not null default 'pending' check (status in ('pending', 'done', 'parked')),
    attempts integer not null default 0,
    next_attempt_at timestamptz not null default now(),
    last_error text,
    finished_at timestamptz,
    primary key (event_id, listener)
);
create index if not exists delivery_due_idx on platform.delivery (next_attempt_at, event_id)
    where status = 'pending';

-- When each schedule a manifest declares runs next; name is '<module>.<action>:<every><on><at>'.
create table if not exists platform.schedule (
    name text primary key,
    next_run_at timestamptz not null,
    last_run_at timestamptz,
    last_error text
);
-- the first draft of this table held clock events
alter table platform.schedule drop column if exists event, drop column if exists every;
alter table platform.schedule add column if not exists last_run_at timestamptz;
alter table platform.schedule add column if not exists last_error text;
delete from platform.schedule where name in ('hour', 'day');

-- status: queued -> delivered | held (draft slot: nothing leaves) | failed | invented (45_outside).
create table if not exists platform.mail (
    id uuid primary key default uuidv7(),
    created_at timestamptz not null default now(),
    module text not null,
    actor uuid,
    recipient text not null,
    subject text not null,
    text text not null,
    html text,
    about_entity text,
    about_id uuid,
    status text not null default 'queued' check (status in ('queued', 'delivered', 'held', 'failed')),
    sender text,
    error text,
    finished_at timestamptz
);
create index if not exists mail_queued_idx on platform.mail (id) where status = 'queued';
create index if not exists mail_about_idx on platform.mail (about_entity, about_id);

-- Running numbers for `auto` fields; name is '<module>.<entity>.<field>:<everything but the number>'.
create table if not exists platform.counter (
    name text primary key,
    value bigint not null
);

-- Everyone signed in adds events, deliveries and mails as a by-product of their own step, never in another
-- person's name; only the system (job process) and admins read them, only the system works them off.
do $$
declare
    signed_in constant text := '(select auth.signed_in())';
    system constant text := '(select auth.is_system())';
    admin constant text := '((select auth.is_admin()) or (select auth.is_system()))';
    own_step constant text := '((select auth.is_system()) or actor is not distinct from (select auth.person()))';
    target record;
begin
    for target in
        select * from (values
            ('event', admin, own_step, system),
            ('delivery', admin, signed_in, system),
            ('mail', admin, own_step, system),
            ('schedule', system, system, system),
            ('counter', signed_in, signed_in, signed_in)
        ) as runtime_table (name, readable, addable, changeable)
    loop
        execute format('alter table platform.%I enable row level security', target.name);
        execute format('drop policy if exists can_read on platform.%I', target.name);
        execute format('drop policy if exists can_insert on platform.%I', target.name);
        execute format('drop policy if exists can_update on platform.%I', target.name);
        execute format('create policy can_read on platform.%I for select using (%s)', target.name, target.readable);
        execute format(
            'create policy can_insert on platform.%I for insert with check (%s)', target.name, target.addable
        );
        execute format(
            'create policy can_update on platform.%I for update using (%s) with check (%s)',
            target.name, target.changeable, target.changeable
        );
        execute format('grant select, insert, update on platform.%I to {runtime}', target.name);
    end loop;
end $$;
