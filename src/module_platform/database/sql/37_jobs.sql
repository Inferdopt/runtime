-- Long work a person started (an action declared `long`, an import), done by the job process step by step
-- (jobs/runner.py). Each step is one transaction: what it wrote, its progress and the state it hands the next
-- step commit together, so a job process that stops in the middle loses at most the step it was in, which
-- the next one runs again. `pass` is the person's pass for the work (core signs it for the request that starts
-- it); it is cleared when the work ends.
create table if not exists platform.job (
    id uuid primary key default uuidv7(),
    kind text not null check (kind in ('action', 'import')),
    module text not null,
    name text not null,
    label text not null,
    entity text,
    record_id uuid,
    params jsonb not null default '{}',
    -- addresses the person typed into the action's form: its mail may reach them (events/mail.py)
    typed text[] not null default '{}',
    state jsonb not null default '{}',
    person uuid references platform.person (id),
    pass text,
    status text not null default 'queued'
        check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
    done bigint,
    total bigint,
    said text,
    message text,
    result jsonb,
    -- what broke, for whoever repairs the module (an unexpected error in a step)
    error text,
    steps integer not null default 0,
    created_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz,
    updated_at timestamptz not null default now()
);
create index if not exists job_open_idx on platform.job (created_at) where status in ('queued', 'running');
create index if not exists job_about_idx on platform.job (entity, record_id, created_at desc);
create index if not exists job_person_idx on platform.job (person, created_at desc);
-- At most one start of an action waits for the same person, record and what they filled in: a second start joins it
-- (jobs/work.py `queue`). Waiting work has read nothing yet (the job process marks it `running` before its first
-- step), so it sees what the second start wrote. The hash keeps a long text typed into the form under the index's
-- size limit. Work queued twice before this index existed: the later start stops.
update platform.job j
set status = 'cancelled', message = 'Abgebrochen.', pass = null, finished_at = now(), updated_at = now()
where j.kind = 'action' and j.status = 'queued' and exists (
    select 1 from platform.job o
    where o.kind = 'action' and o.status = 'queued'
      and (o.module, o.name, md5(o.params::text)) = (j.module, j.name, md5(j.params::text))
      and o.entity is not distinct from j.entity and o.record_id is not distinct from j.record_id
      and o.person is not distinct from j.person and (o.created_at, o.id) < (j.created_at, j.id)
);
create unique index if not exists job_queued_once_idx
    on platform.job (module, name, entity, record_id, md5(params::text), person) nulls not distinct
    where kind = 'action' and status = 'queued';

-- "Abbrechen" is kept apart from the job, so that it never waits for the step that holds the job's row.
create table if not exists platform.job_stop (
    job uuid primary key references platform.job (id) on delete cascade,
    at timestamptz not null default now()
);

grant select, insert, update on platform.job to {runtime};
grant select, insert on platform.job_stop to {runtime};

-- A person sees and changes the work they started; admins and the system all of it. An admin looking through
-- someone's eyes starts nothing.
do $$
declare
    own constant text :=
        '(select auth.is_admin()) or (select auth.is_system()) or person = (select auth.person())';
begin
    alter table platform.job enable row level security;
    alter table platform.job_stop enable row level security;
    drop policy if exists can_read on platform.job;
    drop policy if exists can_insert on platform.job;
    drop policy if exists can_update on platform.job;
    drop policy if exists can_read on platform.job_stop;
    drop policy if exists can_insert on platform.job_stop;
    execute format('create policy can_read on platform.job for select using (%s)', own);
    execute format(
        'create policy can_insert on platform.job for insert with check (%s)', graph.writer_check('person')
    );
    execute format('create policy can_update on platform.job for update using (%s) with check (%s)', own, own);
    create policy can_read on platform.job_stop for select
        using (exists (select 1 from platform.job j where j.id = job));
    create policy can_insert on platform.job_stop for insert
        with check (exists (select 1 from platform.job j where j.id = job));
end $$;
